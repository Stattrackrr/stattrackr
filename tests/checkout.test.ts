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
vi.mock('@/lib/supabase/server', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { createClient: async () => fakeSupabase };
});

const { POST } = await import('@/app/api/checkout/route');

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
