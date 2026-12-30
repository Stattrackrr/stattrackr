// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type User = { id: string; created_at: string; app_metadata: { provider?: string } };
let session: { user: User } | null = null;
let authListener: (event: string, current: unknown) => void = () => undefined;
const unsubscribe = vi.fn();
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    auth: {
      onAuthStateChange: (listener: (event: string, current: unknown) => void) => {
        authListener = listener;
        listener('INITIAL_SESSION', session);
        return { data: { subscription: { unsubscribe } } };
      },
    },
  },
}));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const { GoogleSignupTracker } = await import('@/components/GoogleSignupTracker');

const NOW = Date.parse('2027-01-02T10:00:00Z');
const user = (over: Partial<User> = {}): User => ({
  id: 'user-1',
  created_at: new Date(NOW - 5_000).toISOString(),
  app_metadata: { provider: 'google' },
  ...over,
});
const madeAgo = (ms: number) => new Date(NOW - ms).toISOString();

let root: Root;
let fbq: ReturnType<typeof vi.fn>;
const loadPixel = () => {
  (fbq as any).callMethod = () => undefined;
};
const mount = async () => {
  root = createRoot(document.createElement('div'));
  await act(async () => root.render(<GoogleSignupTracker />));
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  session = null;
  fbq = vi.fn();
  (window as any).fbq = fbq;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  delete (window as any).fbq;
});

describe('Google sign-ups reported to Meta', () => {
  it('reports a new account coming back from Google', async () => {
    loadPixel();
    await mount();
    expect(fbq).not.toHaveBeenCalled();
    authListener('SIGNED_IN', { user: user() });
    expect(fbq.mock.calls).toEqual([['track', 'CompleteRegistration', { registration_method: 'google' }]]);
  });

  it('counts it once across focus changes, page loads and tabs', async () => {
    loadPixel();
    session = { user: user() };
    await mount();
    authListener('SIGNED_IN', session);
    await act(async () => root.unmount());
    await mount();
    expect(fbq).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a returning Google user', user({ created_at: madeAgo(3 * 60 * 60 * 1000) })],
    ['an email account, which is already counted', user({ app_metadata: { provider: 'email' } })],
    ['an account with no usable date', user({ created_at: '' })],
  ])('does not count %s', async (_label, current) => {
    loadPixel();
    session = { user: current };
    await mount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fbq).not.toHaveBeenCalled();
  });

  it('still counts when the visitor clock is a few minutes behind', async () => {
    loadPixel();
    session = { user: user({ created_at: madeAgo(-3 * 60 * 1000) }) };
    await mount();
    expect(fbq).toHaveBeenCalledTimes(1);
  });

  it('waits for the pixel, then reports', async () => {
    session = { user: user() };
    await mount();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fbq).not.toHaveBeenCalled();
    loadPixel();
    await vi.advanceTimersByTimeAsync(500);
    expect(fbq).toHaveBeenCalledTimes(1);
  });

  it('tries again on the next page if this one was left before the pixel loaded', async () => {
    session = { user: user() };
    await mount();
    await act(async () => root.unmount());
    loadPixel();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fbq).not.toHaveBeenCalled();
    await mount();
    expect(fbq).toHaveBeenCalledTimes(1);
  });

  it('gives up quietly when the pixel is blocked', async () => {
    delete (window as any).fbq;
    session = { user: user() };
    await mount();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});
