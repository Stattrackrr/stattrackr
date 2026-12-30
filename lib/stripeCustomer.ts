import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { cycleForPriceId, getStripe } from '@/lib/stripe';
import { emailDuplicateRefund, refundDuplicateSubscriptionPayment } from '@/lib/billing/duplicateRefund';

/** Statuses that grant Pro access in the app. */
export const ENTITLING_STATUSES = new Set(['active', 'trialing']);

/** Subscriptions that should be canceled when a better entitling sub already exists. */
const DUPLICATE_CANCEL_STATUSES = new Set([
  'active',
  'trialing',
  'past_due',
  'unpaid',
  'incomplete',
  'paused',
]);

const STATUS_RANK: Record<string, number> = {
  active: 100,
  trialing: 90,
  past_due: 50,
  unpaid: 40,
  incomplete: 30,
  paused: 20,
  canceled: 10,
  incomplete_expired: 5,
};

export type UserStripeIdentity = {
  userId: string;
  email?: string | null;
  knownCustomerId?: string | null;
};

export type SubscriptionWithCustomer = {
  subscription: Stripe.Subscription;
  customerId: string;
};

export function isEntitlingStatus(status: string | null | undefined): boolean {
  return Boolean(status && ENTITLING_STATUSES.has(status));
}

export function billingCycleFromSubscription(subscription: Stripe.Subscription): string {
  const price = subscription.items?.data?.[0]?.price;
  const known = cycleForPriceId(price?.id);
  if (known) return known;
  // Unknown price (e.g. an old or test price): fall back to the billing interval.
  const interval = price?.recurring?.interval;
  const count = price?.recurring?.interval_count ?? 1;
  if (interval === 'year') return 'annual';
  if (interval === 'month' && count === 6) return 'semiannual';
  return 'monthly';
}

/** Newer Stripe API versions keep current_period_end on the item, not the subscription. */
export function subscriptionPeriodEnd(subscription: Stripe.Subscription): number | null {
  const top = (subscription as any).current_period_end as number | null | undefined;
  if (top) return top;
  const item = subscription.items?.data?.[0] as any;
  return (item?.current_period_end as number | null | undefined) ?? null;
}

export function pickBestSubscription(
  entries: SubscriptionWithCustomer[]
): SubscriptionWithCustomer | null {
  if (entries.length === 0) return null;

  return [...entries].sort((a, b) => {
    const rankDiff =
      (STATUS_RANK[b.subscription.status] ?? 0) - (STATUS_RANK[a.subscription.status] ?? 0);
    if (rankDiff !== 0) return rankDiff;
    return b.subscription.created - a.subscription.created;
  })[0];
}

function isUsableCustomer(
  customer: Stripe.Customer | Stripe.DeletedCustomer
): customer is Stripe.Customer {
  return Boolean(customer && !('deleted' in customer && customer.deleted));
}

/**
 * Collect every Stripe customer that belongs to this app user.
 * Prefers known ID, then email matches, then metadata.supabase_user_id search.
 * Stripe lookups run in parallel — sequential round-trips were multi-second on checkout.
 */
export async function listCustomersForUser(
  stripe: Stripe,
  identity: UserStripeIdentity
): Promise<Stripe.Customer[]> {
  const byId = new Map<string, Stripe.Customer>();

  const knownPromise = identity.knownCustomerId
    ? stripe.customers.retrieve(identity.knownCustomerId).then(
        (customer) => {
          if (isUsableCustomer(customer)) byId.set(customer.id, customer);
        },
        (error: any) => {
          if (error?.code !== 'resource_missing') {
            console.warn(
              '[stripeCustomer] Failed to retrieve known customer:',
              error?.message || error
            );
          }
        }
      )
    : Promise.resolve();

  const emailPromise = identity.email
    ? stripe.customers.list({ email: identity.email, limit: 100 }).then((listed) => {
        for (const customer of listed.data) byId.set(customer.id, customer);
      })
    : Promise.resolve();

  const searchPromise = stripe.customers
    .search({
      query: `metadata['supabase_user_id']:'${identity.userId}'`,
      limit: 100,
    })
    .then((searched) => {
      for (const customer of searched.data) byId.set(customer.id, customer);
    })
    .catch((error: any) => {
      // Search API may be unavailable in some Stripe setups; email/known ID still work.
      console.warn('[stripeCustomer] Customer search unavailable:', error?.message || error);
    });

  await Promise.all([knownPromise, emailPromise, searchPromise]);
  return Array.from(byId.values());
}

export async function listSubscriptionsForCustomers(
  stripe: Stripe,
  customerIds: string[]
): Promise<SubscriptionWithCustomer[]> {
  if (customerIds.length === 0) return [];

  const lists = await Promise.all(
    customerIds.map((customerId) =>
      stripe.subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 100,
      })
    )
  );

  const entries: SubscriptionWithCustomer[] = [];
  for (let i = 0; i < customerIds.length; i++) {
    const customerId = customerIds[i];
    for (const subscription of lists[i].data) {
      entries.push({ subscription, customerId });
    }
  }
  return entries;
}

/**
 * Checkout hot path: reuse known customer or create one. Skips email/search discovery
 * (that full scan belongs on reconcile / portal, not blocking Stripe redirect).
 */
export async function ensureStripeCustomerForCheckout(
  stripe: Stripe,
  supabase: SupabaseClient,
  identity: UserStripeIdentity
): Promise<string> {
  if (identity.knownCustomerId) {
    try {
      const customer = await stripe.customers.retrieve(identity.knownCustomerId);
      if (isUsableCustomer(customer)) return customer.id;
    } catch (error: any) {
      if (error?.code !== 'resource_missing') throw error;
    }
  }

  // One cheap email lookup before create — avoids obvious duplicates without the slow search.
  if (identity.email) {
    const listed = await stripe.customers.list({ email: identity.email, limit: 1 });
    const existing = listed.data[0];
    if (existing && isUsableCustomer(existing)) {
      if (existing.id !== identity.knownCustomerId) {
        const { error } = await supabase
          .from('profiles')
          .update({ stripe_customer_id: existing.id })
          .eq('id', identity.userId);
        if (error) {
          console.error('[stripeCustomer] Failed to persist stripe_customer_id:', error);
        }
      }
      return existing.id;
    }
  }

  const customer = await stripe.customers.create(
    {
      email: identity.email || undefined,
      metadata: {
        supabase_user_id: identity.userId,
      },
    },
    {
      idempotencyKey: `stattrackr_customer_${identity.userId}`,
    }
  );

  const { error } = await supabase
    .from('profiles')
    .update({ stripe_customer_id: customer.id })
    .eq('id', identity.userId);
  if (error) {
    console.error('[stripeCustomer] Failed to persist stripe_customer_id:', error);
  }

  return customer.id;
}

/** Single Stripe call to block duplicate checkout when the profile is stale. */
export async function findEntitlingSubscriptionForCustomer(
  stripe: Stripe,
  customerId: string
): Promise<Stripe.Subscription | null> {
  const subscriptions = await stripe.subscriptions.list({
    customer: customerId,
    status: 'all',
    limit: 20,
  });
  const entitling = subscriptions.data.find((subscription) =>
    isEntitlingStatus(subscription.status)
  );
  return entitling ?? null;
}

export function profileUpdatesFromBestSubscription(
  best: SubscriptionWithCustomer | null,
  options?: { preserveCustomerId?: string | null }
): Record<string, unknown> {
  if (!best) {
    return {
      stripe_customer_id: options?.preserveCustomerId ?? null,
      stripe_subscription_id: null,
      subscription_status: 'canceled',
      subscription_tier: 'free',
      subscription_billing_cycle: null,
      subscription_current_period_end: null,
    };
  }

  const { subscription, customerId } = best;
  const periodEnd = subscriptionPeriodEnd(subscription);
  const entitling = isEntitlingStatus(subscription.status);

  return {
    stripe_customer_id: customerId,
    stripe_subscription_id: subscription.id,
    subscription_status: subscription.status,
    subscription_tier: entitling ? 'pro' : 'free',
    subscription_billing_cycle: billingCycleFromSubscription(subscription),
    subscription_current_period_end: periodEnd
      ? new Date(periodEnd * 1000).toISOString()
      : null,
  };
}

export function hasTrialHistory(entries: SubscriptionWithCustomer[]): boolean {
  return entries.some(
    ({ subscription }) => subscription.trial_start !== null && subscription.trial_end !== null
  );
}

/**
 * Reuse an existing Stripe customer for this user, or create one with a stable idempotency key
 * so concurrent checkout requests cannot create duplicates.
 */
export async function resolveOrCreateStripeCustomer(
  stripe: Stripe,
  supabase: SupabaseClient,
  identity: UserStripeIdentity
): Promise<{ customerId: string; created: boolean; customers: Stripe.Customer[] }> {
  const customers = await listCustomersForUser(stripe, identity);
  const subscriptions = customers.length
    ? await listSubscriptionsForCustomers(
        stripe,
        customers.map((customer) => customer.id)
      )
    : [];
  const best = pickBestSubscription(subscriptions);

  let customerId =
    best?.customerId ||
    identity.knownCustomerId ||
    customers[0]?.id ||
    null;
  let created = false;

  if (customerId) {
    // Prefer a still-valid known/best customer; drop missing ones and fall through to create.
    try {
      const customer = await stripe.customers.retrieve(customerId);
      if (!isUsableCustomer(customer)) {
        customerId = null;
      }
    } catch (error: any) {
      if (error?.code === 'resource_missing') {
        customerId = null;
      } else {
        throw error;
      }
    }
  }

  if (!customerId) {
    const customer = await stripe.customers.create(
      {
        email: identity.email || undefined,
        metadata: {
          supabase_user_id: identity.userId,
        },
      },
      {
        idempotencyKey: `stattrackr_customer_${identity.userId}`,
      }
    );
    customerId = customer.id;
    created = true;
    customers.push(customer);
  }

  if (customerId !== identity.knownCustomerId) {
    const { error } = await supabase
      .from('profiles')
      .update({ stripe_customer_id: customerId })
      .eq('id', identity.userId);
    if (error) {
      console.error('[stripeCustomer] Failed to persist stripe_customer_id:', error);
    }
  }

  return { customerId, created, customers };
}

/**
 * Cancel non-primary subscriptions so a user cannot keep paying (or retrying) on duplicates.
 */
export async function cancelDuplicateSubscriptions(
  stripe: Stripe,
  entries: SubscriptionWithCustomer[],
  keepSubscriptionId: string | null
): Promise<string[]> {
  const canceledIds: string[] = [];

  for (const { subscription } of entries) {
    if (subscription.id === keepSubscriptionId) continue;
    if (!DUPLICATE_CANCEL_STATUSES.has(subscription.status)) continue;

    try {
      await stripe.subscriptions.cancel(subscription.id);
      canceledIds.push(subscription.id);
      console.log(
        `[stripeCustomer] Canceled duplicate subscription ${subscription.id} (kept ${keepSubscriptionId})`
      );
    } catch (error: any) {
      console.error(
        `[stripeCustomer] Failed to cancel duplicate ${subscription.id}:`,
        error?.message || error
      );
      continue;
    }

    // Refund the duplicate's recent payment and tell the customer. Never blocks the cancel.
    try {
      const refund = await refundDuplicateSubscriptionPayment(stripe, subscription);
      if (refund) {
        console.log(
          `[stripeCustomer] Refunded ${refund.amount} ${refund.currency} for duplicate ${subscription.id} (${refund.refundId})`
        );
        try {
          await emailDuplicateRefund(refund);
        } catch (emailError: any) {
          console.error('[stripeCustomer] Refund email failed:', emailError?.message || emailError);
        }
      }
    } catch (error: any) {
      console.error(
        `[stripeCustomer] Cancelled duplicate ${subscription.id} but refund failed; refund it manually:`,
        error?.message || error
      );
    }
  }

  return canceledIds;
}

export type ReconcileResult = {
  customerId: string | null;
  subscription: Stripe.Subscription | null;
  entitling: boolean;
  canceledDuplicateIds: string[];
  profileUpdates: Record<string, unknown>;
};

/**
 * Source-of-truth reconcile: inspect every customer for the user, point the profile at the
 * best subscription, and optionally cancel duplicate billable subscriptions.
 */
export async function reconcileUserSubscription(
  supabase: SupabaseClient,
  identity: UserStripeIdentity,
  options?: {
    stripe?: Stripe;
    cancelDuplicates?: boolean;
    persist?: boolean;
  }
): Promise<ReconcileResult> {
  const stripe = options?.stripe ?? getStripe();
  const cancelDuplicates = options?.cancelDuplicates ?? true;
  const persist = options?.persist ?? true;

  const customers = await listCustomersForUser(stripe, identity);
  const customerIds = customers.map((customer) => customer.id);
  const entries = customerIds.length
    ? await listSubscriptionsForCustomers(stripe, customerIds)
    : [];

  const best = pickBestSubscription(entries);
  const keepSubscriptionId = best?.subscription.id ?? null;
  let canceledDuplicateIds: string[] = [];

  if (cancelDuplicates && keepSubscriptionId && isEntitlingStatus(best?.subscription.status)) {
    canceledDuplicateIds = await cancelDuplicateSubscriptions(stripe, entries, keepSubscriptionId);
  }

  const primaryCustomerId =
    best?.customerId || identity.knownCustomerId || customers[0]?.id || null;

  // Never subscribed (Stripe lists canceled subscriptions too): there is no status to sync, so
  // only link the customer. Otherwise opening billing would wipe Pro that was granted by hand.
  // A linked customer that is missing from Stripe still falls through and downgrades.
  const linkedCustomerFound =
    !identity.knownCustomerId || customerIds.includes(identity.knownCustomerId);
  if (!best && linkedCustomerFound) {
    if (persist && primaryCustomerId && primaryCustomerId !== identity.knownCustomerId) {
      const { error } = await supabase
        .from('profiles')
        .update({ stripe_customer_id: primaryCustomerId })
        .eq('id', identity.userId);
      if (error) {
        throw error;
      }
    }
    return {
      customerId: primaryCustomerId,
      subscription: null,
      entitling: false,
      canceledDuplicateIds,
      profileUpdates: primaryCustomerId ? { stripe_customer_id: primaryCustomerId } : {},
    };
  }

  const profileUpdates = profileUpdatesFromBestSubscription(best, {
    preserveCustomerId: primaryCustomerId,
  });

  // If we only have customers and no subs, still pin a stable customer id.
  if (!best && primaryCustomerId) {
    profileUpdates.stripe_customer_id = primaryCustomerId;
    profileUpdates.subscription_status = null;
    profileUpdates.subscription_tier = 'free';
  }

  if (hasTrialHistory(entries)) {
    profileUpdates.has_used_trial = true;
  }

  if (persist) {
    const { error } = await supabase
      .from('profiles')
      .update(profileUpdates)
      .eq('id', identity.userId);
    if (error) {
      throw error;
    }
  }

  return {
    customerId: (profileUpdates.stripe_customer_id as string | null) ?? null,
    subscription: best?.subscription ?? null,
    entitling: isEntitlingStatus(best?.subscription.status),
    canceledDuplicateIds,
    profileUpdates,
  };
}

/**
 * Resolve which Supabase profile a Stripe customer belongs to.
 * Falls back through customer id → metadata → email so orphaned customers still sync.
 */
export async function findProfileForStripeCustomer(
  supabase: SupabaseClient,
  stripe: Stripe,
  customerId: string
): Promise<{ id: string; email: string | null; has_used_trial: boolean | null; trial_used_at: string | null; stripe_customer_id: string | null; stripe_subscription_id: string | null } | null> {
  const { data: byCustomer } = await supabase
    .from('profiles')
    .select('id, email, has_used_trial, trial_used_at, stripe_customer_id, stripe_subscription_id')
    .eq('stripe_customer_id', customerId)
    .maybeSingle();

  if (byCustomer) return byCustomer;

  let customer: Stripe.Customer | Stripe.DeletedCustomer | null = null;
  try {
    customer = await stripe.customers.retrieve(customerId);
  } catch (error: any) {
    console.error('[stripeCustomer] Could not retrieve customer for profile lookup:', error?.message || error);
    return null;
  }

  if (!isUsableCustomer(customer)) return null;

  const supabaseUserId = customer.metadata?.supabase_user_id;
  if (supabaseUserId) {
    const { data: byMeta } = await supabase
      .from('profiles')
      .select('id, email, has_used_trial, trial_used_at, stripe_customer_id, stripe_subscription_id')
      .eq('id', supabaseUserId)
      .maybeSingle();
    if (byMeta) return byMeta;
  }

  if (customer.email) {
    const { data: byEmail } = await supabase
      .from('profiles')
      .select('id, email, has_used_trial, trial_used_at, stripe_customer_id, stripe_subscription_id')
      .eq('email', customer.email)
      .maybeSingle();
    if (byEmail) return byEmail;
  }

  return null;
}
