import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { db, fakeStripe, guestCheckoutSession, makeEvent, resetAll, sentEmails, stripeState, webhookRequest } from './helpers/fakes';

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
vi.mock('@/lib/rateLimit', async () => {
  const { fakeCheckRateLimitAsync } = await import('./helpers/fakes');
  return { checkRateLimitAsync: fakeCheckRateLimitAsync };
});
vi.mock('resend', async () => {
  const { FakeResend } = await import('./helpers/fakes');
  return { Resend: FakeResend };
});
vi.mock('@/lib/referral/reconcile', () => ({
  activateReferralForSubscription: vi.fn(),
  endReferral: vi.fn(),
  markSubscriptionEnded: vi.fn(),
  maybeExpirePastDueReferral: vi.fn(),
  reconcileUserReferralDiscount: vi.fn(),
  recordPendingReferral: vi.fn(),
}));
vi.mock('@/lib/sendVerificationEmail', () => ({ sendVerificationCodeEmail: vi.fn(async () => ({ ok: true })) }));

const VISITOR = '11111111-2222-4333-8444-555555555555';

beforeEach(() => resetAll());

function surveyRow(extra: Record<string, unknown> = {}) {
  const row = {
    id: 'survey-1',
    visitor_id: VISITOR,
    email: null,
    sports: ['nba'],
    stats: ['form', 'ai'],
    goal: 'find',
    last_step: 'offer',
    plan_choice: null,
    exited_at: null,
    ...extra,
  };
  db.rows('home_survey_responses').push(row);
  return row;
}

/* ------------------------------ board link ------------------------------ */

describe('board link', () => {
  it('round-trips answers and visitor id, and never carries an email', async () => {
    const { boardPath, parseBoardParams } = await import('@/lib/boardLink');
    const path = boardPath({ sports: ['afl', 'nba'], stats: ['form', 'ai'], goal: 'sites' }, VISITOR);
    expect(path).toBe(`/home?board=1&sports=afl,nba&stats=form,ai&goal=sites&v=${VISITOR}`);
    const parsed = parseBoardParams(new URL(`http://x${path}`).searchParams);
    expect(parsed).toEqual({
      answers: { sports: ['afl', 'nba'], stats: ['form', 'ai'], goal: 'sites' },
      visitorId: VISITOR,
    });
    expect(path).not.toContain('@');
  });

  it('drops unknown values and bad visitor ids', async () => {
    const { parseBoardParams } = await import('@/lib/boardLink');
    const parsed = parseBoardParams(
      new URLSearchParams('board=1&sports=nba,<script>,cricket&stats=ai,x&goal=hack&v=not-a-uuid')
    );
    expect(parsed).toEqual({ answers: { sports: ['nba'], stats: ['ai'] }, visitorId: null });
    expect(parseBoardParams(new URLSearchParams('sports=nba'))).toBeNull();
  });
});

/* ----------------------------- board preview ----------------------------- */

describe('board preview', () => {
  it('uses the picked sports, taking turns between them', async () => {
    const { boardRows } = await import('@/components/BoardPreview');
    const rows = boardRows(['afl', 'soccer'], 4);
    expect(rows.map((r) => r.sport)).toEqual(['AFL', 'Soccer', 'AFL', 'Soccer']);
  });

  it('shows a column per picked stat, or all four when none/all picked', async () => {
    const { boardColumns } = await import('@/components/BoardPreview');
    expect(boardColumns(['ai', 'form']).map((c) => c.id)).toEqual(['form', 'advanced']);
    expect(boardColumns(['ai', 'advanced']).map((c) => c.id)).toEqual(['advanced']);
    expect(boardColumns([]).map((c) => c.id)).toEqual(['form', 'opponent', 'advanced']);
  });

  it('renders 2 readable rows, blurred locked rows and "Unlock with Pro"', async () => {
    const { default: BoardPreview } = await import('@/components/BoardPreview');
    const html = renderToString(<BoardPreview sports={['nba']} stats={['form']} onUnlock={() => undefined} />);
    expect(html).toContain('Unlock with Pro');
    expect(html).toContain('Jalen Brunson');
    expect(html).toContain('L10');
    expect(html).not.toContain('Model');
    expect(html).not.toContain('Usage'); // AI / advanced not picked
    expect((html.match(/blur-\[5px\]/g) ?? []).length).toBe(3);
    expect((html.match(/aria-hidden="true"/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });
});

/* ------------------------------ survey rows ------------------------------ */

describe('survey rows without an email', () => {
  it('saves q6 and the plan page with no email', async () => {
    const { parseSurveyProgress, saveSurveyProgress } = await import('@/lib/homeSurvey');
    for (const step of ['q6', 'offer']) {
      const input = parseSurveyProgress({ visitorId: VISITOR, step, sports: ['nba'], stats: ['ai'], exited: false });
      expect(input, step).not.toBeNull();
      const saved = await saveSurveyProgress(input!);
      expect('id' in saved).toBe(true);
    }
    const rows = db.rows('home_survey_responses');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ visitor_id: VISITOR, email: null, last_step: 'offer' });
  });

  it('cannot fake the board_emailed step through the public survey save', async () => {
    const { parseSurveyProgress } = await import('@/lib/homeSurvey');
    expect(parseSurveyProgress({ visitorId: VISITOR, step: 'board_emailed', sports: [], stats: [] })).toBeNull();
  });

  it('dashboard status shows emailed boards', async () => {
    const { surveyStatus } = await import('@/lib/homeSurvey');
    expect(surveyStatus({ email: 'a@b.co', plan_choice: null, last_step: 'board_emailed', exited_at: null })).toBe(
      'Emailed their board'
    );
    expect(surveyStatus({ email: 'a@b.co', plan_choice: null, last_step: 'board_emailed', exited_at: 'x' })).toBe(
      'Emailed their board, then left'
    );
    expect(surveyStatus({ email: 'a@b.co', plan_choice: 'pro', last_step: 'pro', exited_at: null })).toBe('Chose Pro');
  });
});

/* --------------------------- email me my board --------------------------- */

describe('"Email me my board"', () => {
  async function emailBoard(body: Record<string, unknown>, ip = '203.0.113.9') {
    const { POST } = await import('@/app/api/home-survey/email-board/route');
    return POST(
      new NextRequest('http://localhost:3000/api/home-survey/email-board', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      })
    );
  }

  it('saves the email on the survey row and emails a link back to the board', async () => {
    surveyRow();
    const res = await emailBoard({ visitorId: VISITOR, email: ' Lead@Example.com ' });
    expect(res.status).toBe(200);

    const row = db.rows('home_survey_responses')[0];
    expect(row).toMatchObject({ email: 'lead@example.com', last_step: 'board_emailed' });

    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe('lead@example.com');
    expect(sentEmails[0].subject).toBe('Your StatTrackr board');
    expect(sentEmails[0].html).toContain(
      `http://localhost:3000/home?board=1&sports=nba&stats=form,ai&goal=find&v=${VISITOR}`
    );
    expect(sentEmails[0].html).not.toContain('lead%40example.com');
  });

  it('does not overwrite an email already on the row, or move a finished row back', async () => {
    surveyRow({ email: 'first@example.com', last_step: 'pro', plan_choice: 'pro' });
    await emailBoard({ visitorId: VISITOR, email: 'second@example.com' });
    expect(db.rows('home_survey_responses')[0]).toMatchObject({ email: 'first@example.com', last_step: 'pro' });
    expect(sentEmails[0].to).toBe('second@example.com');
  });

  it('creates the survey row if the survey save has not landed yet', async () => {
    await emailBoard({ visitorId: VISITOR, email: 'early@example.com', sports: ['afl'], stats: ['form'] });
    expect(db.rows('home_survey_responses')).toHaveLength(1);
    expect(db.rows('home_survey_responses')[0]).toMatchObject({
      visitor_id: VISITOR,
      email: 'early@example.com',
      sports: ['afl'],
      last_step: 'board_emailed',
    });
  });

  it('rejects a bad email or visitor id', async () => {
    expect((await emailBoard({ visitorId: VISITOR, email: 'nope' })).status).toBe(400);
    expect((await emailBoard({ visitorId: 'x', email: 'ok@example.com' })).status).toBe(400);
    expect(sentEmails).toHaveLength(0);
  });

  it('is rate-limited per email', async () => {
    surveyRow();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await emailBoard({ visitorId: VISITOR, email: 'r@example.com' }, `198.51.100.${i}`)).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(sentEmails).toHaveLength(3);
  });
});

/* ------------------- email attached at checkout / signup ------------------- */

describe('survey email attached later', () => {
  it('guest checkout passes the survey visitor id, with no customer_email', async () => {
    const { POST } = await import('@/app/api/checkout/route');
    const res = await POST(
      new NextRequest('http://localhost:3000/api/checkout', {
        method: 'POST',
        body: JSON.stringify({ billingCycle: 'monthly', surveyVisitorId: VISITOR }),
        headers: { 'content-type': 'application/json' },
      })
    );
    expect(res.status).toBe(200);
    const params = fakeStripe.checkout.sessions.create.mock.calls[0][0];
    expect(params.customer_email).toBeUndefined();
    expect(params.metadata.survey_visitor_id).toBe(VISITOR);
  });

  it('ignores a malformed survey visitor id', async () => {
    const { POST } = await import('@/app/api/checkout/route');
    await POST(
      new NextRequest('http://localhost:3000/api/checkout', {
        method: 'POST',
        body: JSON.stringify({ billingCycle: 'monthly', surveyVisitorId: "x' or 1=1" }),
        headers: { 'content-type': 'application/json' },
      })
    );
    expect(fakeStripe.checkout.sessions.create.mock.calls[0][0].metadata.survey_visitor_id).toBeUndefined();
  });

  it('the paid email (collected by Stripe) lands on the survey row', async () => {
    surveyRow();
    stripeState.addCustomer('cus_s', 'payer@example.com');
    stripeState.addSubscription({ id: 'sub_s', customer: 'cus_s', status: 'active', priceId: 'price_test_monthly' });
    const session = {
      ...guestCheckoutSession({ email: 'payer@example.com', customer: 'cus_s', subscription: 'sub_s' }),
      customer_email: null,
    };
    session.metadata = { ...session.metadata, survey_visitor_id: VISITOR } as any;
    const { POST } = await import('@/app/api/webhooks/stripe/route');
    expect((await POST(webhookRequest(makeEvent('checkout.session.completed', session)))).status).toBe(200);

    expect(db.rows('home_survey_responses')[0].email).toBe('payer@example.com');
    const user = db.authUsers.find((u) => u.email === 'payer@example.com')!;
    expect(db.profile(user.id)!.subscription_tier).toBe('pro');
  });

  it('a payment does not replace an email already given on the board box', async () => {
    surveyRow({ email: 'board@example.com' });
    stripeState.addCustomer('cus_t', 'other@example.com');
    stripeState.addSubscription({ id: 'sub_t', customer: 'cus_t', status: 'active', priceId: 'price_test_monthly' });
    const session = guestCheckoutSession({ email: 'other@example.com', customer: 'cus_t', subscription: 'sub_t' });
    session.metadata = { ...session.metadata, survey_visitor_id: VISITOR } as any;
    const { POST } = await import('@/app/api/webhooks/stripe/route');
    await POST(webhookRequest(makeEvent('checkout.session.completed', session)));
    expect(db.rows('home_survey_responses')[0].email).toBe('board@example.com');
  });

  it('free signup attaches the email to the survey row', async () => {
    surveyRow();
    const { POST } = await import('@/app/api/auth/signup-with-otp/route');
    const res = await POST(
      new Request('http://localhost:3000/api/auth/signup-with-otp', {
        method: 'POST',
        body: JSON.stringify({
          email: 'Free@Example.com',
          password: 'secret123',
          acceptedTerms: true,
          surveyVisitorId: VISITOR,
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(db.rows('home_survey_responses')[0].email).toBe('free@example.com');
  });
});
