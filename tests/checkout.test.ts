import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db, fakeStripe, resetAll, stripeState } from './helpers/fakes';

vi.mock('@/lib/stripe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stripe')>();
  const { fakeStripe } = await import('./helpers/fakes');
  return { ...actual, getStripe: () => fakeStripe };
});
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { createClient: () => fakeSupabase };
});
vi.mock('@/lib/rateLimit', async () => {
  const { fakeCheckRateLimitAsync } = await import('./helpers/fakes');
  return { checkRateLimitAsync: fakeCheckRateLimitAsync };
});
vi.mock('@/lib/supabase/server', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { createClient: async () => fakeSupabase };
});

const { POST } = await import('@/app/api/checkout/route');
const { GUEST_LOGIN_REQUIRED_MESSAGE } = await import('@/lib/billing/messages');

function checkoutRequest(body: unknown, token?: string) {
  return new NextRequest('http://localhost:3000/api/checkout', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: {
      'content-type': 'application/json',
      // A spoofed Origin must never end up in Stripe's redirect URLs.
      origin: 'https://evil.example',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

const PLANS = [
  { cycle: 'monthly', price: 'price_test_monthly' },
  { cycle: 'semiannual', price: 'price_test_semiannual' },
  { cycle: 'annual', price: 'price_test_annual' },
] as const;

beforeEach(() => resetAll());

describe('Start Pro / Subscribe without an account', () => {
  for (const { cycle, price } of PLANS) {
    it(`creates a subscription Checkout Session for ${cycle}`, async () => {
      const res = await POST(checkoutRequest({ billingCycle: cycle, email: '  Fan@Example.com ' }));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.url).toBe('https://checkout.stripe.com/c/pay/cs_test_123');

      expect(fakeStripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
      const params = fakeStripe.checkout.sessions.create.mock.calls[0][0];
      expect(params.mode).toBe('subscription');
      expect(params.line_items).toEqual([{ price, quantity: 1 }]);
      expect(params.customer_email).toBe('fan@example.com');
      expect(params.customer).toBeUndefined();
      expect(params.success_url).toBe(
        'http://localhost:3000/welcome?session_id={CHECKOUT_SESSION_ID}'
      );
      expect(params.cancel_url).toBe(
        `http://localhost:3000/home?checkout=cancelled&plan=${cycle}`
      );
      expect(params.metadata).toMatchObject({ checkout_flow: 'guest', billing_cycle: cycle });
      expect(params.metadata.user_id).toBeUndefined();
      // The email is never put in any URL.
      expect(params.success_url).not.toContain('example.com');
      expect(params.cancel_url).not.toContain('example.com');
    });
  }

  it('omits customer_email when no (valid) email is given, letting Stripe collect it', async () => {
    await POST(checkoutRequest({ billingCycle: 'monthly', email: 'not-an-email' }));
    const params = fakeStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.customer_email).toBeUndefined();
  });

  it('accepts the legacy priceId body from older clients', async () => {
    await POST(checkoutRequest({ priceId: 'price_test_annual' }));
    const params = fakeStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.line_items[0].price).toBe('price_test_annual');
  });

  it('rejects an unknown plan or price', async () => {
    const res = await POST(checkoutRequest({ billingCycle: 'weekly', priceId: 'price_live_other' }));
    expect(res.status).toBe(400);
    expect(fakeStripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('does not create any account or grant anything', async () => {
    await POST(checkoutRequest({ billingCycle: 'monthly', email: 'fan@example.com' }));
    expect(db.authUsers).toHaveLength(0);
    expect(db.rows('profiles')).toHaveLength(0);
  });
});

describe('Subscribe while logged in', () => {
  it('links the Checkout Session to the existing account and Stripe customer', async () => {
    const userId = db.addUser('member@example.com');
    db.tokens.set('token-member', userId);

    const res = await POST(checkoutRequest({ billingCycle: 'semiannual' }, 'token-member'));
    expect(res.status).toBe(200);

    const params = fakeStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.mode).toBe('subscription');
    expect(params.line_items).toEqual([{ price: 'price_test_semiannual', quantity: 1 }]);
    expect(params.metadata.user_id).toBe(userId);
    expect(params.subscription_data.metadata.user_id).toBe(userId);
    // A Stripe customer was created for the account and stored on the profile.
    expect(params.customer).toMatch(/^cus_/);
    expect(db.profile(userId)!.stripe_customer_id).toBe(params.customer);
    expect(stripeState.customers.get(params.customer)!.metadata.supabase_user_id).toBe(userId);
    expect(params.success_url.startsWith('http://localhost:3000/')).toBe(true);
  });

  it('blocks a second subscription for an account that is already Pro', async () => {
    const userId = db.addUser('pro@example.com', {
      subscription_tier: 'pro',
      subscription_status: 'active',
    });
    db.tokens.set('token-pro', userId);
    const res = await POST(checkoutRequest({ billingCycle: 'monthly' }, 'token-pro'));
    expect(res.status).toBe(409);
    expect(fakeStripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('rejects a bad token instead of silently falling back to guest checkout', async () => {
    const res = await POST(checkoutRequest({ billingCycle: 'monthly' }, 'not-a-real-token'));
    expect(res.status).toBe(401);
    expect(fakeStripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe('guest checkout for an email that already has Pro', () => {
  it('does not create a session and asks them to log in, without naming the email', async () => {
    db.addUser('Already@Example.com', { subscription_tier: 'pro', subscription_status: 'active' });
    const res = await POST(checkoutRequest({ billingCycle: 'monthly', email: 'already@example.com' }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body).toEqual({ error: GUEST_LOGIN_REQUIRED_MESSAGE, loginRequired: true });
    expect(GUEST_LOGIN_REQUIRED_MESSAGE).toMatch(/If you already have StatTrackr Pro, log in/);
    expect(JSON.stringify(body)).not.toContain('already@example.com');
    expect(fakeStripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it('still lets a free (non-Pro) account pay as a guest', async () => {
    db.addUser('free@example.com');
    const res = await POST(checkoutRequest({ billingCycle: 'monthly', email: 'free@example.com' }));
    expect(res.status).toBe(200);
    expect(fakeStripe.checkout.sessions.create).toHaveBeenCalledTimes(1);
  });

  it('lets a lapsed Pro account (canceled) pay again', async () => {
    db.addUser('lapsed@example.com', { subscription_tier: 'free', subscription_status: 'canceled' });
    const res = await POST(checkoutRequest({ billingCycle: 'annual', email: 'lapsed@example.com' }));
    expect(res.status).toBe(200);
  });

  it('rate-limits repeated guest checkouts for one email', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await POST(checkoutRequest({ billingCycle: 'monthly', email: 'spam@example.com' }));
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});

describe('missing price configuration', () => {
  it('fails with a clear server error, logs the missing variable, and never uses another price', async () => {
    const saved = process.env.STRIPE_PRICE_PRO_SEMIANNUAL;
    delete process.env.STRIPE_PRICE_PRO_SEMIANNUAL;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const res = await POST(checkoutRequest({ billingCycle: 'semiannual', email: 'fan@example.com' }));
      expect(res.status).toBe(500);
      expect((await res.json()).error).toMatch(/not available/i);
      expect(fakeStripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(logged.mock.calls.flat().join(' ')).toContain('STRIPE_PRICE_PRO_SEMIANNUAL');
    } finally {
      process.env.STRIPE_PRICE_PRO_SEMIANNUAL = saved;
    }
  });

  it('has no hard-coded live price IDs left in the code', async () => {
    const { readFileSync } = await import('node:fs');
    for (const file of ['lib/stripe.ts', 'lib/entryIntent.ts', 'app/api/checkout/route.ts']) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/price_1[A-Za-z0-9]{10,}/);
    }
  });
});

describe('Christmas pricing', () => {
  it('guest monthly checkout uses the monthly price with no coupon or discount added', async () => {
    await POST(checkoutRequest({ billingCycle: 'monthly', email: 'fan@example.com' }));
    const params = fakeStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.line_items).toEqual([{ price: 'price_test_monthly', quantity: 1 }]);
    expect(params.discounts).toBeUndefined();
  });
});
