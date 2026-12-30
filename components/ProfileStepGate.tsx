'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { readEntryIntent } from '@/lib/entryIntent';
import { isProfileStepExempt, needsProfileStep, profileStepHref, profileStepSkipped } from '@/lib/profileStep';
import { supabase } from '@/lib/supabaseClient';

/** Brings a new account back to "One last thing" if they left before finishing it. */
export function ProfileStepGate() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname || isProfileStepExempt(pathname)) return;
    // Also hears a sign-in that finishes on this page, such as coming back from Google.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== 'INITIAL_SESSION' && event !== 'SIGNED_IN') return;
      // A plan choice still being handled (checkout or opening the app) goes first.
      if (readEntryIntent() || profileStepSkipped() || !needsProfileStep(session?.user)) return;
      router.replace(profileStepHref(`${pathname}${window.location.search}`));
    });
    return () => subscription.unsubscribe();
  }, [pathname, router]);

  return null;
}
