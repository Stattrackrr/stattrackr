import type Stripe from 'stripe';
import { priceIdForCycle, type BillingCycle } from '@/lib/stripe';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lower-cased, trimmed email, or null when it is missing or not an email. */
export function cleanEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

/** Where the plan page lives, with the chosen plan kept, for Stripe's cancel_url. */
export function planPageUrl(appUrl: string, cycle: BillingCycle): string {
  return `${appUrl}/home?checkout=cancelled&plan=${cycle}`;
}

/**
 * Checkout for someone with no account yet. The webhook creates or upgrades the
 * account from the email Stripe collects; nothing here grants Pro.
 */
export function buildGuestCheckoutParams(opts: {
  cycle: BillingCycle;
  email: string | null;
  appUrl: string;
  surveyVisitorId?: string | null;
}): Stripe.Checkout.SessionCreateParams {
  const { cycle, email, appUrl } = opts;
  return {
    mode: 'subscription',
    payment_method_types: ['card'],
    line_items: [{ price: priceIdForCycle(cycle), quantity: 1 }],
    ...(email ? { customer_email: email } : {}),
    success_url: `${appUrl}/welcome?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: planPageUrl(appUrl, cycle),
    allow_promotion_codes: true,
    metadata: {
      checkout_flow: 'guest',
      billing_cycle: cycle,
      has_trial: 'false',
      // Lets the webhook put the paid email on the visitor's survey row.
      ...(opts.surveyVisitorId ? { survey_visitor_id: opts.surveyVisitorId } : {}),
    },
    subscription_data: {
      metadata: { checkout_flow: 'guest' },
    },
  };
}
