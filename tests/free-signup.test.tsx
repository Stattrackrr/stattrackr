// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.fn();
const replace = vi.fn();
const router = { push, replace };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/image', () => ({
  default: ({ priority: _p, fill: _f, unoptimized: _u, ...props }: Record<string, unknown>) => <img {...(props as object)} />,
}));
vi.mock('@/lib/metaPixel', () => ({ trackMetaEvent: vi.fn() }));
vi.mock('@/lib/auth/emailAccount', () => ({
  authErrorMessage: (error: Error) => error.message,
  emailAccountExists: vi.fn(async () => false),
  signInWithEmailPassword: vi.fn(),
}));
vi.mock('@/lib/profileSubscriptionGate', () => ({ invalidateViewerProfileCache: vi.fn() }));

const profileUpdate = vi.fn();
let saved: { data: { id: string }[] | null; error: Error | null };
const updateUser = vi.fn(async () => ({}));
const signInWithOAuth = vi.fn(async () => ({ error: null }));
vi.mock('@/lib/supabaseClient', () => ({
  supabaseSessionOnly: {},
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      updateUser: (...args: unknown[]) => (updateUser as any)(...args),
      signInWithOAuth: (...args: unknown[]) => (signInWithOAuth as any)(...args),
    },
    from: () => ({
      update: (values: unknown) => ({
        eq: (_column: string, id: string) => ({
          select: async () => {
            profileUpdate(values, id);
            return saved;
          },
        }),
      }),
    }),
  },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: LoginPage } = await import('@/app/login/page');
const { ChatUsernamePrompt } = await import('@/components/chat/ChatUsernamePrompt');

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;

async function render(node: React.ReactNode) {
  await act(async () => root.render(node));
}

async function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.clearAllMocks();
  saved = { data: [{ id: 'user-1' }], error: null };
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true })));
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('free sign-up form', () => {
  it('asks only for an email and password, with Google first', async () => {
    window.history.replaceState(null, '', '/login?signup=1');
    await render(<LoginPage />);
    expect([...container.querySelectorAll('input')].map((input) => input.id)).toEqual(['email', 'password', 'acceptTerms']);
    const text = container.textContent ?? '';
    expect(text).toContain('Create your free account');
    expect(text.indexOf('Continue with Google')).toBeLessThan(text.indexOf('Email Address'));
  });

  it('creates the account without a name or username', async () => {
    window.history.replaceState(null, '', '/login?signup=1');
    await render(<LoginPage />);
    await type('#email', 'new@example.com');
    await type('#password', 'secret-pass');
    await act(async () => container.querySelector<HTMLInputElement>('#acceptTerms')!.click());
    await act(async () => container.querySelector('form')!.requestSubmit());

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/auth/signup-with-otp');
    const body = JSON.parse(init!.body as string);
    expect(body).toMatchObject({ email: 'new@example.com', password: 'secret-pass', acceptedTerms: true });
    for (const field of ['username', 'firstName', 'lastName', 'phone']) expect(body).not.toHaveProperty(field);
  });

  it('does not call the account free when they are on their way to buying Pro', async () => {
    sessionStorage.setItem('stattrackr_entry_intent', 'pro');
    localStorage.setItem('stattrackr_entry_intent', 'pro');
    window.history.replaceState(null, '', '/login?signup=1');
    await render(<LoginPage />);
    expect(container.textContent).toContain('Create your account');
    expect(container.textContent).not.toContain('free account');
  });

  it('leaves sign in as it was, with Google under the form', async () => {
    window.history.replaceState(null, '', '/login');
    await render(<LoginPage />);
    const text = container.textContent ?? '';
    expect(text).toContain('Welcome Back');
    expect(text.indexOf('Email Address')).toBeLessThan(text.indexOf('Continue with Google'));
  });
});

describe('chat username', () => {
  it('saves a username before the first message', async () => {
    const onSaved = vi.fn();
    await render(<ChatUsernamePrompt userId="user-1" onSaved={onSaved} />);
    await type('#chat-username', ' hoops_fan ');
    await act(async () => container.querySelector('form')!.requestSubmit());
    expect(profileUpdate).toHaveBeenCalledWith({ username: 'hoops_fan' }, 'user-1');
    expect(onSaved).toHaveBeenCalledWith('hoops_fan');
  });

  it('refuses an email address as a username', async () => {
    const onSaved = vi.fn();
    await render(<ChatUsernamePrompt userId="user-1" onSaved={onSaved} />);
    await type('#chat-username', 'me@example.com');
    await act(async () => container.querySelector('form')!.requestSubmit());
    expect(profileUpdate).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('keeps chat locked when the save fails', async () => {
    saved = { data: null, error: new Error('no') };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onSaved = vi.fn();
    await render(<ChatUsernamePrompt userId="user-1" onSaved={onSaved} />);
    await type('#chat-username', 'hoops_fan');
    await act(async () => container.querySelector('form')!.requestSubmit());
    expect(onSaved).not.toHaveBeenCalled();
    expect(container.textContent).toContain("couldn't save");
  });
});
