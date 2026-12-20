import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { cleanEmail } from '@/lib/billing/checkoutSession';
import { profileUpdatesFromBestSubscription } from '@/lib/stripeCustomer';
import { buildLoginLinkEmail } from './loginLinkEmail';

/* ------------------------------------------------------------------ */
/* Webhook event idempotency                                            */
/* ------------------------------------------------------------------ */

/**
 * Record that we are handling this event. Returns 'duplicate' when the same
 * event id was already recorded (Stripe re-delivery), so the caller skips it.
 */
export async function claimWebhookEvent(
  supabase: SupabaseClient,
  event: Pick<Stripe.Event, 'id' | 'type'>
): Promise<'claimed' | 'duplicate'> {
  const { error } = await supabase
    .from('stripe_webhook_events')
    .insert({ event_id: event.id, event_type: event.type });
  if (!error) return 'claimed';
  if (error.code === '23505') return 'duplicate';
  throw new Error(`Could not record webhook event ${event.id}: ${error.message}`);
}

/** Undo a claim when handling failed, so Stripe's retry is processed for real. */
export async function releaseWebhookEvent(supabase: SupabaseClient, eventId: string) {
  const { error } = await supabase.from('stripe_webhook_events').delete().eq('event_id', eventId);
  if (error) console.error(`[webhook] Could not release event ${eventId}:`, error.message);
}

/* ------------------------------------------------------------------ */
/* Accounts                                                             */
/* ------------------------------------------------------------------ */

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export type ProfileRow = {
  id: string;
  email: string | null;
  /** Empty until the person finishes setup (guest checkout accounts start without one). */
  username?: string | null;
  stripe_subscription_id: string | null;
  subscription_tier: string | null;
  subscription_status: string | null;
};

export async function findProfileByEmail(
  supabase: SupabaseClient,
  email: string
): Promise<ProfileRow | null> {
  // ilike with escaped wildcards = case-insensitive exact match.
  const { data, error } = await supabase
    .from('profiles')
    .select('id, email, username, stripe_subscription_id, subscription_tier, subscription_status')
    .ilike('email', escapeLike(email))
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`Profile lookup failed: ${error.message}`);
  return (data as ProfileRow | null) ?? null;
}

/**
 * Find the account for this email, or create one with no password.
 * The handle_new_user trigger creates the profiles row; we upsert it as well in
 * case the trigger is missing in some environment.
 */
export async function findOrCreateUserForEmail(
  supabase: SupabaseClient,
  email: string
): Promise<{ userId: string; created: boolean; profile: ProfileRow | null }> {
  const existing = await findProfileByEmail(supabase, email);
  if (existing) return { userId: existing.id, created: false, profile: existing };

  const { data, error } = await supabase.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { created_via: 'stripe_checkout' },
  });

  if (error || !data?.user) {
    // Auth user exists without a matching profile row: recover its id instead of failing.
    if (error && /already (been )?registered|already exists/i.test(error.message)) {
      const { data: link, error: linkError } = await supabase.auth.admin.generateLink({
        type: 'magiclink',
        email,
      });
      if (linkError || !link?.user) {
        throw new Error(`Existing auth user lookup failed: ${linkError?.message ?? 'no user'}`);
      }
      await ensureProfileRow(supabase, link.user.id, email);
      return { userId: link.user.id, created: false, profile: null };
    }
    throw new Error(`Could not create user: ${error?.message ?? 'no user returned'}`);
  }

  await ensureProfileRow(supabase, data.user.id, email);
  return { userId: data.user.id, created: true, profile: null };
}

async function ensureProfileRow(supabase: SupabaseClient, userId: string, email: string) {
  const { error } = await supabase
    .from('profiles')
    .upsert({ id: userId, email }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error(`Could not create profile: ${error.message}`);
}

/* ------------------------------------------------------------------ */
/* Login link email                                                     */
/* ------------------------------------------------------------------ */

export type LoginLinkSender = (opts: {
  to: string;
  link: string;
  newAccount: boolean;
}) => Promise<void>;

/** Default sender: Resend, same setup as the referral emails. */
export const sendLoginLinkWithResend: LoginLinkSender = async ({ to, link, newAccount }) => {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn('[guest-checkout] RESEND_API_KEY not set; login link email not sent');
    return;
  }
  const { Resend } = await import('resend');
  const from = process.env.RESEND_FROM_EMAIL
    ? `StatTrackr <${process.env.RESEND_FROM_EMAIL}>`
    : 'StatTrackr <onboarding@resend.dev>';
  const { subject, html, text } = buildLoginLinkEmail({ to, link, newAccount });
  const { error } = await new Resend(apiKey).emails.send({ from, to, subject, html, text });
  if (error) throw new Error(`Resend failed: ${error.message}`);
};

export async function sendLoginLink(
  supabase: SupabaseClient,
  opts: { email: string; newAccount: boolean; appUrl: string; send: LoginLinkSender }
) {
  const next = opts.newAccount ? '/auth/update-password?setup=1' : '/props?sport=all';
  const redirectTo = `${opts.appUrl}/auth/callback?next=${encodeURIComponent(next)}`;
  const { data, error } = await supabase.auth.admin.generateLink({
    type: 'magiclink',
    email: opts.email,
    options: { redirectTo },
  });
  const link = data?.properties?.action_link;
  if (error || !link) {
    throw new Error(`Could not create login link: ${error?.message ?? 'no link'}`);
  }
  await opts.send({ to: opts.email, link, newAccount: opts.newAccount });
}

/* ------------------------------------------------------------------ */
/* checkout.session.completed for guests                                */
/* ------------------------------------------------------------------ */

export type GuestFulfillmentResult =
  | { status: 'fulfilled'; userId: string; created: boolean; emailed: boolean }
  | { status: 'already_fulfilled'; userId: string }
  | { status: 'skipped'; reason: string };

/**
 * Grant Pro for a checkout that was started without an account.
 * Pro comes from the subscription's real status in Stripe, never from the redirect.
 */
export async function fulfillGuestCheckout(
  deps: {
    supabase: SupabaseClient;
    stripe: Stripe;
    appUrl: string;
    sendEmail?: LoginLinkSender;
  },
  session: Stripe.Checkout.Session
): Promise<GuestFulfillmentResult> {
  const { supabase, stripe } = deps;

  const email = cleanEmail(session.customer_details?.email ?? session.customer_email);
  if (!email) return { status: 'skipped', reason: 'no email on session' };

  const subscriptionId =
    typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
  const customerId =
    typeof session.customer === 'string' ? session.customer : session.customer?.id;
  if (!subscriptionId || !customerId) {
    return { status: 'skipped', reason: 'no subscription or customer on session' };
  }

  const { userId, created, profile } = await findOrCreateUserForEmail(supabase, email);

  // Second line of defence after event-id dedupe: same subscription already applied.
  if (profile?.stripe_subscription_id === subscriptionId && profile.subscription_tier === 'pro') {
    return { status: 'already_fulfilled', userId };
  }

  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const updates = profileUpdatesFromBestSubscription({ subscription, customerId });

  const { error } = await supabase.from('profiles').update(updates).eq('id', userId);
  if (error) throw new Error(`Could not update profile: ${error.message}`);

  // Tie the Stripe customer to the account so later subscription events find it.
  try {
    await stripe.customers.update(customerId, { metadata: { supabase_user_id: userId } });
  } catch (err: any) {
    console.warn('[guest-checkout] Could not tag Stripe customer:', err?.message || err);
  }

  let emailed = false;
  try {
    // A brand-new account, or one that never finished setup (no username yet), gets the
    // setup link: username, name and password. Others get a plain log-in link.
    const needsSetup = created || !String(profile?.username ?? '').trim();
    await sendLoginLink(supabase, {
      email,
      newAccount: needsSetup,
      appUrl: deps.appUrl,
      send: deps.sendEmail ?? sendLoginLinkWithResend,
    });
    emailed = true;
  } catch (err: any) {
    // Pro is already granted; the user can still use "Forgot password". Don't make Stripe retry.
    console.error('[guest-checkout] Login link email failed:', err?.message || err);
  }

  return { status: 'fulfilled', userId, created, emailed };
}
