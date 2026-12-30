import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db, fakeStripe, fakeSupabase, resetAll, stripeState } from './helpers/fakes';
import { buildAccessEndingEmail, formatExpiry } from '@/lib/billing/accessEndingEmail';
import { sendAccessEndingReminders } from '@/lib/billing/accessEndingReminder';

const HOUR = 3600;
const NOW = new Date('2026-12-30T10:00:00Z');
const at = (hours: number) => NOW.getTime() / 1000 + hours * HOUR;

/** Resend stand-in that honours idempotency keys, as the real one does for 24 hours. */
function makeResend() {
  const delivered: any[] = [];
  const keys = new Set<string>();
  const unsubscribed = new Set<string>();
  const state = { contactError: null as any, sendError: null as any };
  return {
    delivered,
    unsubscribed,
    state,
    client: {
      contacts: {
        get: async ({ email }: { email: string }) =>
          state.contactError
            ? { data: null, error: state.contactError }
            : unsubscribed.has(email)
              ? { data: { email, unsubscribed: true }, error: null }
              : { data: null, error: { name: 'not_found', message: 'Contact not found' } },
      },
      emails: {
        send: async (msg: any, opts: { idempotencyKey: string }) => {
          if (state.sendError) return { data: null, error: state.sendError };
          if (!keys.has(opts.idempotencyKey)) {
            keys.add(opts.idempotencyKey);
            delivered.push(msg);
          }
          return { data: { id: 'email_1' }, error: null };
        },
      },
    } as any,
  };
}

let resend: ReturnType<typeof makeResend>;
const run = (now = NOW, supabase: any = fakeSupabase) =>
  sendAccessEndingReminders({
    stripe: fakeStripe as any,
    supabase,
    resend: resend.client,
    from: 'StatTrackr <hello@stattrackr.test>',
    appUrl: 'https://www.stattrackr.co',
    now,
  });

function addCancelled(name: string, hoursLeft: number, sub: Record<string, unknown> = {}) {
  stripeState.addCustomer(`cus_${name}`, `${name}@example.com`);
  stripeState.addSubscription({
    id: `sub_${name}`,
    customer: `cus_${name}`,
    status: 'active',
    priceId: 'price_test_monthly',
    cancelAtPeriodEnd: true,
    periodEnd: at(hoursLeft),
    ...sub,
  });
  return db.addUser(`${name}@example.com`, {
    stripe_customer_id: `cus_${name}`,
    first_name: 'Sam',
  });
}

beforeEach(() => {
  resetAll();
  resend = makeResend();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('who gets the email', () => {
  it('sends with their name and expiry date when 3 days are left', async () => {
    addCancelled('sam', 71.5);
    const result = await run();
    expect(result).toEqual({ due: 1, outcomes: { sent: 1 }, failed: [] });
    expect(resend.delivered[0]).toMatchObject({
      to: 'sam@example.com',
      subject: 'Your StatTrackr Pro access ends in 3 days',
    });
    expect(resend.delivered[0].html).toContain('Hi Sam,');
    expect(resend.delivered[0].html).toContain('2 January 2027');
    expect(resend.delivered[0].html).toContain('https://www.stattrackr.co/subscription');
  });

  it.each([
    [72.01, 0],
    [72, 1],
    [60.01, 1],
    [60, 0],
    [24, 0],
    [-1, 0],
  ])('with %s hours left sends %s', async (hours, expected) => {
    addCancelled('sam', hours);
    await run();
    expect(resend.delivered).toHaveLength(expected);
  });

  it('handles cancellations Stripe records as a cancel_at date', async () => {
    addCancelled('sam', 700, { cancelAtPeriodEnd: false, cancelAt: at(71) });
    await run();
    expect(resend.delivered).toHaveLength(1);
  });

  it('ignores people who are renewing, past due or already ended', async () => {
    addCancelled('renewing', 71, { cancelAtPeriodEnd: false });
    addCancelled('pastdue', 71, { status: 'past_due' });
    addCancelled('ended', 71, { status: 'canceled' });
    expect((await run()).due).toBe(0);
  });

  it('skips people who unsubscribed in Resend', async () => {
    addCancelled('sam', 71);
    resend.unsubscribed.add('sam@example.com');
    expect((await run()).outcomes).toEqual({ unsubscribed: 1 });
    expect(resend.delivered).toHaveLength(0);
  });
});

describe('reactivation', () => {
  it('does not send if they reactivate between the list and the send', async () => {
    addCancelled('sam', 71);
    const realFrom = fakeSupabase.from;
    const supabase = {
      ...fakeSupabase,
      from: (table: string) => {
        stripeState.subscriptions.get('sub_sam')!.cancelAtPeriodEnd = false;
        return realFrom(table);
      },
    };
    expect((await run(NOW, supabase)).outcomes).toEqual({ not_cancelling: 1 });
    expect(resend.delivered).toHaveLength(0);
  });

  it('does not send if they started another subscription', async () => {
    addCancelled('sam', 71);
    stripeState.addCustomer('cus_new', 'sam@example.com');
    stripeState.addSubscription({
      id: 'sub_new',
      customer: 'cus_new',
      status: 'active',
      priceId: 'price_test_annual',
    });
    expect((await run()).outcomes).toEqual({ has_other_subscription: 1 });
    expect(resend.delivered).toHaveLength(0);
  });
});

describe('duplicates and failures', () => {
  it('sends once across hourly runs', async () => {
    addCancelled('sam', 72);
    await run();
    const later = await run(new Date(NOW.getTime() + HOUR * 1000));
    expect(later.outcomes).toEqual({ already_sent: 1 });
    expect(resend.delivered).toHaveLength(1);
  });

  it('sends once when two runs overlap', async () => {
    addCancelled('sam', 71);
    await Promise.all([run(), run()]);
    expect(resend.delivered).toHaveLength(1);
    expect(db.rows('access_ending_emails')).toHaveLength(1);
  });

  it('sends again for a later cancellation', async () => {
    addCancelled('sam', 71);
    await run();
    stripeState.subscriptions.get('sub_sam')!.periodEnd = at(71 + 720);
    await run(new Date(NOW.getTime() + 720 * HOUR * 1000));
    expect(resend.delivered).toHaveLength(2);
  });

  it('retries on the next run after Resend fails', async () => {
    addCancelled('sam', 71);
    resend.state.sendError = { name: 'application_error', message: 'down' };
    expect((await run()).failed).toHaveLength(1);
    resend.state.sendError = null;
    expect((await run()).outcomes).toEqual({ sent: 1 });
  });

  it('does not send when the unsubscribe list or send log cannot be read', async () => {
    addCancelled('sam', 71);
    resend.state.contactError = { name: 'restricted_api_key', message: 'send only' };
    expect((await run()).failed).toHaveLength(1);
    resend.state.contactError = null;
    const noTable = {
      ...fakeSupabase,
      from: (table: string) =>
        table === 'access_ending_emails'
          ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'missing table' } }) }) }) }
          : fakeSupabase.from(table),
    };
    expect((await run(NOW, noTable)).failed).toHaveLength(1);
    expect(resend.delivered).toHaveLength(0);
  });

  it('one failure does not stop the others', async () => {
    addCancelled('a', 71);
    addCancelled('b', 71);
    fakeStripe.customers.list.mockRejectedValueOnce(new Error('stripe hiccup'));
    const result = await run();
    expect(result.failed).toHaveLength(1);
    expect(result.outcomes).toEqual({ sent: 1 });
  });
});

describe('template', () => {
  it('shows the Sydney date and zone, across midnight and daylight saving', () => {
    expect(formatExpiry(new Date('2027-01-01T14:30:00Z'))).toEqual({
      date: '2 January 2027',
      time: expect.stringMatching(/^1:30\s?am AEDT$/),
    });
    expect(formatExpiry(new Date('2027-07-01T13:30:00Z'))).toEqual({
      date: '1 July 2027',
      time: expect.stringMatching(/^11:30\s?pm AEST$/),
    });
  });

  it('escapes names and copes without one', () => {
    const base = { accessEndsAt: NOW, daysRemaining: 3, appUrl: 'https://x.test' };
    expect(buildAccessEndingEmail({ ...base, firstName: '<b>Al' }).html).toContain('Hi &lt;b&gt;Al,');
    expect(buildAccessEndingEmail({ ...base, firstName: null }).html).toContain('Hi there,');
  });
});

it('the cron route rejects calls without the secret', async () => {
  process.env.CRON_SECRET = 'cron-test-secret';
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const { GET } = await import('@/app/api/cron/access-ending-emails/route');
  const res = await GET(new NextRequest('http://localhost/api/cron/access-ending-emails'));
  expect(res.status).toBe(401);
});
