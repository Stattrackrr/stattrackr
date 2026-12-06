import { NextRequest, NextResponse } from 'next/server';
import { currentSoccerClubSeasonYear, soccerClubLeagueById } from '@/lib/soccer/clubLeagues';
import { buildSoccerSteStatsPayload } from '@/lib/soccer/teamSteStats';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Opponent Breakdown + Team Matchup board.
 * GET /api/soccer/af/team-ste-stats?leagueId=&year=&window=
 * Served from Redis STE cache when warm; rebuilds from team-results on miss.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const leagueId = Number.parseInt(String(sp.get('leagueId') || sp.get('league') || ''), 10);
  const yearRaw = Number.parseInt(String(sp.get('year') || sp.get('season') || ''), 10);
  const windowRaw = Number.parseInt(String(sp.get('window') || '0'), 10);
  const year = Number.isFinite(yearRaw) && yearRaw > 0 ? yearRaw : currentSoccerClubSeasonYear();
  const windowN = Number.isFinite(windowRaw) && windowRaw >= 0 ? windowRaw : 0;
  const force = sp.get('force') === '1' || sp.get('force') === 'true';

  if (!Number.isFinite(leagueId) || leagueId <= 0) {
    return NextResponse.json({ error: 'Missing leagueId' }, { status: 400 });
  }
  if (!soccerClubLeagueById(leagueId)) {
    return NextResponse.json({ error: `Unsupported leagueId ${leagueId}` }, { status: 400 });
  }

  try {
    const payload = await buildSoccerSteStatsPayload({
      leagueId,
      seasonYear: year,
      window: windowN,
      force,
    });
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to build soccer STE stats';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
