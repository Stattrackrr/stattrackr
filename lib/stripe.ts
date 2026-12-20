import Stripe from 'stripe';

// Lazy initialization - only on server
let stripeInstance: Stripe | null = null;

export const getStripe = () => {
  if (typeof window !== 'undefined') {
    throw new Error('Stripe should only be used on the server side');
  }
  
  if (!stripeInstance) {
    if (!process.env.STRIPE_SECRET_KEY) {
      throw new Error('STRIPE_SECRET_KEY is not set');
    }
    
    stripeInstance = new Stripe(process.env.STRIPE_SECRET_KEY, {
      apiVersion: '2025-10-29.clover',
      typescript: true,
    });
  }
  
  return stripeInstance;
};

// For backwards compatibility
export const stripe = new Proxy({} as Stripe, {
  get: (target, prop) => {
    const stripeInstance = getStripe();
    return (stripeInstance as any)[prop];
  }
});

// Price IDs for the Pro plans. Set STRIPE_PRICE_PRO_* per environment so test mode uses
// test-mode prices. The fallbacks are the live prices that were hard-coded here before,
// kept only so an existing deployment without the new env vars keeps working.
const LIVE_FALLBACK_PRICE_IDS = {
  monthly: 'price_1TlWpPF0aO6V0EHjEZcvzlEE', // $20.00 AUD/month
  semiannual: 'price_1TlWpoF0aO6V0EHjO81pOBgV', // $100.00 AUD (6 months)
  annual: 'price_1TlWq3F0aO6V0EHji75auKmP', // $180.00 AUD/year
} as const;

export const BILLING_CYCLES = ['monthly', 'semiannual', 'annual'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export type PlanTier = 'free' | 'pro';

export function isBillingCycle(value: unknown): value is BillingCycle {
  return typeof value === 'string' && (BILLING_CYCLES as readonly string[]).includes(value);
}

/** Server-side: the Stripe price for a billing cycle, read from env at call time. */
export function priceIdForCycle(cycle: BillingCycle): string {
  const fromEnv = {
    monthly: process.env.STRIPE_PRICE_PRO_MONTHLY,
    semiannual: process.env.STRIPE_PRICE_PRO_SEMIANNUAL,
    annual: process.env.STRIPE_PRICE_PRO_ANNUAL,
  }[cycle];
  return fromEnv?.trim() || LIVE_FALLBACK_PRICE_IDS[cycle];
}

/** Reverse lookup used when Stripe tells us which price a subscription is on. */
export function cycleForPriceId(priceId: string | null | undefined): BillingCycle | null {
  if (!priceId) return null;
  return BILLING_CYCLES.find((cycle) => priceIdForCycle(cycle) === priceId) ?? null;
}

export const PRICE_IDS = {
  get pro(): Record<BillingCycle, string> {
    return {
      monthly: priceIdForCycle('monthly'),
      semiannual: priceIdForCycle('semiannual'),
      annual: priceIdForCycle('annual'),
    };
  },
};
