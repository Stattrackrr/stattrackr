'use client';

import { type FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AtSign, User } from 'lucide-react';
import { StatTrackrLogoWithText } from '@/components/StatTrackrLogo';
import { invalidateViewerProfileCache } from '@/lib/profileSubscriptionGate';
import {
  isValidUsername,
  namesFromMetadata,
  needsProfileStep,
  readProfileStepNext,
  skipProfileStep,
  USERNAME_RULE,
} from '@/lib/profileStep';
import { supabase } from '@/lib/supabaseClient';

const INPUT =
  'w-full h-12 pl-12 pr-4 bg-[#050d1a] border border-gray-700 rounded-xl text-base text-white placeholder-gray-500 focus:border-purple-500 focus:ring-1 focus:ring-purple-500/50';
const ICON = 'absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500';
const LABEL = 'block text-sm font-medium text-gray-400 mb-2';

/** The last sign-up step: username and names, which chat shows to other members. */
export default function ProfileStepPage() {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      if (!session) {
        router.replace('/login');
        return;
      }
      let user = session.user;
      if (needsProfileStep(user)) {
        // This device can hold an older copy of the account: they may have finished on another one.
        const fresh = await supabase.auth.getUser().catch(() => null);
        if (cancelled) return;
        if (fresh?.data.user && !needsProfileStep(fresh.data.user)) {
          skipProfileStep(); // so the old copy cannot send them back here before it refreshes
          await supabase.auth.refreshSession().catch(() => null);
          if (cancelled) return;
          user = fresh.data.user;
        }
      }
      if (!needsProfileStep(user)) {
        router.replace(readProfileStepNext(window.location.search));
        return;
      }
      const names = namesFromMetadata(user.user_metadata);
      setFirstName(names.first);
      setLastName(names.last);
      setUserId(user.id);
    };
    load().catch(() => {
      if (!cancelled) router.replace('/login');
    });
    return () => {
      cancelled = true;
    };
  }, [router]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const profile = { username: username.trim(), first_name: firstName.trim(), last_name: lastName.trim() };
    if (!isValidUsername(profile.username)) {
      setError(USERNAME_RULE);
      return;
    }
    if (!profile.first_name || !profile.last_name) {
      setError('Please enter your first and last name.');
      return;
    }
    const fullName = `${profile.first_name} ${profile.last_name}`;
    setSaving(true);
    try {
      // The profile row is what chat reads, so it has to land before the step counts as done.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- profiles not in supabase Database type yet
      const { data, error: profileError } = await (supabase.from('profiles') as any)
        .update({ ...profile, full_name: fullName, updated_at: new Date().toISOString() })
        .eq('id', userId)
        .select('id');
      if (profileError) throw profileError;
      if (!data?.length) throw new Error('No profile was updated');
      const { error: userError } = await supabase.auth.updateUser({ data: { ...profile, full_name: fullName } });
      if (userError) throw userError;
      invalidateViewerProfileCache();
      router.replace(readProfileStepNext(window.location.search));
    } catch (saveError) {
      console.error('Profile step: failed to save', saveError);
      setError("We couldn't save that. Please try again.");
      setSaveFailed(true);
      setSaving(false);
    }
  };

  if (!userId) {
    return (
      <div className="min-h-screen bg-[#050d1a] flex items-center justify-center">
        <div role="status" aria-label="Loading" className="w-10 h-10 border-2 border-purple-500/30 border-t-purple-500 rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#050d1a] flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-8">
          <StatTrackrLogoWithText logoSize="w-12 h-12" textSize="text-xl" isDark={true} />
        </div>
        <div className="bg-[#0a1929] rounded-2xl border border-gray-800 shadow-2xl p-6 sm:p-8">
          <h1 className="text-2xl font-bold text-white mb-2 text-center">One last thing</h1>
          <p className="text-gray-400 text-sm text-center mb-6">Your username is what people see in chat.</p>
          <form onSubmit={submit} className="space-y-4">
            {error && (
              <div role="alert" className="p-4 rounded-xl bg-red-950/50 border border-red-900/50 text-red-400 text-sm">
                {error}
              </div>
            )}
            <div>
              <label htmlFor="profile-username" className={LABEL}>Username</label>
              <div className="relative">
                <AtSign className={ICON} />
                <input
                  id="profile-username"
                  autoComplete="nickname"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={20}
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  className={INPUT}
                  placeholder="Choose a username"
                  required
                />
              </div>
            </div>
            <div>
              <label htmlFor="profile-first-name" className={LABEL}>First name</label>
              <div className="relative">
                <User className={ICON} />
                <input
                  id="profile-first-name"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  className={INPUT}
                  placeholder="First name"
                  required
                />
              </div>
            </div>
            <div>
              <label htmlFor="profile-last-name" className={LABEL}>Last name</label>
              <div className="relative">
                <User className={ICON} />
                <input
                  id="profile-last-name"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  className={INPUT}
                  placeholder="Last name"
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="w-full h-12 bg-purple-600 hover:bg-purple-700 text-white font-semibold rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? 'Saving…' : 'Finish'}
            </button>
            {saveFailed && (
              <button
                type="button"
                onClick={() => {
                  skipProfileStep();
                  router.replace(readProfileStepNext(window.location.search));
                }}
                className="w-full text-center text-sm font-medium text-purple-400 hover:text-purple-300"
              >
                Continue for now
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
