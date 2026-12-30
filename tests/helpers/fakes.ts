/**
 * In-memory stand-ins for Supabase and Stripe. Stripe signature checking uses the
 * real `stripe` library code (offline), so signature tests are genuine.
 */
import Stripe from 'stripe';
import { NextRequest } from 'next/server';
import { vi } from 'vitest';

/* ------------------------------ Supabase ------------------------------ */

type Row = Record<string, any>;
const PRIMARY_KEYS: Record<string, string> = {
  profiles: 'id',
  stripe_webhook_events: 'event_id',
  access_ending_emails: 'reminder_key',
};

function likeToRegex(pattern: string): RegExp {
  let out = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '\\' && i + 1 < pattern.length) {
      out += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    } else if (ch === '%') out += '.*';
    else if (ch === '_') out += '.';
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${out}$`, 'i');
}

export const db = {
  tables: new Map<string, Row[]>(),
  authUsers: [] as { id: string; email: string; password?: string; email_confirm?: boolean }[],
  tokens: new Map<string, string>(), // access token -> user id
  nextId: 1,
  rows(table: string): Row[] {
    if (!this.tables.has(table)) this.tables.set(table, []);
    return this.tables.get(table)!;
  },
  reset() {
    this.tables = new Map();
    this.authUsers = [];
    this.tokens = new Map();
    this.nextId = 1;
  },
  /** Make an account the way signup + the handle_new_user trigger would. */
  addUser(email: string, profile: Row = {}, password = 'existing-password') {
    const id = `user-${this.nextId++}`;
    this.authUsers.push({ id, email, password, email_confirm: true });
    this.rows('profiles').push({
      id,
      email,
      subscription_tier: 'free',
      subscription_status: null,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      has_used_trial: false,
      trial_used_at: null,
      ...profile,
    });
    return id;
  },
  profile(id: string) {
    return this.rows('profiles').find((row) => row.id === id);
  },
};

class FakeQuery {
  private filters: ((row: Row) => boolean)[] = [];
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private payload: any = null;
  private upsertOpts: any = null;
  private max: number | null = null;
  private returning = false;

  constructor(private table: string) {}

  select() {
    if (this.op !== 'select') this.returning = true;
    return this;
  }
  is(col: string, val: unknown) {
    this.filters.push((row) => (val === null ? row[col] == null : row[col] === val));
    return this;
  }
  order() {
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push((row) => row[col] === val);
    return this;
  }
  ilike(col: string, pattern: string) {
    const re = likeToRegex(pattern);
    this.filters.push((row) => typeof row[col] === 'string' && re.test(row[col]));
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.op = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  update(patch: Row) {
    this.op = 'update';
    this.payload = patch;
    return this;
  }
  upsert(row: Row, opts?: any) {
    this.op = 'upsert';
    this.payload = row;
    this.upsertOpts = opts ?? {};
    return this;
  }
  delete() {
    this.op = 'delete';
    return this;
  }
  maybeSingle() {
    return this.run('maybe');
  }
  single() {
    return this.run('single');
  }
  then<A, B>(ok?: ((v: any) => A) | null, bad?: ((e: any) => B) | null) {
    return this.run('many').then(ok, bad);
  }

  private matches() {
    return db.rows(this.table).filter((row) => this.filters.every((f) => f(row)));
  }

  private async run(mode: 'many' | 'maybe' | 'single'): Promise<{ data: any; error: any }> {
    const rows = db.rows(this.table);
    const pk = PRIMARY_KEYS[this.table] ?? 'id';
    switch (this.op) {
      case 'insert': {
        for (const row of this.payload as Row[]) {
          if (rows.some((r) => r[pk] === row[pk])) {
            return { data: null, error: { code: '23505', message: 'duplicate key value' } };
          }
        }
        const added: Row[] = (this.payload as Row[]).map((r) => ({
          ...(pk === 'id' && !r.id ? { id: `row-${db.nextId++}` } : {}),
          ...r,
        }));
        // Unique visitor_id on survey rows, like the real index.
        if (this.table === 'home_survey_responses') {
          for (const row of added) {
            if (row.visitor_id && rows.some((r) => r.visitor_id === row.visitor_id)) {
              return { data: null, error: { code: '23505', message: 'duplicate visitor_id' } };
            }
          }
        }
        rows.push(...added);
        if (!this.returning) return { data: null, error: null };
        return { data: mode === 'many' ? added : added[0], error: null };
      }
      case 'upsert': {
        const key = this.upsertOpts.onConflict ?? pk;
        const existing = rows.find((r) => r[key] === this.payload[key]);
        if (existing) {
          if (!this.upsertOpts.ignoreDuplicates) Object.assign(existing, this.payload);
        } else rows.push({ ...this.payload });
        return { data: null, error: null };
      }
      case 'update': {
        for (const row of this.matches()) Object.assign(row, this.payload);
        return { data: null, error: null };
      }
      case 'delete': {
        const keep = rows.filter((row) => !this.filters.every((f) => f(row)));
        db.tables.set(this.table, keep);
        return { data: null, error: null };
      }
      default: {
        let found = this.matches().map((r) => ({ ...r }));
        if (this.max !== null) found = found.slice(0, this.max);
        if (mode === 'many') return { data: found, error: null };
        if (found.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } };
        if (found.length === 0) {
          return mode === 'single'
            ? { data: null, error: { code: 'PGRST116', message: 'no rows' } }
            : { data: null, error: null };
        }
        return { data: found[0], error: null };
      }
    }
  }
}

export const createUserSpy = vi.fn();
export const generateLinkSpy = vi.fn();

export const fakeSupabase = {
  from: (table: string) => new FakeQuery(table),
  auth: {
    async getUser(token?: string) {
      const id = token ? db.tokens.get(token) : undefined;
      const user = db.authUsers.find((u) => u.id === id);
      return user
        ? { data: { user: { id: user.id, email: user.email } }, error: null }
        : { data: { user: null }, error: { message: 'invalid token' } };
    },
    admin: {
      async createUser(attrs: { email: string; password?: string; email_confirm?: boolean; user_metadata?: any }) {
        createUserSpy(attrs);
        if (db.authUsers.some((u) => u.email.toLowerCase() === attrs.email.toLowerCase())) {
          return {
            data: { user: null },
            error: { message: 'A user with this email address has already been registered' },
          };
        }
        const id = `user-${db.nextId++}`;
        db.authUsers.push({ id, email: attrs.email, password: attrs.password, email_confirm: attrs.email_confirm });
        // handle_new_user trigger
        db.rows('profiles').push({
          id,
          email: attrs.email,
          subscription_tier: 'free',
          subscription_status: null,
          stripe_customer_id: null,
          stripe_subscription_id: null,
          has_used_trial: false,
          trial_used_at: null,
        });
        return { data: { user: { id, email: attrs.email } }, error: null };
      },
      async generateLink(params: { type: string; email: string; options?: { redirectTo?: string } }) {
        generateLinkSpy(params);
        const user = db.authUsers.find((u) => u.email.toLowerCase() === params.email.toLowerCase());
        if (!user) return { data: null, error: { message: 'User not found' } };
        const redirect = encodeURIComponent(params.options?.redirectTo ?? '');
        return {
          data: {
            user: { id: user.id, email: user.email },
            properties: { action_link: `https://supabase.test/auth/v1/verify?token=t&redirect_to=${redirect}` },
          },
          error: null,
        };
      },
    },
  },
};

/* ------------------------------- Stripe ------------------------------- */

const signingStripe = new Stripe('sk_test_placeholder_not_a_real_key');

type FakeSub = {
  id: string;
  customer: string;
  status: string;
  priceId: string;
  interval?: 'month' | 'year';
  intervalCount?: number;
  created?: number;
  latestInvoice?: string;
  cancelAt?: number | null;
  cancelAtPeriodEnd?: boolean;
  periodEnd?: number;
};

type FakeInvoice = {
  id: string;
  status: string;
  amount_paid: number;
  customer_email: string | null;
  paidAt: number | null;
  paymentIntent: string;
};

export const stripeState = {
  customers: new Map<string, { id: string; email: string | null; metadata: Record<string, string> }>(),
  subscriptions: new Map<string, FakeSub>(),
  invoices: new Map<string, FakeInvoice>(),
  refunds: [] as { id: string; payment_intent: string; amount: number; currency: string; idempotencyKey?: string }[],
  reset() {
    this.customers = new Map();
    this.subscriptions = new Map();
    this.invoices = new Map();
    this.refunds = [];
  },
  /** A paid invoice `daysAgo` days old, linked as the subscription's latest invoice. */
  addPaidInvoice(subId: string, opts: { amount?: number; email?: string | null; daysAgo?: number } = {}) {
    const id = `in_${subId}`;
    this.invoices.set(id, {
      id,
      status: 'paid',
      amount_paid: opts.amount ?? 2000,
      customer_email: opts.email ?? null,
      paidAt: Math.floor(Date.now() / 1000) - Math.round((opts.daysAgo ?? 1) * 86400),
      paymentIntent: `pi_${subId}`,
    });
    const sub = this.subscriptions.get(subId);
    if (sub) sub.latestInvoice = id;
    return id;
  },
  addCustomer(id: string, email: string | null, metadata: Record<string, string> = {}) {
    this.customers.set(id, { id, email, metadata });
  },
  addSubscription(sub: FakeSub) {
    this.subscriptions.set(sub.id, sub);
  },
};

export function toStripeSubscription(sub: FakeSub): any {
  return {
    id: sub.id,
    object: 'subscription',
    customer: sub.customer,
    status: sub.status,
    created: sub.created ?? 1_700_000_000,
    latest_invoice: sub.latestInvoice ?? null,
    cancel_at_period_end: sub.cancelAtPeriodEnd ?? false,
    cancel_at: sub.cancelAt ?? null,
    trial_start: null,
    trial_end: null,
    metadata: {},
    items: {
      data: [
        {
          current_period_end: sub.periodEnd ?? 1_800_000_000,
          price: {
            id: sub.priceId,
            recurring: { interval: sub.interval ?? 'month', interval_count: sub.intervalCount ?? 1 },
          },
        },
      ],
    },
  };
}

export const fakeStripe = {
  webhooks: signingStripe.webhooks,
  invoices: {
    retrieve: vi.fn(async (id: string) => {
      const inv = stripeState.invoices.get(id);
      if (!inv) throw Object.assign(new Error('No such invoice'), { code: 'resource_missing' });
      return {
        id: inv.id,
        object: 'invoice',
        status: inv.status,
        amount_paid: inv.amount_paid,
        customer_email: inv.customer_email,
        status_transitions: { paid_at: inv.paidAt },
        payments: {
          data: [{ status: 'paid', payment: { type: 'payment_intent', payment_intent: inv.paymentIntent } }],
        },
      };
    }),
  },
  refunds: {
    list: vi.fn(async ({ payment_intent }: { payment_intent?: string }) => ({
      data: stripeState.refunds.filter((r) => r.payment_intent === payment_intent),
    })),
    create: vi.fn(async (params: any, options?: { idempotencyKey?: string }) => {
      const prior = stripeState.refunds.find(
        (r) => options?.idempotencyKey && r.idempotencyKey === options.idempotencyKey
      );
      if (prior) return { ...prior, lastResponse: { headers: { 'idempotent-replayed': 'true' } } };
      const inv = [...stripeState.invoices.values()].find((i) => i.paymentIntent === params.payment_intent);
      const refund = {
        id: `re_${stripeState.refunds.length + 1}`,
        payment_intent: params.payment_intent,
        amount: inv?.amount_paid ?? 0,
        currency: 'aud',
        idempotencyKey: options?.idempotencyKey,
      };
      stripeState.refunds.push(refund);
      return { ...refund, lastResponse: { headers: {} } };
    }),
  },
  checkout: {
    sessions: {
      create: vi.fn(async (params: any) => ({
        id: 'cs_test_123',
        url: 'https://checkout.stripe.com/c/pay/cs_test_123',
        ...params,
      })),
    },
  },
  customers: {
    retrieve: vi.fn(async (id: string) => {
      const c = stripeState.customers.get(id);
      if (!c) throw Object.assign(new Error('No such customer'), { code: 'resource_missing' });
      return { object: 'customer', ...c };
    }),
    list: vi.fn(async ({ email }: { email?: string }) => ({
      data: [...stripeState.customers.values()]
        .filter((c) => !email || c.email?.toLowerCase() === email.toLowerCase())
        .map((c) => ({ object: 'customer', ...c })),
    })),
    search: vi.fn(async ({ query }: { query: string }) => {
      const m = query.match(/supabase_user_id'\]:'([^']+)'/);
      return {
        data: [...stripeState.customers.values()]
          .filter((c) => m && c.metadata.supabase_user_id === m[1])
          .map((c) => ({ object: 'customer', ...c })),
      };
    }),
    create: vi.fn(async (params: any) => {
      const id = `cus_new_${stripeState.customers.size + 1}`;
      stripeState.addCustomer(id, params.email ?? null, params.metadata ?? {});
      return { object: 'customer', ...stripeState.customers.get(id)! };
    }),
    update: vi.fn(async (id: string, params: any) => {
      const c = stripeState.customers.get(id);
      if (c) Object.assign(c.metadata, params.metadata ?? {});
      return { object: 'customer', ...c };
    }),
  },
  subscriptions: {
    retrieve: vi.fn(async (id: string) => {
      const s = stripeState.subscriptions.get(id);
      if (!s) throw Object.assign(new Error('No such subscription'), { code: 'resource_missing' });
      return toStripeSubscription(s);
    }),
    list: vi.fn(async ({ customer, status }: { customer?: string; status?: string }) => ({
      data: [...stripeState.subscriptions.values()]
        .filter((s) => !customer || s.customer === customer)
        .filter((s) => !status || status === 'all' || s.status === status)
        .map(toStripeSubscription),
    })),
    cancel: vi.fn(async (id: string) => {
      const s = stripeState.subscriptions.get(id);
      if (s) s.status = 'canceled';
      return s ? toStripeSubscription(s) : null;
    }),
  },
};

/* ----------------------------- Resend mock ----------------------------- */

export const sentEmails: { to: string; subject: string; html: string }[] = [];

export class FakeResend {
  emails = {
    send: async (msg: { to: string; subject: string; html: string }) => {
      sentEmails.push(msg);
      return { data: { id: `email_${sentEmails.length}` }, error: null };
    },
  };
}

/* ----------------------------- Rate limit ----------------------------- */

/** Counts per keyPrefix + identifier (or IP header), honouring maxRequests like the real one. */
export const rateLimitCounts = new Map<string, number>();

export async function fakeCheckRateLimitAsync(
  request: Request,
  options?: { keyPrefix?: string; identifier?: string; maxRequests?: number }
) {
  const who = options?.identifier ?? request.headers.get('x-forwarded-for') ?? 'local';
  const key = `${options?.keyPrefix ?? 'api'}:${who}`;
  const count = (rateLimitCounts.get(key) ?? 0) + 1;
  rateLimitCounts.set(key, count);
  if (count > (options?.maxRequests ?? 100)) {
    return {
      allowed: false,
      response: new Response(JSON.stringify({ error: 'Too many requests' }), { status: 429 }),
    };
  }
  return { allowed: true };
}

/* ------------------------------- Helpers ------------------------------- */

export function resetAll() {
  db.reset();
  stripeState.reset();
  sentEmails.length = 0;
  createUserSpy.mockClear();
  generateLinkSpy.mockClear();
  rateLimitCounts.clear();
  for (const group of [
    fakeStripe.customers,
    fakeStripe.subscriptions,
    fakeStripe.checkout.sessions,
    fakeStripe.invoices,
    fakeStripe.refunds,
  ]) {
    for (const fn of Object.values(group)) (fn as any).mockClear?.();
  }
}

let eventCounter = 0;
export function makeEvent(type: string, object: any, id?: string) {
  return {
    id: id ?? `evt_test_${++eventCounter}`,
    object: 'event',
    type,
    api_version: '2025-10-29.clover',
    created: Math.floor(Date.now() / 1000),
    data: { object },
  };
}

export function webhookRequest(
  event: any,
  opts: { signature?: string | null; secret?: string } = {}
): NextRequest {
  const payload = JSON.stringify(event);
  const signature =
    opts.signature === undefined
      ? signingStripe.webhooks.generateTestHeaderString({
          payload,
          secret: opts.secret ?? process.env.STRIPE_WEBHOOK_SECRET!,
        })
      : opts.signature;
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (signature !== null) headers['stripe-signature'] = signature;
  return new NextRequest('http://localhost:3000/api/webhooks/stripe', {
    method: 'POST',
    body: payload,
    headers,
  });
}

/** A completed checkout session as Stripe sends it for the guest flow. */
export function guestCheckoutSession(opts: {
  email: string;
  customer: string;
  subscription: string;
  cycle?: string;
}) {
  return {
    id: `cs_test_${opts.subscription}`,
    object: 'checkout.session',
    mode: 'subscription',
    payment_status: 'paid',
    status: 'complete',
    customer: opts.customer,
    subscription: opts.subscription,
    customer_email: opts.email,
    customer_details: { email: opts.email },
    metadata: { checkout_flow: 'guest', billing_cycle: opts.cycle ?? 'monthly', has_trial: 'false' },
  };
}
