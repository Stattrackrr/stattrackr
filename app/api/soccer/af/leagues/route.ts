import { NextRequest, NextResponse } from 'next/server';
import { SOCCER_CLUB_LEAGUES, currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import { readSoccerAfRoster, readSoccerAfTeams, readSoccerAfWarmedFixtures } from '@/lib/soccer/clubCache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** List club leagues (Big 5 + domestics) with cache warm status. */
export async function GET(request: NextRequest) {
  const scope = String(request.nextUrl.searchParams.get('scope') || 'all')
    .trim()
    .toLowerCase();
  const season =
    Number.parseInt(String(request.nextUrl.searchParams.get('season') || ''), 10) ||
    currentSoccerClubSeasonYear();

  let leagues = SOCCER_CLUB_LEAGUES.filter((l) => l.domestic);
  if (scope === 'big5' || scope === 'big-5') {
    leagues = leagues.filter((l) => l.big5);
  }

  const rows = await Promise.all(
    leagues.map(async (league) => {
      const [teams, roster, warmed] = await Promise.all([
        readSoccerAfTeams(league.leagueId, season),
        readSoccerAfRoster(league.leagueId, season),
        readSoccerAfWarmedFixtures(league.leagueId, season),
      ]);
      return {
        key: league.key,
        leagueId: league.leagueId,
        name: league.name,
        country: league.country,
        big5: league.big5,
        season,
        teamCount: teams?.teams?.length ?? 0,
        playerCount: roster?.players?.length ?? 0,
        warmedFixtureCount: warmed?.fixtureIds?.length ?? 0,
        cached: Boolean(teams?.teams?.length || roster?.players?.length),
      };
    })
  );

  return NextResponse.json({
    success: true,
    season,
    count: rows.length,
    leagues: rows,
  });
}
