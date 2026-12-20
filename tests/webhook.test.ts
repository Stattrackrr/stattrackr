import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createUserSpy,
  db,
  guestCheckoutSession,
  makeEvent,
  resetAll,
  sentEmails,
  stripeState,
  toStripeSubscription,
  webhookRequest,
} from './helpers/fakes';

vi.mock('@/lib/stripe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/stripe')>();
  const { fakeStripe } = await import('./helpers/fakes');
  return { ...actual, getStripe: () => fakeStripe };
});
vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { createClient: () => fakeSupabase };
});
vi.mock('resend', async () => {
  const { FakeResend } = await import('./helpers/fakes');
  return { Resend: FakeResend };
});
// Referral bookkeeping is out of scope here; keep it inert.
vi.mock('@/lib/referral/reconcile', () => ({
  activateReferralForSubscription: vi.fn(),
  endReferral: vi.fn(),
  markSubscriptionEnded: vi.fn(),
  maybeExpirePastDueReferral: vi.fn(),
  reconcileUserReferralDiscount: vi.fn(),
  recordPendingReferral: vi.fn(),
}));

const { POST } = await import('@/app/api/webhooks/stripe/route');

function snapshot() {
  return JSON.stringify({
    users: db.authUsers,
    profiles: db.rows('profiles'),
    emails: sentEmails.length,
  });
}

beforeEach(() => resetAll());

describe('checkout.session.completed for someone with no account', () => {
  beforeEach(() => {
    stripeState.addCustomer('cus_guest', 'newfan@example.com');
    stripeState.addSubscription({
      id: 'sub_guest',
      customer: 'cus_guest',
      status: 'active',
      priceId: 'price_test_annual',
      interval: 'year',
    });
  });

  it('creates the user with no password, marks them Pro and emails a login link', async () => {
    const event = makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({
        email: 'NewFan@Example.com',
        customer: 'cus_guest',
        subscription: 'sub_guest',
        cycle: 'annual',
      })
    );
    const res = await POST(webhookRequest(event));
    expect(res.status).toBe(200);

    expect(db.authUsers).toHaveLength(1);
    const user = db.authUsers[0];
    expect(user.email).toBe('newfan@example.com');
    expect(user.password).toBeUndefined();
    expect(createUserSpy.mock.calls[0][0].password).toBeUndefined();

    expect(db.profile(user.id)).toMatchObject({
      subscription_tier: 'pro',
      subscription_status: 'active',
      subscription_billing_cycle: 'annual',
      stripe_customer_id: 'cus_guest',
      stripe_subscription_id: 'sub_guest',
    });
    // Stripe customer now points back at the account, for later subscription events.
    expect(stripeState.customers.get('cus_guest')!.metadata.supabase_user_id).toBe(user.id);

    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe('newfan@example.com');
    expect(sentEmails[0].subject).toMatch(/Finish setting up/);
    expect(sentEmails[0].html).toContain(
      encodeURIComponent('http://localhost:3000/auth/callback?next=%2Fauth%2Fupdate-password%3Fsetup%3D1')
    );
  });

  it('upgrades the existing account for that email instead of creating a duplicate', async () => {
    const existingId = db.addUser('NEWFAN@example.com', { username: 'newfan' });
    const event = makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({ email: 'newfan@example.com', customer: 'cus_guest', subscription: 'sub_guest' })
    );
    const res = await POST(webhookRequest(event));
    expect(res.status).toBe(200);

    expect(createUserSpy).not.toHaveBeenCalled();
    expect(db.authUsers).toHaveLength(1);
    expect(db.rows('profiles')).toHaveLength(1);
    expect(db.profile(existingId)).toMatchObject({
      subscription_tier: 'pro',
      stripe_customer_id: 'cus_guest',
      stripe_subscription_id: 'sub_guest',
    });
    expect(db.authUsers[0].password).toBe('existing-password');
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].subject).toMatch(/log in/i);
  });

  it('an existing account that never finished setup gets the setup link again', async () => {
    db.addUser('halfway@example.com', { username: null }, '');
    const event = makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({ email: 'halfway@example.com', customer: 'cus_guest', subscription: 'sub_guest' })
    );
    expect((await POST(webhookRequest(event))).status).toBe(200);
    expect(createUserSpy).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].subject).toMatch(/Finish setting up/);
    expect(sentEmails[0].html).toContain(encodeURIComponent('update-password%3Fsetup%3D1'));
  });

  it('handles the same event delivered twice only once', async () => {
    const event = makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({ email: 'newfan@example.com', customer: 'cus_guest', subscription: 'sub_guest' }),
      'evt_same_twice'
    );
    const first = await POST(webhookRequest(event));
    const afterFirst = snapshot();
    const second = await POST(webhookRequest(event));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ duplicate: true });
    expect(snapshot()).toBe(afterFirst);
    expect(db.authUsers).toHaveLength(1);
    expect(sentEmails).toHaveLength(1);
    expect(createUserSpy).toHaveBeenCalledTimes(1);
  });

  it('does not repeat the upgrade or email when Stripe sends a new event for the same session', async () => {
    const session = guestCheckoutSession({
      email: 'newfan@example.com',
      customer: 'cus_guest',
      subscription: 'sub_guest',
    });
    await POST(webhookRequest(makeEvent('checkout.session.completed', session, 'evt_a')));
    await POST(webhookRequest(makeEvent('checkout.session.completed', session, 'evt_b')));
    expect(db.authUsers).toHaveLength(1);
    expect(sentEmails).toHaveLength(1);
  });

  it('does not grant Pro if the subscription is not actually paid', async () => {
    stripeState.subscriptions.get('sub_guest')!.status = 'incomplete';
    const event = makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({ email: 'newfan@example.com', customer: 'cus_guest', subscription: 'sub_guest' })
    );
    await POST(webhookRequest(event));
    expect(db.rows('profiles')[0].subscription_tier).toBe('free');
  });
});

describe('signature checks', () => {
  const event = () =>
    makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({ email: 'attacker@example.com', customer: 'cus_x', subscription: 'sub_x' })
    );

  beforeEach(() => {
    stripeState.addCustomer('cus_x', 'attacker@example.com');
    stripeState.addSubscription({ id: 'sub_x', customer: 'cus_x', status: 'active', priceId: 'price_test_monthly' });
  });

  it('rejects a missing signature and changes nothing', async () => {
    const res = await POST(webhookRequest(event(), { signature: null }));
    expect(res.status).toBe(400);
    expect(db.authUsers).toHaveLength(0);
    expect(db.rows('profiles')).toHaveLength(0);
    expect(db.rows('stripe_webhook_events')).toHaveLength(0);
    expect(sentEmails).toHaveLength(0);
  });

  it('rejects a signature made with the wrong secret and changes nothing', async () => {
    const res = await POST(webhookRequest(event(), { secret: 'whsec_wrong' }));
    expect(res.status).toBe(400);
    expect(db.authUsers).toHaveLength(0);
    expect(db.rows('stripe_webhook_events')).toHaveLength(0);
    expect(sentEmails).toHaveLength(0);
  });

  it('rejects a garbage signature header', async () => {
    const res = await POST(webhookRequest(event(), { signature: 't=1,v1=deadbeef' }));
    expect(res.status).toBe(400);
    expect(db.authUsers).toHaveLength(0);
  });
});

describe('logged-in checkout (metadata.user_id)', () => {
  it('upgrades that account', async () => {
    const userId = db.addUser('member@example.com', { stripe_customer_id: 'cus_member' });
    stripeState.addCustomer('cus_member', 'member@example.com', { supabase_user_id: userId });
    stripeState.addSubscription({ id: 'sub_member', customer: 'cus_member', status: 'active', priceId: 'price_test_monthly' });

    const event = makeEvent('checkout.session.completed', {
      id: 'cs_member',
      object: 'checkout.session',
      customer: 'cus_member',
      subscription: 'sub_member',
      customer_details: { email: 'member@example.com' },
      metadata: { user_id: userId, billing_cycle: 'monthly', has_trial: 'false' },
    });
    const res = await POST(webhookRequest(event));
    expect(res.status).toBe(200);
    expect(db.authUsers).toHaveLength(1);
    expect(db.profile(userId)).toMatchObject({
      subscription_tier: 'pro',
      subscription_status: 'active',
      stripe_subscription_id: 'sub_member',
    });
    expect(sentEmails).toHaveLength(0); // already logged in: no login link
  });
});

describe('subscription changes', () => {
  let userId: string;
  beforeEach(() => {
    userId = db.addUser('pro@example.com', {
      subscription_tier: 'pro',
      subscription_status: 'active',
      subscription_billing_cycle: 'monthly',
      stripe_customer_id: 'cus_pro',
      stripe_subscription_id: 'sub_pro',
    });
    stripeState.addCustomer('cus_pro', 'pro@example.com', { supabase_user_id: userId });
    stripeState.addSubscription({ id: 'sub_pro', customer: 'cus_pro', status: 'active', priceId: 'price_test_monthly' });
  });

  it('customer.subscription.deleted removes Pro', async () => {
    stripeState.subscriptions.get('sub_pro')!.status = 'canceled';
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_pro')!);
    const res = await POST(webhookRequest(makeEvent('customer.subscription.deleted', sub)));
    expect(res.status).toBe(200);
    expect(db.profile(userId)).toMatchObject({ subscription_tier: 'free', subscription_status: 'canceled' });
  });

  it('customer.subscription.updated to past_due (failed renewal) removes Pro', async () => {
    stripeState.subscriptions.get('sub_pro')!.status = 'past_due';
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_pro')!);
    await POST(webhookRequest(makeEvent('customer.subscription.updated', sub)));
    expect(db.profile(userId)).toMatchObject({ subscription_tier: 'free', subscription_status: 'past_due' });
  });

  it('customer.subscription.updated with a plan change updates the plan', async () => {
    Object.assign(stripeState.subscriptions.get('sub_pro')!, {
      priceId: 'price_test_annual',
      interval: 'year',
    });
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_pro')!);
    await POST(webhookRequest(makeEvent('customer.subscription.updated', sub)));
    expect(db.profile(userId)).toMatchObject({
      subscription_tier: 'pro',
      subscription_status: 'active',
      subscription_billing_cycle: 'annual',
    });
  });

  it('customer.subscription.updated for the 6-month price records semiannual', async () => {
    stripeState.subscriptions.get('sub_pro')!.priceId = 'price_test_semiannual';
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_pro')!);
    await POST(webhookRequest(makeEvent('customer.subscription.updated', sub)));
    expect(db.profile(userId)!.subscription_billing_cycle).toBe('semiannual');
  });

  it('a guest-created account is found by later subscription events', async () => {
    stripeState.addCustomer('cus_guest2', 'later@example.com');
    stripeState.addSubscription({ id: 'sub_guest2', customer: 'cus_guest2', status: 'active', priceId: 'price_test_monthly' });
    await POST(
      webhookRequest(
        makeEvent(
          'checkout.session.completed',
          guestCheckoutSession({ email: 'later@example.com', customer: 'cus_guest2', subscription: 'sub_guest2' })
        )
      )
    );
    const guest = db.authUsers.find((u) => u.email === 'later@example.com')!;
    expect(db.profile(guest.id)!.subscription_tier).toBe('pro');

    stripeState.subscriptions.get('sub_guest2')!.status = 'canceled';
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_guest2')!);
    await POST(webhookRequest(makeEvent('customer.subscription.deleted', sub)));
    expect(db.profile(guest.id)!.subscription_tier).toBe('free');
  });
});

describe('subscription events that arrive before checkout.session.completed', () => {
  beforeEach(() => {
    stripeState.addCustomer('cus_early', 'early@example.com');
    stripeState.addSubscription({ id: 'sub_early', customer: 'cus_early', status: 'active', priceId: 'price_test_monthly' });
  });
  const completed = () =>
    makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({ email: 'early@example.com', customer: 'cus_early', subscription: 'sub_early' })
    );

  it('subscription.created first (no account yet): accepted, then checkout makes them Pro', async () => {
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_early')!);
    const early = await POST(webhookRequest(makeEvent('customer.subscription.created', sub)));
    expect(early.status).toBe(200);
    expect(db.authUsers).toHaveLength(0);

    await POST(webhookRequest(completed()));
    const user = db.authUsers.find((u) => u.email === 'early@example.com')!;
    expect(db.profile(user.id)).toMatchObject({
      subscription_tier: 'pro',
      stripe_subscription_id: 'sub_early',
    });
    expect(sentEmails).toHaveLength(1);
  });

  it('subscription.updated (past_due) first: checkout applies the live status, not a stale one', async () => {
    stripeState.subscriptions.get('sub_early')!.status = 'past_due';
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_early')!);
    await POST(webhookRequest(makeEvent('customer.subscription.updated', sub)));
    await POST(webhookRequest(completed()));
    const user = db.authUsers.find((u) => u.email === 'early@example.com')!;
    expect(db.profile(user.id)!.subscription_tier).toBe('free');
  });

  it('subscription.deleted first: the late checkout event does not grant Pro', async () => {
    stripeState.subscriptions.get('sub_early')!.status = 'canceled';
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_early')!);
    await POST(webhookRequest(makeEvent('customer.subscription.deleted', sub)));
    await POST(webhookRequest(completed()));
    const user = db.authUsers.find((u) => u.email === 'early@example.com')!;
    expect(db.profile(user.id)!.subscription_tier).toBe('free');
  });

  it('subscription.created first for an email that already has an account: upgrades it once', async () => {
    const existingId = db.addUser('early@example.com');
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_early')!);
    await POST(webhookRequest(makeEvent('customer.subscription.created', sub)));
    expect(db.profile(existingId)!.subscription_tier).toBe('pro'); // found by customer email
    await POST(webhookRequest(completed()));
    expect(db.authUsers).toHaveLength(1);
    expect(db.profile(existingId)).toMatchObject({ subscription_tier: 'pro', stripe_subscription_id: 'sub_early' });
  });
});

describe('double payment', () => {
  let userId: string;
  beforeEach(() => {
    userId = db.addUser('twice@example.com', {
      subscription_tier: 'pro',
      subscription_status: 'active',
      stripe_customer_id: 'cus_old',
      stripe_subscription_id: 'sub_old',
    });
    stripeState.addCustomer('cus_old', 'twice@example.com', { supabase_user_id: userId });
    stripeState.addSubscription({
      id: 'sub_old', customer: 'cus_old', status: 'active', priceId: 'price_test_monthly', created: 1_700_000_000,
    });
    // Second payment, e.g. email typed into Stripe instead of the survey, so the pre-check couldn't stop it.
    stripeState.addCustomer('cus_dup', 'twice@example.com');
    stripeState.addSubscription({
      id: 'sub_dup', customer: 'cus_dup', status: 'active', priceId: 'price_test_monthly', created: 1_700_100_000,
    });
  });
  const dupEvent = (id?: string) =>
    makeEvent(
      'checkout.session.completed',
      guestCheckoutSession({ email: 'twice@example.com', customer: 'cus_dup', subscription: 'sub_dup' }),
      id
    );

  it('cancels the duplicate, refunds its payment and emails the customer', async () => {
    stripeState.addPaidInvoice('sub_old', { amount: 2000, email: 'twice@example.com', daysAgo: 3 });
    await POST(webhookRequest(dupEvent()));

    expect(db.authUsers).toHaveLength(1);
    const cancelled = ['sub_old', 'sub_dup'].filter(
      (id) => stripeState.subscriptions.get(id)!.status === 'canceled'
    );
    expect(cancelled).toEqual(['sub_old']);
    expect(stripeState.refunds).toHaveLength(1);
    expect(stripeState.refunds[0]).toMatchObject({ payment_intent: 'pi_sub_old', amount: 2000 });
    expect(db.profile(userId)).toMatchObject({ subscription_tier: 'pro', stripe_subscription_id: 'sub_dup' });

    const refundEmails = sentEmails.filter((e) => /refunded/i.test(e.subject));
    expect(refundEmails).toHaveLength(1);
    expect(refundEmails[0].to).toBe('twice@example.com');
    expect(refundEmails[0].html).toContain('20.00 AUD');
  });

  it('refunds and emails only once when events repeat', async () => {
    stripeState.addPaidInvoice('sub_old', { email: 'twice@example.com', daysAgo: 3 });
    await POST(webhookRequest(dupEvent('evt_dup_1')));
    await POST(webhookRequest(dupEvent('evt_dup_1'))); // same event re-delivered
    await POST(webhookRequest(dupEvent('evt_dup_2'))); // different event, same session
    const sub = toStripeSubscription(stripeState.subscriptions.get('sub_dup')!);
    await POST(webhookRequest(makeEvent('customer.subscription.updated', sub)));

    expect(stripeState.refunds).toHaveLength(1);
    expect(sentEmails.filter((e) => /refunded/i.test(e.subject))).toHaveLength(1);
  });

  it('does not auto-refund a payment older than the refund window', async () => {
    stripeState.addPaidInvoice('sub_old', { email: 'twice@example.com', daysAgo: 90 });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await POST(webhookRequest(dupEvent()));
    expect(stripeState.subscriptions.get('sub_old')!.status).toBe('canceled');
    expect(stripeState.refunds).toHaveLength(0);
    expect(sentEmails.filter((e) => /refunded/i.test(e.subject))).toHaveLength(0);
    expect(warn.mock.calls.flat().join(' ')).toMatch(/Review manually/);
  });

  it('skips the refund (and email) if that payment was already refunded', async () => {
    stripeState.addPaidInvoice('sub_old', { email: 'twice@example.com', daysAgo: 3 });
    stripeState.refunds.push({ id: 're_manual', payment_intent: 'pi_sub_old', amount: 2000, currency: 'aud' });
    await POST(webhookRequest(dupEvent()));
    expect(stripeState.refunds).toHaveLength(1);
    expect(sentEmails.filter((e) => /refunded/i.test(e.subject))).toHaveLength(0);
  });
});
