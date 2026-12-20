import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, resetAll } from './helpers/fakes';

vi.mock('@supabase/supabase-js', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { createClient: () => fakeSupabase };
});
vi.mock('@/lib/supabaseAdmin', async () => {
  const { fakeSupabase } = await import('./helpers/fakes');
  return { supabaseAdmin: fakeSupabase };
});
vi.mock('@/lib/rateLimit', () => ({
  checkRateLimitAsync: vi.fn(async () => ({ allowed: true })),
}));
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
    expect(html).toContain('Check your email to log in');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.stringify(db.rows('profiles'))).toBe(before);
    expect(db.profile(userId)!.subscription_tier).toBe('free');
  });

  it('has no code path that can write billing state', () => {
    const src = readFileSync(path.resolve(__dirname, '../app/welcome/page.tsx'), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(
      /fetch\(|supabase|\/api\/|subscription_tier|getStripe|from ['"]stripe['"]/i
    );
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
