// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const replace = vi.fn();
const router = { replace };
let pathname = '/props';
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => pathname }));
vi.mock('@/components/StatTrackrLogo', () => ({ StatTrackrLogoWithText: () => null }));
vi.mock('@/lib/profileSubscriptionGate', () => ({ invalidateViewerProfileCache: vi.fn() }));

const NEW = '2026-12-31T00:00:00Z';
let session: { user: { id: string; created_at: string; user_metadata: Record<string, unknown> } } | null;
let freshUser: { id: string; created_at: string; user_metadata: Record<string, unknown> } | null = null;
let authListener: (event: string, current: unknown) => void = () => undefined;
const refreshSession = vi.fn(() => ({ error: null }));
let profileResult: { data: { id: string }[] | null; error: Error | null };
const profileUpdate = vi.fn();
const updateUser = vi.fn(async (_attrs: unknown): Promise<{ error: Error | null }> => ({ error: null }));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session } }),
      getUser: async () => ({ data: { user: freshUser ?? session?.user ?? null } }),
      refreshSession: async () => refreshSession(),
      onAuthStateChange: (listener: (event: string, current: unknown) => void) => {
        authListener = listener;
        listener('INITIAL_SESSION', session);
        return { data: { subscription: { unsubscribe: () => undefined } } };
      },
      updateUser: (attrs: unknown) => updateUser(attrs),
    },
    from: () => ({
      update: (values: unknown) => ({
        eq: () => ({
          select: async () => {
            profileUpdate(values);
            return profileResult;
          },
        }),
      }),
    }),
  },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { default: ProfileStepPage } = await import('@/app/auth/profile/page');
const { ProfileStepGate } = await import('@/components/ProfileStepGate');
const { readProfileStepNext } = await import('@/lib/profileStep');

let container: HTMLDivElement;
let root: Root;

async function render(node: React.ReactNode, url: string) {
  window.history.replaceState(null, '', url);
  pathname = window.location.pathname;
  await act(async () => root.render(node));
}

async function type(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const submit = () => act(async () => container.querySelector('form')!.requestSubmit());

beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  session = { user: { id: 'user-1', created_at: NEW, user_metadata: {} } };
  profileResult = { data: [{ id: 'user-1' }], error: null };
  freshUser = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('"One last thing" page', () => {
  it('saves the username and names, then opens the board', async () => {
    await render(<ProfileStepPage />, '/auth/profile?next=%2Fprops%3Fsport%3Dall');
    expect(container.textContent).toContain('One last thing');
    await type('#profile-username', 'hoops_fan');
    await type('#profile-first-name', 'Sam');
    await type('#profile-last-name', 'Lee');
    await submit();
    const names = { username: 'hoops_fan', first_name: 'Sam', last_name: 'Lee', full_name: 'Sam Lee' };
    expect(profileUpdate).toHaveBeenCalledWith(expect.objectContaining(names));
    expect(updateUser).toHaveBeenCalledWith({ data: names });
    expect(replace).toHaveBeenCalledWith('/props?sport=all');
  });

  it('fills in the names Google gives us', async () => {
    session!.user.user_metadata = { full_name: 'Sam van Lee' };
    await render(<ProfileStepPage />, '/auth/profile');
    expect(container.querySelector<HTMLInputElement>('#profile-first-name')!.value).toBe('Sam');
    expect(container.querySelector<HTMLInputElement>('#profile-last-name')!.value).toBe('van Lee');
  });

  it('will not take an email address as a username', async () => {
    session!.user.user_metadata = { full_name: 'Sam Lee' };
    await render(<ProfileStepPage />, '/auth/profile');
    await type('#profile-username', 'sam@x.com');
    await submit();
    expect(profileUpdate).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('never locks anyone out when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    session!.user.user_metadata = { full_name: 'Sam Lee' };
    profileResult = { data: null, error: new Error('blocked') };
    await render(<ProfileStepPage />, '/auth/profile');
    await type('#profile-username', 'hoops_fan');
    await submit();
    expect(updateUser).not.toHaveBeenCalled();
    const skip = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Continue for now')!;
    await act(async () => skip.click());
    expect(replace).toHaveBeenCalledWith('/props?sport=all');
    replace.mockClear();
    await render(<ProfileStepGate />, '/props');
    expect(replace).not.toHaveBeenCalled();
  });

  it('passes straight through for someone who already has a username', async () => {
    session!.user.user_metadata = { username: 'already' };
    await render(<ProfileStepPage />, '/auth/profile?next=%2Fnba');
    expect(replace).toHaveBeenCalledWith('/nba');
  });

  it('does not ask again on a second device that still has the old sign-in', async () => {
    freshUser = { ...session!.user, user_metadata: { username: 'done_on_phone' } };
    await render(<ProfileStepPage />, '/auth/profile?next=%2Fnba');
    expect(refreshSession).toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith('/nba');
    replace.mockClear();
    await render(<ProfileStepGate />, '/nba');
    expect(replace).not.toHaveBeenCalled();
  });

  it('only ever continues to a page on this site', () => {
    for (const next of ['https://evil.com', '//evil.com', '/\\evil.com', '/auth/profile']) {
      expect(readProfileStepNext(`?next=${encodeURIComponent(next)}`)).toBe('/props?sport=all');
    }
  });
});

describe('coming back before finishing', () => {
  it('brings a new account back to the step, and remembers the page', async () => {
    await render(<ProfileStepGate />, '/nba?player=1');
    expect(replace).toHaveBeenCalledWith('/auth/profile?next=%2Fnba%3Fplayer%3D1');
  });

  it('catches a Google sign-in that finishes on the home page', async () => {
    const signedIn = session;
    session = null;
    await render(<ProfileStepGate />, '/home');
    expect(replace).not.toHaveBeenCalled();
    act(() => authListener('SIGNED_IN', signedIn));
    expect(replace).toHaveBeenCalledWith('/auth/profile?next=%2Fhome');
  });

  it('never bothers accounts made before the change', async () => {
    session!.user.created_at = '2026-11-01T00:00:00Z';
    await render(<ProfileStepGate />, '/props');
    expect(replace).not.toHaveBeenCalled();
  });

  it('stays out of the way of signing in, paying and the legal pages', async () => {
    for (const path of ['/login', '/checkout', '/welcome', '/auth/update-password', '/terms']) {
      await render(<ProfileStepGate key={path} />, path);
    }
    sessionStorage.setItem('stattrackr_entry_intent', 'pro');
    await render(<ProfileStepGate key="intent" />, '/home');
    expect(replace).not.toHaveBeenCalled();
  });

  it('does nothing when signed out', async () => {
    session = null;
    await render(<ProfileStepGate />, '/props');
    expect(replace).not.toHaveBeenCalled();
  });
});
