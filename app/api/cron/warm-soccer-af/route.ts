import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { warmSoccerAfClubCache } from '@/lib/soccer/clubWarm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Incremental API-Football club warm → soccer:af:v1:* Redis.
 *
 * Query:
 *   scope=big5|all|domestics|<league-key>|<leagueId>  (default big5)
 *   season=2025
 *   maxFixtures=40
 *   maxRequests=700
 *   refreshRoster=1|0
 *   refreshNextGames=1|0
 *   refreshInjuries=1|0
 *   includeTeamStats=1|0
 */
export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const auth = authorizeCronRequest(request);
    if (!auth.authorized) return auth.response;
  }

  const sp = request.nextUrl.searchParams;
  const parseBool = (key: string, defaultValue: boolean) => {
    const raw = sp.get(key);
    if (raw == null) return defaultValue;
    return raw === '1' || raw === 'true';
  };

  try {
    const result = await warmSoccerAfClubCache({
      // Cron default: Big 5 incremental. Phase 2 domestics: ?scope=all (or npm run warm:soccer:af:all).
      scope: sp.get('scope') || 'big5',
      season: sp.get('season') ? Number.parseInt(String(sp.get('season')), 10) : null,
      maxFixtures: sp.get('maxFixtures') ? Number.parseInt(String(sp.get('maxFixtures')), 10) : 50,
      maxRequests: sp.get('maxRequests') ? Number.parseInt(String(sp.get('maxRequests')), 10) : 700,
      refreshRoster: parseBool('refreshRoster', true),
      refreshNextGames: parseBool('refreshNextGames', true),
      refreshInjuries: parseBool('refreshInjuries', true),
      includeTeamStats: parseBool('includeTeamStats', true),
    });

    return NextResponse.json({
      success: result.ok,
      ...result,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
