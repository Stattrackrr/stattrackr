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

// Price IDs for the Pro plans come only from env (STRIPE_PRICE_PRO_*), so test mode uses
// test prices and live mode uses live prices. There is deliberately no hard-coded fallback.
export const PRICE_ENV_VARS = {
  monthly: 'STRIPE_PRICE_PRO_MONTHLY',
  semiannual: 'STRIPE_PRICE_PRO_SEMIANNUAL',
  annual: 'STRIPE_PRICE_PRO_ANNUAL',
} as const;

export const BILLING_CYCLES = ['monthly', 'semiannual', 'annual'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];
export type PlanTier = 'free' | 'pro';

export function isBillingCycle(value: unknown): value is BillingCycle {
  return typeof value === 'string' && (BILLING_CYCLES as readonly string[]).includes(value);
}

export class PriceConfigError extends Error {
  constructor(public readonly envVar: string) {
    super(`Stripe price is not configured: set ${envVar}`);
    this.name = 'PriceConfigError';
  }
}

function readPriceEnv(cycle: BillingCycle): string | null {
  return process.env[PRICE_ENV_VARS[cycle]]?.trim() || null;
}

/** Server-side: the Stripe price for a billing cycle. Throws (and logs) when its env var is missing. */
export function priceIdForCycle(cycle: BillingCycle): string {
  const priceId = readPriceEnv(cycle);
  if (!priceId) {
    const error = new PriceConfigError(PRICE_ENV_VARS[cycle]);
    console.error(`[stripe] ${error.message}`);
    throw error;
  }
  return priceId;
}

/** Reverse lookup used when Stripe tells us which price a subscription is on. Never throws. */
export function cycleForPriceId(priceId: string | null | undefined): BillingCycle | null {
  if (!priceId) return null;
  return BILLING_CYCLES.find((cycle) => readPriceEnv(cycle) === priceId) ?? null;
}
