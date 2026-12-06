import { NextRequest, NextResponse } from 'next/server';
import { afLoadStandings, type AfStandingRow } from '@/lib/soccer/apiFootball';
import { readSoccerAfStandings, writeSoccerAfStandings } from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
} from '@/lib/soccer/clubLeagues';
import { flattenAfStandings, mapAfStandingsToRows } from '@/lib/soccer/standingsMap';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/soccer/af/standings - NBA ladder-style league table from API-Football. */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const season = Number.parseInt(String(sp.get('season') || ''), 10) || currentSoccerClubSeasonYear();
  const leagueParam = String(sp.get('league') || sp.get('leagueId') || '').trim();
  // Dashboard = Redis only. Warmers/cron pass live=1 to fill cache.
  const allowLive = sp.get('live') === '1' && sp.get('cacheOnly') !== '1';

  if (!leagueParam) {
    return NextResponse.json(
      { error: 'Pass league or leagueId', year: season, teams: [] },
      { status: 400 }
    );
  }

  const byKey = soccerClubLeagueByKey(leagueParam);
  const asId = Number.parseInt(leagueParam, 10);
  const league = byKey ?? (Number.isFinite(asId) ? soccerClubLeagueById(asId) : undefined);
  if (!league) {
    return NextResponse.json(
      { error: 'Unknown league: ' + leagueParam, year: season, teams: [] },
      { status: 400 }
    );
  }

  try {
    let cached = await readSoccerAfStandings(league.leagueId, season);

    if ((!cached || !cached.teams.length) && allowLive) {
      try {
        const blocks = await afLoadStandings(league.leagueId, season);
        const block = blocks[0];
        const flat = flattenAfStandings(block?.league?.standings) as AfStandingRow[];
        const seasonLabel = String(season) + '/' + String(season + 1).slice(-2);
        cached = {
          fetchedAt: new Date().toISOString(),
          leagueId: league.leagueId,
          leagueName: block?.league?.name || league.name,
          season,
          seasonLabel,
          teams: mapAfStandingsToRows(flat),
        };
        if (cached.teams.length) {
          await writeSoccerAfStandings(cached);
        }
      } catch {
        // Keep redis miss soft — don't 500 after AF retries.
      }
    }

    if (!cached || !cached.teams.length) {
      return NextResponse.json(
        {
          error: 'League table unavailable',
          year: season,
          seasonLabel: String(season) + '/' + String(season + 1).slice(-2),
          leagueId: league.leagueId,
          leagueName: league.name,
          teams: [],
        },
        {
          status: 200,
          // Don't CDN-cache empty misses — warmers fill Redis soon after.
          headers: { 'Cache-Control': 'no-store' },
        }
      );
    }

    return NextResponse.json(
      {
        year: cached.season,
        seasonLabel: cached.seasonLabel,
        leagueId: cached.leagueId,
        leagueName: cached.leagueName,
        generatedAt: cached.fetchedAt,
        teams: cached.teams,
      },
      { headers: { 'Cache-Control': 'public, s-maxage=600, stale-while-revalidate=3600' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err), teams: [] },
      { status: 200 }
    );
  }
}
