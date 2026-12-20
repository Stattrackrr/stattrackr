import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, generateLinkSpy, resetAll, sentEmails } from './helpers/fakes';

vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { createClient: () => fakeSupabase };
});
vi.mock('@/lib/supabaseAdmin', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { supabaseAdmin: fakeSupabase };
});
vi.mock('@/lib/rateLimit', async () => {
  const { fakeCheckRateLimitAsync } = await import('./helpers/fakes');
  return { checkRateLimitAsync: fakeCheckRateLimitAsync };
});
vi.mock('resend', async () => {
  const { FakeResend } = await import('./helpers/fakes');
  return { Resend: FakeResend };
});
const sendVerificationCodeEmail = vi.fn(async () => ({ ok: true }));
vi.mock('@/lib/sendVerificationEmail', () => ({ sendVerificationCodeEmail }));

beforeEach(() => {
  resetAll();
  sendVerificationCodeEmail.mockClear();
});

describe('/welcome', () => {
  it('shows the message and does not grant Pro or call anything', async () => {
    const userId = db.addUser('visitor@example.com');
    const before = JSON.stringify(db.rows('profiles'));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const { default: WelcomePage } = await import('@/app/welcome/page');
    const html = renderToString(<WelcomePage />);

    expect(html).toContain('You&#x27;re Pro!');
    expect(html).toContain('pick your username and');
    // Signing in is only offered to people who already had an account.
    expect(html).toContain('Already had a StatTrackr account?');
    expect(html).not.toContain('I already have a password');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(db.rows('profiles'))).toBe(before);
    expect(db.profile(userId)!.subscription_tier).toBe('free');
  });

  it('has no code path that can write billing state', () => {
    const src = readFileSync(path.resolve(__dirname, '../app/welcome/page.tsx'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/supabase|subscription_tier|getStripe|from ['"]stripe['"]/i);
    // The only server call it makes is "resend my login email".
    const apiCalls = code.match(/\/api\/[\w/-]+/g) ?? [];
    expect(new Set(apiCalls)).toEqual(new Set(['/api/auth/resend-login-link']));
  });

  it('shows the "Resend my login email" button', async () => {
    const { default: WelcomePage } = await import('@/app/welcome/page');
    expect(renderToString(<WelcomePage />)).toContain('Resend my login email');
  });

  it('there is no /welcome API route that could grant Pro', () => {
    const files = ['route.ts', 'route.tsx'].map((f) =>
      path.resolve(__dirname, '../app/welcome', f)
    );
    for (const file of files) {
      expect(() => readFileSync(file)).toThrow();
    }
  });
});

describe('free account signup still works', () => {
  it('creates an unconfirmed user with a password and sends the verification code', async () => {
    const { POST } = await import('@/app/api/auth/signup-with-otp/route');
    const res = await POST(
      new Request('http://localhost:3000/api/auth/signup-with-otp', {
        method: 'POST',
        body: JSON.stringify({
          email: 'Free@Example.com',
          password: 'secret123',
          username: 'freebie',
          firstName: 'Free',
          lastName: 'User',
          acceptedTerms: true,
        }),
      })
    );
    expect(res.status).toBe(200);
    expect(db.authUsers).toHaveLength(1);
    expect(db.authUsers[0]).toMatchObject({
      email: 'free@example.com',
      password: 'secret123',
      email_confirm: false,
    });
    expect(db.profile(db.authUsers[0].id)!.subscription_tier).toBe('free');
    expect(sendVerificationCodeEmail).toHaveBeenCalledWith('free@example.com', expect.any(String));
  });

  it('refuses a second signup for an email that already has an account', async () => {
    db.addUser('taken@example.com');
    const { POST } = await import('@/app/api/auth/signup-with-otp/route');
    const res = await POST(
      new Request('http://localhost:3000/api/auth/signup-with-otp', {
        method: 'POST',
        body: JSON.stringify({ email: 'taken@example.com', password: 'secret123', acceptedTerms: true }),
      })
    );
    expect(res.status).toBe(400);
    expect(db.authUsers).toHaveLength(1);
  });

  it('the sign-in email check still reports existing accounts', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ users: [{ email: 'Someone@Example.com' }] }), { status: 200 })
    );
    const { POST } = await import('@/app/api/auth/email-status/route');
    const res = await POST(
      new Request('http://localhost:3000/api/auth/email-status', {
        method: 'POST',
        body: JSON.stringify({ email: 'someone@example.com' }),
      })
    );
    expect(await res.json()).toEqual({ exists: true });
  });
});

describe('browser checkout helpers', () => {
  function fakeBrowser() {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    vi.stubGlobal('window', { location: { href: '', replace: vi.fn() } });
    vi.stubGlobal('sessionStorage', storage);
    vi.stubGlobal('localStorage', storage);
    return store;
  }

  it('guest checkout posts the email in the body, not the URL, with no auth header', async () => {
    fakeBrowser();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ url: 'https://checkout.stripe.com/x' })));
    const { createProCheckoutSession } = await import('@/lib/entryIntent');
    const result = await createProCheckoutSession(null, 'annual', null, 'fan@example.com');

    expect(result).toEqual({ url: 'https://checkout.stripe.com/x' });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/checkout');
    expect(url).not.toContain('fan@example.com');
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(JSON.parse(init.body as string)).toEqual({ billingCycle: 'annual', email: 'fan@example.com' });
    vi.unstubAllGlobals();
  });

  it('logged-in checkout sends the token and never the guest email', async () => {
    fakeBrowser();
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ url: 'https://checkout.stripe.com/y' })));
    const { createProCheckoutSession } = await import('@/lib/entryIntent');
    await createProCheckoutSession('token-abc', 'monthly', null, 'ignored@example.com');
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token-abc');
    expect(JSON.parse(init.body as string).email).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('the signup email is handed over through sessionStorage', async () => {
    const store = fakeBrowser();
    const { setSignupEmail, readSignupEmail } = await import('@/lib/entryIntent');
    setSignupEmail(' fan@example.com ');
    expect(readSignupEmail()).toBe('fan@example.com');
    expect([...store.keys()]).toContain('stattrackr_signup_email');
    vi.unstubAllGlobals();
  });
});

describe('no email in page addresses', () => {
  it('home and login code no longer build ?email= / &email= URLs', () => {
    for (const file of ['app/home/page.tsx', 'components/HomeQuizLanding.tsx', 'app/login/page.tsx']) {
      const src = readFileSync(path.resolve(__dirname, '..', file), 'utf8');
      expect(src, file).not.toMatch(/[?&]email=/);
      expect(src, file).not.toMatch(/searchParams\.get\(['"]email['"]\)/);
    }
  });
});

describe('resend login email', () => {
  async function resend(email: string, ip = '203.0.113.5') {
    const { NextRequest } = await import('next/server');
    const { POST } = await import('@/app/api/auth/resend-login-link/route');
    return POST(
      new NextRequest('http://localhost:3000/api/auth/resend-login-link', {
        method: 'POST',
        body: JSON.stringify({ email }),
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
      })
    );
  }

  it('sends a fresh login link to a Pro account', async () => {
    db.addUser('pro@example.com', { subscription_tier: 'pro', subscription_status: 'active' });
    const res = await resend('PRO@example.com');
    expect(res.status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0].to).toBe('pro@example.com');
    expect(generateLinkSpy.mock.calls[0][0]).toMatchObject({ type: 'magiclink', email: 'pro@example.com' });
  });

  it('sends a Pro account that never finished setup back to the setup step', async () => {
    db.addUser('new@example.com', { subscription_tier: 'pro', subscription_status: 'active', username: null });
    db.addUser('done@example.com', { subscription_tier: 'pro', subscription_status: 'active', username: 'sharp_punter' });
    await resend('new@example.com');
    await resend('done@example.com');
    const redirects = generateLinkSpy.mock.calls.map((c) => c[0].options?.redirectTo ?? '');
    expect(redirects[0]).toContain(encodeURIComponent('/auth/update-password?setup=1'));
    expect(redirects[1]).toContain(encodeURIComponent('/props?sport=all'));
    expect(sentEmails[0].subject).toContain('Finish setting up');
    expect(sentEmails[1].subject).toContain('Log in');
  });

  it('gives exactly the same answer for unknown, free and Pro emails', async () => {
    const { RESEND_LOGIN_LINK_REPLY } = await import('@/lib/billing/messages');
    db.addUser('pro@example.com', { subscription_tier: 'pro', subscription_status: 'active' });
    db.addUser('free@example.com');
    const bodies: { status: number; body: unknown }[] = [];
    for (const email of ['pro@example.com', 'free@example.com', 'nobody@example.com']) {
      const res = await resend(email);
      bodies.push({ status: res.status, body: await res.json() });
    }
    expect(bodies.every((b) => JSON.stringify(b) === JSON.stringify(bodies[0]))).toBe(true);
    expect(bodies[0]).toEqual({ status: 200, body: { ok: true, message: RESEND_LOGIN_LINK_REPLY } });
    // Only the Pro account actually got an email.
    expect(sentEmails.map((e) => e.to)).toEqual(['pro@example.com']);
  });

  it('never creates an account', async () => {
    await resend('stranger@example.com');
    expect(db.authUsers).toHaveLength(0);
    expect(generateLinkSpy).not.toHaveBeenCalled();
  });

  it('is rate-limited per email (3 an hour), even across IPs', async () => {
    db.addUser('pro@example.com', { subscription_tier: 'pro', subscription_status: 'active' });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await resend('pro@example.com', `198.51.100.${i}`)).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
    expect(sentEmails).toHaveLength(3);
  });

  it('is rate-limited per IP (10 an hour) across different emails', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await resend(`person${i}@example.com`)).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(10)).toEqual([429, 429]);
  });
});
