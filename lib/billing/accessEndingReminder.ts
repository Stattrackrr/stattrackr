import type { SupabaseClient } from '@supabase/supabase-js';
import type { Resend } from 'resend';
import type Stripe from 'stripe';
import {
  findProfileForStripeCustomer,
  isEntitlingStatus,
  listCustomersForUser,
  listSubscriptionsForCustomers,
  subscriptionPeriodEnd,
} from '@/lib/stripeCustomer';
import { buildAccessEndingEmail } from '@/lib/billing/accessEndingEmail';

export const REMINDER_DAYS = 3;
const HOUR_MS = 3_600_000;
/**
 * Due from 72 hours before access ends. The job runs hourly; if runs are missed or fail it
 * keeps trying until 60 hours, after which "3 days" would no longer be true. Must stay
 * under 24 hours wide: that is how long Resend remembers an idempotency key.
 */
const WINDOW_OPENS_MS = REMINDER_DAYS * 24 * HOUR_MS;
const WINDOW_CLOSES_MS = WINDOW_OPENS_MS - 12 * HOUR_MS;

export type ReminderOutcome =
  | 'sent'
  | 'already_sent'
  | 'not_cancelling'
  | 'has_other_subscription'
  | 'unsubscribed'
  | 'no_account';

export type ReminderRunResult = {
  due: number;
  outcomes: Partial<Record<ReminderOutcome, number>>;
  failed: { subscriptionId: string; error: string }[];
};

type Deps = {
  stripe: Stripe;
  supabase: SupabaseClient;
  resend: Resend;
  from: string;
  appUrl: string;
  now?: Date;
};

/** When a cancelled-but-still-active paid subscription stops, or null if it isn't cancelling. */
export function cancellingAccessEnd(subscription: Stripe.Subscription): Date | null {
  if (subscription.status !== 'active') return null;
  const end =
    subscription.cancel_at ??
    (subscription.cancel_at_period_end ? subscriptionPeriodEnd(subscription) : null);
  return end ? new Date(end * 1000) : null;
}

export function isReminderDue(accessEndsAt: Date, now: Date): boolean {
  const left = accessEndsAt.getTime() - now.getTime();
  return left <= WINDOW_OPENS_MS && left > WINDOW_CLOSES_MS;
}

/** Stripe can't filter by cancellation, so page through active subscriptions and pick them out. */
async function listDueSubscriptions(stripe: Stripe, now: Date): Promise<Stripe.Subscription[]> {
  const due: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await stripe.subscriptions.list({
      status: 'active',
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });
    for (const subscription of page.data) {
      const end = cancellingAccessEnd(subscription);
      if (end && isReminderDue(end, now)) due.push(subscription);
    }
    if (!page.has_more || page.data.length === 0) return due;
    startingAfter = page.data[page.data.length - 1].id;
  }
}

async function isUnsubscribed(resend: Resend, email: string): Promise<boolean> {
  const { data, error } = await resend.contacts.get({ email });
  if (error) {
    if (error.name === 'not_found') return false; // never added to the marketing list
    throw new Error(`Resend contact lookup failed: ${error.message}`);
  }
  return data?.unsubscribed === true;
}

async function remindOne(deps: Deps, listed: Stripe.Subscription, now: Date): Promise<ReminderOutcome> {
  const { stripe, supabase, resend } = deps;
  const customerId =
    typeof listed.customer === 'string' ? listed.customer : listed.customer.id;

  const profile = await findProfileForStripeCustomer(supabase, stripe, customerId);
  if (!profile?.email) return 'no_account';

  // Look again across all of this person's customers right before sending: they may have
  // reactivated since the list was read, or be paying on another subscription.
  const customers = await listCustomersForUser(stripe, {
    userId: profile.id,
    email: profile.email,
    knownCustomerId: customerId,
  });
  const entries = await listSubscriptionsForCustomers(stripe, [
    ...new Set([customerId, ...customers.map((c) => c.id)]),
  ]);
  const current = entries.find((e) => e.subscription.id === listed.id)?.subscription;
  const accessEndsAt = current ? cancellingAccessEnd(current) : null;
  if (!accessEndsAt || !isReminderDue(accessEndsAt, now)) return 'not_cancelling';

  const keepsAccess = entries.some(({ subscription }) => {
    if (subscription.id === listed.id || !isEntitlingStatus(subscription.status)) return false;
    const end = cancellingAccessEnd(subscription);
    return !end || end > accessEndsAt;
  });
  if (keepsAccess) return 'has_other_subscription';

  const reminderKey = `${listed.id}:${Math.floor(accessEndsAt.getTime() / 1000)}`;
  const { data: previous, error: readError } = await supabase
    .from('access_ending_emails')
    .select('reminder_key')
    .eq('reminder_key', reminderKey)
    .maybeSingle();
  // Without the send log we can't rule out a duplicate, so don't send.
  if (readError) throw new Error(`Send log unavailable: ${readError.message}`);
  if (previous) return 'already_sent';

  if (await isUnsubscribed(resend, profile.email)) return 'unsubscribed';

  const { data: nameRow, error: nameError } = await supabase
    .from('profiles')
    .select('first_name, full_name')
    .eq('id', profile.id)
    .maybeSingle();
  if (nameError) throw new Error(`Profile name lookup failed: ${nameError.message}`);
  const firstName = nameRow?.first_name?.trim() || nameRow?.full_name?.trim().split(/\s+/)[0] || null;

  const email = buildAccessEndingEmail({
    firstName,
    accessEndsAt,
    daysRemaining: REMINDER_DAYS,
    appUrl: deps.appUrl,
  });
  // The idempotency key covers overlapping runs, and a crash between sending and logging.
  const { error: sendError } = await resend.emails.send(
    {
      from: deps.from,
      to: profile.email,
      replyTo: 'support@stattrackr.co',
      ...email,
      headers: { 'List-Unsubscribe': '<mailto:support@stattrackr.co?subject=Unsubscribe>' },
    },
    { idempotencyKey: `access-ending/${reminderKey}` }
  );
  if (sendError) throw new Error(`Resend failed: ${sendError.message}`);

  const { error: logError } = await supabase.from('access_ending_emails').insert({
    reminder_key: reminderKey,
    subscription_id: listed.id,
    user_id: profile.id,
    access_ends_at: accessEndsAt.toISOString(),
  });
  if (logError && logError.code !== '23505') {
    throw new Error(`Sent, but logging failed: ${logError.message}`);
  }
  return 'sent';
}

/** Email everyone whose cancelled Pro subscription has 3 days of access left. */
export async function sendAccessEndingReminders(deps: Deps): Promise<ReminderRunResult> {
  const now = deps.now ?? new Date();
  const due = await listDueSubscriptions(deps.stripe, now);
  const result: ReminderRunResult = { due: due.length, outcomes: {}, failed: [] };

  for (const subscription of due) {
    try {
      const outcome = await remindOne(deps, subscription, now);
      result.outcomes[outcome] = (result.outcomes[outcome] ?? 0) + 1;
    } catch (error) {
      // One bad record must not stop the rest; the next hourly run tries it again.
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[access-ending] ${subscription.id}:`, message);
      result.failed.push({ subscriptionId: subscription.id, error: message });
    }
  }
  return result;
}
