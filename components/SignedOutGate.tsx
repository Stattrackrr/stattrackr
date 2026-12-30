'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabaseClient';
import { invalidateViewerProfileCache } from '@/lib/profileSubscriptionGate';
import { LOGIN_FOR_SUBSCRIPTION, SUBSCRIPTION_PATH } from '@/lib/billing/billingReturn';

// /pricing redirects server-side to /home (kept public for old referral links).
// /welcome is where Stripe sends people who paid before having an account.
const PUBLIC_PATHS = new Set(['/', '/home', '/login', '/pricing', '/terms', '/privacy', '/welcome']);

function isPublicPath(pathname: string) {
  if (PUBLIC_PATHS.has(pathname)) return true;
  return pathname.startsWith('/auth/');
}

/**
 * Signed-out visitors only get the home paywall, login, and the auth/legal pages.
 * Free still needs an account, so every other route waits for a session.
 */
export default function SignedOutGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const isPublic = isPublicPath(pathname);
  const [signedIn, setSignedIn] = useState(false);

  useEffect(() => {
    if (isPublic) return;
    let cancelled = false;

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return;
      const hasSession = Boolean(session);
      if (hasSession) {
        setSignedIn(true);
        return;
      }
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_OUT') {
        setSignedIn(false);
        // /home sends a cached Pro straight back here, so a stale cache would loop forever.
        invalidateViewerProfileCache();
        // Emails link to /subscription, so let them log in and carry on to Stripe.
        router.replace(pathname === SUBSCRIPTION_PATH ? LOGIN_FOR_SUBSCRIPTION : '/home');
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [isPublic, pathname, router]);

  if (isPublic || signedIn) return children;
  return <div className="min-h-dvh bg-[#050d1a]" />;
}
