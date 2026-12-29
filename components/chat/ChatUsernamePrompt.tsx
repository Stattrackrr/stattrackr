'use client';

import { type FormEvent, useState } from 'react';
import { invalidateViewerProfileCache } from '@/lib/profileSubscriptionGate';
import { isValidUsername, USERNAME_RULE } from '@/lib/profileStep';
import { supabase } from '@/lib/supabaseClient';

/**
 * Backstop for a member with no username or name (new accounts pick one on /auth/profile).
 * Without one, the database names messages after the start of the member's email.
 */
export function ChatUsernamePrompt({ userId, onSaved }: { userId: string; onSaved: (username: string) => void }) {
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const username = value.trim();
    if (!isValidUsername(username)) {
      setError(USERNAME_RULE);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { data, error: profileError } = await (supabase.from('profiles') as any)
        .update({ username })
        .eq('id', userId)
        .select('id');
      if (profileError) throw profileError;
      if (!data?.length) throw new Error('No profile was updated');
      invalidateViewerProfileCache();
      // The profile is what chat reads; the copy on the login is only kept in step.
      await supabase.auth.updateUser({ data: { username } }).catch(() => undefined);
      onSaved(username);
    } catch (saveError) {
      console.error('Chat username: failed to save', saveError);
      setError("We couldn't save that. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="py-2">
      <label htmlFor="chat-username" className="block text-sm font-medium text-gray-900 dark:text-white">
        Pick a username to start chatting
      </label>
      <div className="mt-2 flex gap-2">
        <input
          id="chat-username"
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError('');
          }}
          maxLength={20}
          autoComplete="nickname"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Username"
          className="h-11 min-w-0 flex-1 rounded-xl border border-gray-300 bg-white px-4 text-base text-gray-900 outline-none focus:border-purple-500 dark:border-gray-700 dark:bg-[#050d1a] dark:text-white"
        />
        <button
          type="submit"
          disabled={saving}
          className="h-11 shrink-0 rounded-xl bg-purple-600 px-5 text-sm font-semibold text-white hover:bg-purple-700 disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-rose-500">{error}</p> : null}
    </form>
  );
}
