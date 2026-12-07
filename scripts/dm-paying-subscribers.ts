/**
 * Personal DM blast to every paying Stripe subscriber (private Messages only — never Community).
 *
 * Dry-run (default):
 *   npx tsx scripts/dm-paying-subscribers.ts
 *
 * Send for real:
 *   npx tsx scripts/dm-paying-subscribers.ts --send
 *
 * Options:
 *   --limit=5          only first N paying users
 *   --force            re-send even if this campaign was already delivered
 *
 * Requires:
 *   - migrations/add_chat_admin_dms.sql
 *   - migrations/add_chat_admin_dm_broadcast.sql
 *   - SUPABASE_SERVICE_ROLE_KEY in .env.local
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

import { createClient } from '@supabase/supabase-js';

const ADMIN_EMAIL = 'admin@stattrackr.co';
/** Stable phrase used to skip people who already got this blast. */
const CAMPAIGN_MARKER = 'what’s keeping you around';

type PayingProfile = {
  id: string;
  email: string | null;
  username: string | null;
  full_name: string | null;
  subscription_status: string | null;
  subscription_tier: string | null;
  stripe_subscription_id: string | null;
};

function firstName(profile: PayingProfile): string {
  const fromFull = String(profile.full_name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)[0];
  if (fromFull && fromFull.length >= 2 && !fromFull.includes('@')) {
    return fromFull.charAt(0).toUpperCase() + fromFull.slice(1);
  }
  const fromUser = String(profile.username || '')
    .trim()
    .split(/[._\-\s]+/)
    .filter(Boolean)[0];
  if (fromUser && fromUser.length >= 2) {
    return fromUser.charAt(0).toUpperCase() + fromUser.slice(1);
  }
  const fromEmail = String(profile.email || '')
    .split('@')[0]
    ?.split(/[._\-\s]+/)
    .filter(Boolean)[0];
  if (fromEmail && fromEmail.length >= 2) {
    return fromEmail.charAt(0).toUpperCase() + fromEmail.slice(1);
  }
  return 'there';
}

/** Keep this conversational — sounds like a normal 1:1 check-in. */
export function buildSubscriberFeedbackDm(profile: PayingProfile): string {
  const name = firstName(profile);
  return [
    `Hey ${name} — hope StatTrackr’s treating you well.`,
    ``,
    `Curious if you don’t mind sharing: why did you grab the subscription in the first place, and what’s keeping you around?`,
    ``,
    `Even a sentence or two helps a ton. Appreciate you.`,
  ].join('\n');
}

function parseArgs(argv: string[]) {
  const send = argv.includes('--send');
  const force = argv.includes('--force');
  const limitArg = argv.find((arg) => arg.startsWith('--limit='));
  const limit = limitArg ? Math.max(1, Number(limitArg.slice('--limit='.length)) || 0) : null;
  return { send, force, limit };
}

async function main() {
  const { send, force, limit } = parseArgs(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  }

  const db = createClient(url, key, { auth: { persistSession: false } });

  const { data, error } = await db
    .from('profiles')
    .select('id, email, username, full_name, subscription_status, subscription_tier, stripe_subscription_id')
    .in('subscription_status', ['active', 'trialing'])
    .eq('subscription_tier', 'pro')
    .not('stripe_subscription_id', 'is', null)
    .order('created_at', { ascending: true });

  if (error) throw error;

  const paying = ((data ?? []) as PayingProfile[]).filter((row) => {
    const email = String(row.email || '').toLowerCase();
    return email && email !== ADMIN_EMAIL;
  });

  const targets = limit ? paying.slice(0, limit) : paying;

  console.log(
    JSON.stringify(
      {
        mode: send ? 'SEND' : 'DRY_RUN',
        payingTotal: paying.length,
        targeting: targets.length,
        force,
      },
      null,
      2
    )
  );

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const profile of targets) {
    const body = buildSubscriberFeedbackDm(profile);
    const preview = {
      id: profile.id,
      email: profile.email,
      firstName: firstName(profile),
      full_name: profile.full_name,
      body,
    };

    if (!send) {
      console.log('\n--- dry-run ---');
      console.log(JSON.stringify(preview, null, 2));
      continue;
    }

    if (!force) {
      const roomSlug = `dm:${profile.id}`;
      const { data: room } = await db.from('chat_rooms').select('id').eq('slug', roomSlug).maybeSingle();
      if (room?.id) {
        const { data: prior } = await db
          .from('chat_messages')
          .select('id, body')
          .eq('room_id', room.id)
          .is('deleted_at', null)
          .ilike('body', `%${CAMPAIGN_MARKER}%`)
          .limit(1);
        if (prior && prior.length > 0) {
          skipped += 1;
          console.log(`skip already-sent ${profile.email}`);
          continue;
        }
      }
    }

    const { data: created, error: sendError } = await db.rpc('admin_send_dm_message', {
      target_user_id: profile.id,
      message_body: body,
    });

    if (sendError) {
      failed += 1;
      console.error(`FAIL ${profile.email}: ${sendError.message}`);
      continue;
    }

    sent += 1;
    console.log(`sent ${profile.email} -> message ${created?.id ?? 'ok'}`);
  }

  if (send) {
    console.log(JSON.stringify({ sent, skipped, failed }, null, 2));
  } else {
    console.log(
      `\nDry-run only. Re-run with --send after applying migrations/add_chat_admin_dm_broadcast.sql`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
