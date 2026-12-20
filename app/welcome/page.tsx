'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { MailCheck } from 'lucide-react';
import { clearEntryIntent, clearQuizResume } from '@/lib/entryIntent';
import { trackMetaEvent } from '@/lib/metaPixel';

/**
 * Stripe's success_url for people who paid before having an account.
 *
 * This page only shows a message. It does not read the session, call the API, or
 * grant anything: Pro is set by the checkout.session.completed webhook alone, and the
 * login link arrives by email, so a copied /welcome URL is worth nothing.
 */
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
          Check your email to log in. We&apos;ve sent a link to the address you paid with.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-gray-500">
          It can take a minute to arrive. Check your spam folder if you don&apos;t see it.
        </p>
        <div className="mt-8 flex flex-col items-center gap-3">
          <Link
            href="/login"
            className="inline-flex h-11 items-center justify-center rounded-full bg-purple-600 px-6 text-sm font-semibold text-white transition-colors hover:bg-purple-500"
          >
            I already have a password, sign in
          </Link>
          <Link href="/home" className="text-sm text-gray-400 underline-offset-4 hover:text-white hover:underline">
            Back to StatTrackr
          </Link>
        </div>
      </div>
    </main>
  );
}
