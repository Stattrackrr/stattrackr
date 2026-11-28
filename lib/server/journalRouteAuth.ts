import { createClient } from '@/lib/supabase/server';

/** Journal routes: only a verified JWT user (never an unverified cookie session). */
export async function getJournalRouteUser(req: Request) {
  const supabase = await createClient();

  const authHeader = req.headers.get('Authorization');
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const {
      data: { user: tokenUser },
      error: tokenError,
    } = await supabase.auth.getUser(token);
    if (!tokenError && tokenUser) return tokenUser;
  }

  // Cookie path: still validate with Auth server (getUser), not getSession().
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (!error && user) return user;
  return null;
}
