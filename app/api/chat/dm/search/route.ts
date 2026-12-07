export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createClient as createServiceClient } from '@supabase/supabase-js';
import { isDataAdminEmail } from '@/lib/adminEmail';

const MAX_RESULTS = 40;
const ADMIN_EMAIL = 'admin@stattrackr.co';
const FETCH_LIMIT = 200;

function getServiceSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing Supabase service credentials');
  return createServiceClient(url, key);
}

async function getUser(request: NextRequest) {
  const authHeader = request.headers.get('authorization');
  const supabase = await createClient();
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const {
    data: { user },
    error,
  } = token ? await supabase.auth.getUser(token) : await supabase.auth.getUser();
  if (error || !user) return null;
  return user;
}

type ProfileRow = {
  id: string;
  email?: string | null;
  username?: string | null;
  full_name?: string | null;
  avatar_url?: string | null;
  subscription_status?: string | null;
  subscription_tier?: string | null;
};

function isActiveOrPro(profile: ProfileRow): boolean {
  const status = String(profile.subscription_status || '').toLowerCase();
  const tier = String(profile.subscription_tier || '').toLowerCase();
  return status === 'active' || status === 'trialing' || tier === 'pro';
}

function matchesQuery(profile: ProfileRow, q: string): boolean {
  if (!q) return true;
  const haystack = [profile.username, profile.full_name, profile.email]
    .map((value) => String(value || '').toLowerCase())
    .join(' ');
  return haystack.includes(q.toLowerCase());
}

function mapProfile(profile: ProfileRow) {
  if (isDataAdminEmail(profile.email)) return null;
  if (!isActiveOrPro(profile)) return null;
  const username = profile.username?.trim() || null;
  const fullName = profile.full_name?.trim() || null;
  const emailLocal = profile.email?.split('@')[0]?.trim() || null;
  return {
    id: profile.id,
    username,
    displayName: username || fullName || emailLocal || 'Member',
    email: profile.email ?? null,
    avatarUrl: profile.avatar_url ?? null,
  };
}

/** Admin-only: browse / search active or PRO members for private 1:1 DMs. */
export async function GET(request: NextRequest) {
  try {
    const user = await getUser(request);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isDataAdminEmail(user.email)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const q = String(request.nextUrl.searchParams.get('q') || '')
      .trim()
      .slice(0, 80)
      .replace(/[%_,."()\\]/g, '');

    const service = getServiceSupabase();
    const { data, error } = await service
      .from('profiles')
      .select('id, email, username, full_name, avatar_url, subscription_status, subscription_tier')
      .or('subscription_status.in.(active,trialing),subscription_tier.eq.pro')
      .neq('email', ADMIN_EMAIL)
      .order('created_at', { ascending: false })
      .limit(FETCH_LIMIT);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const users = ((data ?? []) as ProfileRow[])
      .filter((profile) => matchesQuery(profile, q))
      .map(mapProfile)
      .filter(Boolean)
      .slice(0, MAX_RESULTS);

    return NextResponse.json({ users });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
