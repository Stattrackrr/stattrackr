'use client';

import { useEffect } from 'react';
import { reportGoogleSignup } from '@/lib/googleSignup';
import { supabase } from '@/lib/supabaseClient';

/** Lives in the layout, so it keeps going while a new account is moved on from /home. */
export function GoogleSignupTracker() {
  useEffect(() => {
    let reportedFor: string | null = null;
    let stop = () => {};
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== 'INITIAL_SESSION' && event !== 'SIGNED_IN') return;
      if (!session || session.user.id === reportedFor) return; // SIGNED_IN repeats when a tab regains focus
      reportedFor = session.user.id;
      stop();
      stop = reportGoogleSignup(session.user);
    });
    return () => {
      stop();
      subscription.unsubscribe();
    };
  }, []);

  return null;
}
