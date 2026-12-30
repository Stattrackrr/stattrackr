import { describe, expect, it, vi } from 'vitest';
import { reconcileUserSubscription } from '@/lib/stripeCustomer';

function setup(customers: any[], subscriptions: any[] = []) {
  const update = vi.fn((_values: Record<string, unknown>) => ({ eq: async () => ({ error: null }) }));
  const supabase = { from: () => ({ update }) } as any;
  const stripe = {
    customers: {
      retrieve: async (id: string) => {
        const found = customers.find((c) => c.id === id);
        if (!found) throw Object.assign(new Error('No such customer'), { code: 'resource_missing' });
        return found;
      },
      list: async () => ({ data: customers }),
      search: async () => ({ data: [] }),
    },
    subscriptions: { list: async () => ({ data: subscriptions }) },
  } as any;
  const run = (knownCustomerId: string | null) =>
    reconcileUserSubscription(
      supabase,
      { userId: 'user_1', email: 'a@example.com', knownCustomerId },
      { stripe, cancelDuplicates: false }
    );
  return { update, run };
}

const sub = (status: string) => ({ id: 'sub_1', status, created: 1, trial_start: null, trial_end: null, items: { data: [] } });

describe('reconcileUserSubscription', () => {
  it('leaves the profile alone when the user was never linked to Stripe', async () => {
    const { update, run } = setup([]);
    const result = await run(null);
    expect(update).not.toHaveBeenCalled();
    expect(result.customerId).toBeNull();
    expect(result.entitling).toBe(false);
  });

  it('only links the customer when they never had a subscription', async () => {
    const { update, run } = setup([{ id: 'cus_1' }]);
    await run(null);
    expect(update.mock.calls).toEqual([[{ stripe_customer_id: 'cus_1' }]]);
  });

  it('writes nothing for an already linked customer with no subscriptions', async () => {
    const { update, run } = setup([{ id: 'cus_1' }]);
    await run('cus_1');
    expect(update).not.toHaveBeenCalled();
  });

  it('still downgrades when a linked customer no longer exists', async () => {
    const { update, run } = setup([]);
    await run('cus_gone');
    expect(update.mock.calls[0][0]).toMatchObject({ subscription_status: null, subscription_tier: 'free' });
  });

  it('keeps an active subscriber on Pro', async () => {
    const { update, run } = setup([{ id: 'cus_1' }], [sub('active')]);
    await run('cus_1');
    expect(update.mock.calls[0][0]).toMatchObject({ subscription_status: 'active', subscription_tier: 'pro' });
  });

  it('finds an unlinked paying customer by email', async () => {
    const { update, run } = setup([{ id: 'cus_1' }], [sub('active')]);
    await run(null);
    expect(update.mock.calls[0][0]).toMatchObject({ stripe_customer_id: 'cus_1', subscription_tier: 'pro' });
  });

  it('downgrades a canceled subscriber', async () => {
    const { update, run } = setup([{ id: 'cus_1' }], [sub('canceled')]);
    await run('cus_1');
    expect(update.mock.calls[0][0]).toMatchObject({ subscription_status: 'canceled', subscription_tier: 'free' });
  });
});
