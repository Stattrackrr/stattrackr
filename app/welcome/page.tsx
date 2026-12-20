'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { MailCheck } from 'lucide-react';
import { clearEntryIntent, clearQuizResume } from '@/lib/entryIntent';
import { trackMetaEvent } from '@/lib/metaPixel';

/**
 * Stripe's success_url for people who paid before having an account.
 *
 * This page only shows a message and can ask for the login email again. It does not
 * read the session or grant anything: Pro is set by the checkout.session.completed
 * webhook alone, and the login link only ever goes to the paid email address.
 */
function ResendLoginEmail() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (state === 'sending') return;
    setState('sending');
    try {
      const res = await fetch('/api/auth/resend-login-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        setState('error');
        setMessage('Too many requests. Please wait a while and try again.');
        return;
      }
      if (!res.ok) {
        setState('error');
        setMessage(data.error || 'Something went wrong. Please try again.');
        return;
      }
      setState('done');
      setMessage(data.message);
    } catch {
      setState('error');
      setMessage('Something went wrong. Please try again.');
    }
  };

  return (
    <form onSubmit={submit} className="mt-10 border-t border-white/10 pt-6 text-left">
      <label htmlFor="resend-email" className="block text-sm font-medium text-gray-300">
        Didn&apos;t get the email?
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id="resend-email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="The email you paid with"
          className="h-11 min-w-0 flex-1 rounded-full border border-white/15 bg-white/5 px-4 text-sm text-white placeholder:text-gray-500 focus:border-purple-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={state === 'sending'}
          className="h-11 shrink-0 rounded-full border border-white/20 px-4 text-sm font-medium text-white transition-colors hover:bg-white/10 disabled:opacity-60"
        >
          {state === 'sending' ? 'Sending…' : 'Resend my login email'}
        </button>
      </div>
      {message ? (
        <p
          role="status"
          className={`mt-2 text-sm ${state === 'error' ? 'text-rose-300' : 'text-gray-400'}`}
        >
          {message}
        </p>
      ) : null}
    </form>
  );
}

export default function WelcomePage() {
  useEffect(() => {
    clearEntryIntent();
    clearQuizResume();

    // Meta Purchase, once per checkout session (the id is only used as a dedupe key).
    const sessionId = new URLSearchParams(window.location.search).get('session_id');
    if (!sessionId) return;
    const dedupeKey = `meta_purchase_tracked_${sessionId}`;
    try {
      if (sessionStorage.getItem(dedupeKey)) return;
      trackMetaEvent('Purchase', { currency: 'AUD', content_name: 'Pro' });
      sessionStorage.setItem(dedupeKey, '1');
    } catch {
      /* ignore */
    }
  }, []);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#050d1a] px-6 text-white">
      <div className="w-full max-w-md text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-purple-600/20">
          <MailCheck className="h-7 w-7 text-purple-300" aria-hidden />
        </div>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight">You&apos;re Pro!</h1>
        <p className="mt-3 text-base leading-relaxed text-gray-300">
          We&apos;ve emailed a link to the address you paid with. Open it to pick your username and
          password, then you&apos;re straight into your board.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-gray-500">
          It can take a minute to arrive. Check your spam folder if you don&apos;t see it.
        </p>
        <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.03] p-4 text-left">
          <p className="text-sm font-medium text-white">Already had a StatTrackr account?</p>
          <p className="mt-1 text-sm leading-relaxed text-gray-400">
            If you paid with the email you already log in with, Pro is on that account. Sign in with
            your usual password.
          </p>
          <Link
            href="/login"
            className="mt-3 inline-flex h-10 items-center justify-center rounded-full border border-white/20 px-5 text-sm font-medium text-white transition-colors hover:bg-white/10"
          >
            Sign in
          </Link>
        </div>
        <div className="mt-6">
          <Link href="/home" className="text-sm text-gray-400 underline-offset-4 hover:text-white hover:underline">
            Back to StatTrackr
          </Link>
        </div>
        <ResendLoginEmail />
      </div>
    </main>
  );
}
