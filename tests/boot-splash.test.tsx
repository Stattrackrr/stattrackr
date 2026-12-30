// @vitest-environment jsdom
// The full-screen loading cover once stayed up forever for free users. Every way
// out of it is pinned here: whatever auth or navigation does, the cover must go.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const replace = vi.fn();
const router = { replace, push: vi.fn(), prefetch: vi.fn() };
let pathname = '/home';
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => pathname }));
vi.mock('next/image', () => ({
  default: ({ priority: _p, fill: _f, unoptimized: _u, ...props }: Record<string, unknown>) => <img {...(props as object)} />,
}));

const getSession = vi.fn();
let authListener: (event: string, session: unknown) => void = () => undefined;
vi.mock('@/lib/supabaseClient', () => ({
  signOutFully: vi.fn(),
  supabase: {
    auth: {
      getSession: () => getSession(),
      setSession: async () => ({ error: null }),
      onAuthStateChange: (cb: typeof authListener) => {
        authListener = cb;
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
    },
  },
}));

const resolveViewerProfile = vi.fn();
const peekViewerProfileCache = vi.fn();
const invalidateViewerProfileCache = vi.fn();
vi.mock('@/lib/profileSubscriptionGate', () => ({
  invalidateViewerProfileCache: () => invalidateViewerProfileCache(),
  peekViewerProfileCache: () => peekViewerProfileCache(),
  readViewerProfileCache: () => null,
  resolveViewerProfile: () => resolveViewerProfile(),
}));
vi.mock('@/lib/propsCombinedEarlyFetch', () => ({
  awaitCombinedPropsEarlyPayload: async () => null,
  kickCombinedPropsEarlyFetch: vi.fn(),
}));
vi.mock('@/components/HomeQuizLanding', () => ({
  default: () => <div>quiz landing</div>,
  HomeCouponStrip: () => null,
}));

const { default: SignedOutGate } = await import('@/components/SignedOutGate');
const { createProCheckoutSession, setEntryIntent } = await import('@/lib/entryIntent');
const { default: HomePage } = await import('@/app/home/page');
const { BootPropsHandoff, dismissBootSplashIfStranded, dismissBootSplashImmediate, markBootPropsEnter, signalBootPropsReady } =
  await import('@/components/BootPropsHandoff');

const session = { access_token: 'token', user: { id: 'user-1', email: 'user@example.com', user_metadata: {} } };
const signedIn = async () => ({ data: { session } });
const never = () => new Promise(() => undefined);
const cover = () => document.getElementById('st-boot-handoff-root');

let container: HTMLDivElement;
let root: Root;

async function show(node: ReactNode) {
  await act(async () => root.render(node));
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  localStorage.clear();
  replace.mockClear();
  invalidateViewerProfileCache.mockReset();
  pathname = '/home';
  getSession.mockReset().mockImplementation(async () => ({ data: { session: null } }));
  resolveViewerProfile.mockReset().mockImplementation(async () => ({ isPro: false }));
  peekViewerProfileCache.mockReset().mockReturnValue(null);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  dismissBootSplashImmediate();
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('loading screen look', () => {
  it('shows only the logo, name and progress bar', () => {
    markBootPropsEnter();
    const el = cover()!;
    expect(el.querySelector('img')!.getAttribute('src')).toBe('/images/stattrackr-logo-512.webp');
    expect(el.textContent!.replace(/\s+/g, '')).toMatch(/^StatTrackr\d+%$/);
    expect(el.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(el.querySelectorAll('svg')).toHaveLength(0);
    expect(el.innerHTML).not.toMatch(/snow|santa|christmas/i);
  });
});

describe('loading screen on /home always goes away', () => {
  it('signed-out visitor sees the landing page', async () => {
    await show(<HomePage />);
    await advance(50);
    expect(container.textContent).toContain('quiz landing');
    expect(cover()).toBeNull();
  });

  it('free user after login (the bug that shipped)', async () => {
    getSession.mockImplementation(signedIn);
    await show(<HomePage />);
    await advance(50);
    expect(cover()).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    expect(container.textContent!.length).toBeGreaterThan(200);
    // ...and it does not come back on later auth events.
    await act(async () => authListener('TOKEN_REFRESHED', session));
    await advance(10_000);
    expect(cover()).toBeNull();
  });

  it('login service never answers', async () => {
    getSession.mockImplementation(never);
    await show(<HomePage />);
    expect(cover()).not.toBeNull();
    await advance(2600);
    expect(cover()).toBeNull();
    expect(container.textContent).toContain('quiz landing');
  });

  it.each([
    ['never answers', never],
    ['fails', async () => { throw new Error('profile down'); }],
  ])('subscription check %s', async (_name, impl) => {
    getSession.mockImplementation(signedIn);
    resolveViewerProfile.mockImplementation(impl);
    await show(<HomePage />);
    await advance(4100);
    expect(cover()).toBeNull();
    expect(container.textContent!.length).toBeGreaterThan(200);
  });

  it('signing out mid-load', async () => {
    getSession.mockImplementation(never);
    await show(<HomePage />);
    expect(cover()).not.toBeNull();
    await act(async () => authListener('SIGNED_OUT', null));
    expect(cover()).toBeNull();
  });
});

describe('loading screen for Pro users on the way to /props', () => {
  async function loadProHome() {
    getSession.mockImplementation(signedIn);
    resolveViewerProfile.mockImplementation(async () => ({ isPro: true }));
    await show(<HomePage />);
    await advance(200);
    expect(replace).toHaveBeenCalledWith(expect.stringContaining('/props'));
    expect(cover()).not.toBeNull();
  }

  it('goes to billing instead when Google sign-in started from /subscription', async () => {
    sessionStorage.setItem('stattrackr_google_return_subscription', '1');
    getSession.mockImplementation(signedIn);
    resolveViewerProfile.mockImplementation(async () => ({ isPro: true }));
    await show(<HomePage />);
    await advance(3000);
    expect(replace).toHaveBeenCalledExactlyOnceWith('/subscription');
    dismissBootSplashIfStranded('/subscription'); // the layout does this on every page change
    expect(cover()).toBeNull();
  });

  it('asks signed-out visitors to /subscription to log in, not the home page', async () => {
    pathname = '/subscription';
    await show(<SignedOutGate><div>billing</div></SignedOutGate>);
    await act(async () => authListener('INITIAL_SESSION', null));
    expect(replace).toHaveBeenCalledExactlyOnceWith('/login?redirect=/subscription');
    pathname = '/home';
  });

  it('fades out once the board is ready', async () => {
    await loadProHome();
    await show(<BootPropsHandoff />);
    signalBootPropsReady();
    await advance(1000);
    expect(cover()).toBeNull();
  });

  it('goes away even if the board never says it is ready', async () => {
    await loadProHome();
    await show(<BootPropsHandoff />);
    await advance(5500);
    expect(cover()).toBeNull();
  });

  it('goes away even if the page change never happens', async () => {
    await loadProHome();
    await advance(8000);
    expect(cover()).toBeNull();
  });
});

describe('loading screen on other pages', () => {
  it.each(['/login', '/tools', '/journal', '/picks', '/welcome', '/auth/update-password'])('is dropped on %s', (path) => {
    markBootPropsEnter();
    dismissBootSplashIfStranded(path);
    expect(cover()).toBeNull();
  });
});

describe('no redirect loops or dead ends', () => {
  function stubLocation() {
    const location = { hash: '', search: '', pathname: '/home', href: '', assign: vi.fn(), reload: vi.fn(), replace: vi.fn() };
    // Same window, only its location is swapped (jsdom cannot navigate).
    vi.stubGlobal('window', new Proxy(window, {
      get: (target, key) => {
        if (key === 'location') return location;
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' && !value.prototype ? value.bind(target) : value;
      },
    }));
    return location;
  }

  it('cached Pro whose login is gone lands on /home and stays there', async () => {
    let cached: { isPro: boolean } | null = { isPro: true };
    peekViewerProfileCache.mockImplementation(() => cached);
    invalidateViewerProfileCache.mockImplementation(() => { cached = null; });

    let hops = 0;
    const app = () => <SignedOutGate key={hops}>{pathname === '/home' ? <HomePage /> : <div>board</div>}</SignedOutGate>;
    replace.mockImplementation((href: string) => { hops += 1; pathname = href.split('?')[0]; });

    for (let i = 0; i < 8; i += 1) {
      await show(app());
      await advance(200);
      if (pathname !== '/home') {
        await act(async () => authListener('INITIAL_SESSION', null));
        await advance(50);
      }
    }
    expect(hops).toBe(2); // /home -> /props -> /home, then it settles
    expect(pathname).toBe('/home');
    expect(container.textContent).toContain('quiz landing');
    expect(cover()).toBeNull();
  });

  it('loads /props as a full page when the in-app move stalls', async () => {
    const location = stubLocation();
    peekViewerProfileCache.mockReturnValue({ isPro: true });
    await show(<HomePage />);
    await advance(1000);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(location.assign).not.toHaveBeenCalled();
    await advance(6000);
    expect(location.assign).toHaveBeenCalledExactlyOnceWith('/props?sport=all');
  });

  it('does not reload /props when the in-app move worked', async () => {
    const location = stubLocation();
    peekViewerProfileCache.mockReturnValue({ isPro: true });
    await show(<HomePage />);
    await advance(1000);
    await show(<div>board</div>);
    await advance(20_000);
    expect(location.assign).not.toHaveBeenCalled();
  });

  it('starts fresh when Back restores a page frozen mid-redirect', async () => {
    const location = stubLocation();
    peekViewerProfileCache.mockReturnValue({ isPro: true });
    await show(<HomePage />);
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(location.reload).toHaveBeenCalledTimes(1);
  });

  const hangingFetch = () =>
    vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));

  it('a checkout request that never answers fails with a clear message', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const result = createProCheckoutSession('token', 'monthly').catch((error: Error) => error.message);
    await advance(15_000);
    expect(await result).toBe('Checkout is taking too long. Please try again.');
  });

  it('login with a plan picked still reaches the home page if checkout hangs', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    vi.stubGlobal('alert', vi.fn());
    setEntryIntent('pro', 'monthly');
    getSession.mockImplementation(signedIn);
    await show(<HomePage />);
    await advance(15_100);
    expect(cover()).toBeNull();
    expect(container.textContent!.length).toBeGreaterThan(200);
  });
});
