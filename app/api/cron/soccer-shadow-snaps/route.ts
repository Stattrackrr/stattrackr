import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { SOCCER_SHADOW_LEAGUE_KEYS } from '@/lib/aiPicks/soccer/leagues';
import { appendSoccerShadowSnapshots } from '@/lib/soccer/shadow/snapshots';
import { warmSoccerOddsNet } from '@/lib/soccer/oddsNetWarm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Near-tip denser soccer odds refresh + append-only shot/SOT snapshots.
 * Caps requests so NBA/tennis quota is not starved (maxEvents soft via warm defaults).
 */
export async function GET(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;

  const sp = request.nextUrl.searchParams;
  const nearOnly = sp.get('near') !== '0';
  const now = Date.now();

  let warm: Awaited<ReturnType<typeof warmSoccerOddsNet>> | { skipped: string } | null = null;
  try {
    // Always warm; near-tip path relies on existing MIN_FRESH skip inside warmSoccerOddsNet.
    warm = await warmSoccerOddsNet({ force: sp.get('force') === '1' });
  } catch (e) {
    warm = { skipped: (e as Error).message };
  }

  const snap = await appendSoccerShadowSnapshots({
    leagueKeys: [...SOCCER_SHADOW_LEAGUE_KEYS],
  });

  return NextResponse.json({
    success: snap.errors.length === 0,
    nearOnly,
    now: new Date(now).toISOString(),
    warm,
    snap,
  });
}
