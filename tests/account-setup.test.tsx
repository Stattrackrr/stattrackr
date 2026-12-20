// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLoginLinkEmail } from '@/lib/billing/loginLinkEmail';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

/* ------------------------------ The email ------------------------------ */

describe('"You\'re Pro" email', () => {
  const link = 'https://example.supabase.co/auth/v1/verify?token=abc&type=magiclink&redirect_to=x';

  it('new accounts are asked to finish setup, with one clear button', () => {
    const { subject, html, text } = buildLoginLinkEmail({ to: 'new@example.com', link, newAccount: true });
    expect(subject).toBe("You're Pro! Finish setting up your StatTrackr account");
    expect(html).toContain('Set up my account');
    expect(html).toContain('href="https://example.supabase.co/auth/v1/verify?token=abc&amp;type=magiclink&amp;redirect_to=x"');
    expect(html).toContain('PRO ACTIVE');
    expect(html).toContain("WHAT YOU'VE UNLOCKED");
    expect(html).toContain('new@example.com');
    // Plain-text copy for clients that block HTML.
    expect(text).toContain(`Set up my account: ${link}`);
  });

  it('existing accounts just get a log in button', () => {
    const { subject, html } = buildLoginLinkEmail({ to: 'old@example.com', link, newAccount: false });
    expect(subject).toBe("You're Pro! Log in to StatTrackr");
    expect(html).toContain('Log in to StatTrackr');
    expect(html).not.toContain('Set up my account');
  });

  it('escapes the address so it cannot inject HTML', () => {
    const { html } = buildLoginLinkEmail({ to: 'a<b>"@example.com', link, newAccount: true });
    expect(html).not.toContain('a<b>"@example.com');
    expect(html).toContain('a&lt;b&gt;&quot;@example.com');
  });
});

/* --------------------------- The setup page --------------------------- */

const replace = vi.fn();
// Stable like the real Next router, so the page's load effect runs once.
const router = { replace };
vi.mock('next/navigation', () => ({ useRouter: () => router }));

const session = {
  user: { id: 'user-1', user_metadata: {} as Record<string, unknown> },
};
const updateUser = vi.fn(async (_attrs: unknown) => ({ error: null }));
const profileUpdate = vi.fn((_values: unknown) => ({ eq: async () => ({ error: null }) }));
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session } }),
      setSession: async () => ({ error: null }),
      updateUser: (attrs: unknown) => updateUser(attrs),
    },
    from: () => ({ update: (values: unknown) => profileUpdate(values) }),
  },
}));
vi.mock('@/components/StatTrackrLogo', () => ({ StatTrackrLogoWithText: () => null }));

const { default: UpdatePasswordPage } = await import('@/app/auth/update-password/page');

let container: HTMLDivElement | undefined;
let root: Root | undefined;

async function renderPage(search: string) {
  window.history.replaceState(null, '', `/auth/update-password${search}`);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<UpdatePasswordPage />));
  await act(async () => new Promise((r) => setTimeout(r, 0)));
}

function type(selector: string, value: string) {
  const input = container!.querySelector<HTMLInputElement>(selector)!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

async function submit() {
  await act(async () => {
    container!.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

beforeEach(() => {
  replace.mockClear();
  updateUser.mockClear();
  profileUpdate.mockClear();
  session.user.user_metadata = {};
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('/auth/update-password after paying', () => {
  it('asks a new account for a username and name, saves them, then opens the board', async () => {
    await renderPage('?setup=1');
    expect(container!.textContent).toContain('Finish setting up your account');
    expect(container!.querySelector('#setup-username')).not.toBeNull();

    await act(async () => {
      type('#setup-username', 'sharp_punter');
      type('#setup-first-name', 'Sam');
      type('#setup-last-name', 'Lee');
      const passwords = container!.querySelectorAll<HTMLInputElement>('input[type="password"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      for (const input of passwords) {
        setter.call(input, 'secret123');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await submit();

    expect(container!.textContent).not.toContain('Please enter');
    expect(updateUser).toHaveBeenCalledWith({
      password: 'secret123',
      data: { username: 'sharp_punter', first_name: 'Sam', last_name: 'Lee' },
    });
    expect(profileUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'sharp_punter', first_name: 'Sam', last_name: 'Lee', full_name: 'Sam Lee' })
    );
    expect(replace).toHaveBeenCalledWith('/props?sport=all');
  });

  it('will not save without a username', async () => {
    await renderPage('?setup=1');
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      for (const input of container!.querySelectorAll<HTMLInputElement>('input[type="password"]')) {
        setter.call(input, 'secret123');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await submit();
    expect(updateUser).not.toHaveBeenCalled();
    expect(container!.textContent).toContain('Please enter a username and your first name.');
  });

  it('a normal password reset for someone with a username stays password-only', async () => {
    session.user.user_metadata = { username: 'already_set' };
    await renderPage('');
    expect(container!.textContent).toContain('Set new password');
    expect(container!.querySelector('#setup-username')).toBeNull();
  });
});
