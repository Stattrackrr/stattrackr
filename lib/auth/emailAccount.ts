import { supabase } from '@/lib/supabaseClient';

export function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isNetworkAuthError(error: { message?: string; name?: string } | null | undefined): boolean {
  const message = (error?.message || '').toLowerCase();
  const name = (error?.name || '').toLowerCase();
  return (
    name === 'typeerror' ||
    name === 'aborterror' ||
    message.includes('load failed') ||
    message.includes('failed to fetch') ||
    message.includes('networkerror') ||
    message.includes('network request failed') ||
    message.includes('abort') ||
    message.includes('timeout') ||
    message.includes('522') ||
    message.includes('cf-error') ||
    message.includes('<!doctype html') ||
    message.includes('<html')
  );
}

export function authErrorMessage(error: { message?: string; name?: string } | null | undefined): string {
  const message = error?.message || '';
  if (isNetworkAuthError(error) || /<!DOCTYPE html|<html|Error code 522|cf-error/i.test(message)) {
    return 'Sign-in is temporarily unavailable. Please wait a minute and try again.';
  }
  if (message.includes('captcha')) {
    return 'Captcha is enabled in Supabase. Please disable it in Authentication → Settings → Security.';
  }
  if (message.includes('Invalid login credentials')) {
    return 'Invalid email or password. Please check and try again.';
  }
  if (message.includes('Email not confirmed')) {
    return 'Please verify your email before signing in. Check your inbox for the verification code.';
  }
  if (message.includes('User already registered') || message.toLowerCase().includes('already')) {
    return 'Email already in use. Please sign in instead.';
  }
  if (message.length > 180 || /<[^>]+>/.test(message)) {
    return 'Sign-in is temporarily unavailable. Please wait a minute and try again.';
  }
  return message ? `Error: ${message}` : 'Something went wrong.';
}

/** Same account check used by the home popup and the signup page. */
export async function emailAccountExists(email: string): Promise<boolean> {
  const res = await fetch('/api/auth/email-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: normalizeAuthEmail(email) }),
  });
  const json = (await res.json().catch(() => ({}))) as { exists?: boolean; error?: string };
  if (!res.ok) throw new Error(json.error || 'Could not check that email.');
  return json.exists === true;
}

/** Same password sign-in used by the login page. Goes through the app so iPhone Safari is not blocked on a direct Supabase call. */
export async function signInWithEmailPassword(email: string, password: string, remember: boolean) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: normalizeAuthEmail(email), password }),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: string;
      access_token?: string;
      refresh_token?: string;
    };
    if (!res.ok) throw new Error(json.error || 'Sign in failed');
    if (!json.access_token || !json.refresh_token) throw new Error('Sign in failed');
    const { error } = await supabase.auth.setSession({
      access_token: json.access_token,
      refresh_token: json.refresh_token,
    });
    if (error && !isNetworkAuthError(error)) throw error;
  } finally {
    window.clearTimeout(timeoutId);
  }
  if (remember) localStorage.setItem('stattrackr_remember_me', 'true');
  else localStorage.removeItem('stattrackr_remember_me');
}
