// @vitest-environment jsdom
// The "Reactivate Pro" email button opens /subscription, which must end at Stripe's
// billing page even when the person has to log in first.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  rememberSubscriptionForGoogle,
  takeGoogleSubscriptionReturn,
} from '@/lib/billing/billingReturn';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const router = { replace: vi.fn(), push: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const getSession = vi.fn();
vi.mock('@/lib/supabaseClient', () => ({ supabase: { auth: { getSession: () => getSession() } } }));
const { default: SubscriptionPage } = await import('@/app/subscription/page');

const open = () =>
  act(async () => createRoot(document.createElement('div')).render(<SubscriptionPage />));

beforeEach(() => {
  router.replace.mockClear();
  localStorage.clear();
  sessionStorage.clear();
});

it('sends logged-out people to log in, then back to billing', async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  await open();
  expect(router.replace).toHaveBeenCalledWith('/login?redirect=/subscription');
});

it('asks for the Stripe page when logged in, and forgets the saved redirect', async () => {
  localStorage.setItem('stattrackr_login_redirect', '/subscription');
  getSession.mockResolvedValue({ data: { session: { access_token: 'tok' } } });
  const fetchMock = vi.fn(async () => ({ json: async () => ({ url: '#stripe' }) }));
  vi.stubGlobal('fetch', fetchMock);
  await open();
  expect(fetchMock).toHaveBeenCalledWith('/api/portal-client', expect.objectContaining({ method: 'POST' }));
  expect(window.location.hash).toBe('#stripe');
  expect(localStorage.getItem('stattrackr_login_redirect')).toBeNull();
});

it('remembers billing across Google sign-in once, and only when headed there', () => {
  rememberSubscriptionForGoogle('/subscription');
  expect(takeGoogleSubscriptionReturn()).toBe(true);
  expect(takeGoogleSubscriptionReturn()).toBe(false);
  rememberSubscriptionForGoogle('/home');
  expect(takeGoogleSubscriptionReturn()).toBe(false);
});
