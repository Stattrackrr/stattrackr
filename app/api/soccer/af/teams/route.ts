import { NextRequest, NextResponse } from 'next/server';
import { buildAfTeamHref } from '@/lib/soccer/clubIds';
import {
  currentSoccerClubSeasonYear,
  soccerAllWarmDomestics,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
  soccerFeederDomestics,
  soccerProductDomestics,
  SOCCER_CLUB_LEAGUES,
} from '@/lib/soccer/clubLeagues';
import { readSoccerAfTeamsMany } from '@/lib/soccer/clubCache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Cached API-Football club teams for one league or all domestics. */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const season = Number.parseInt(String(sp.get('season') || ''), 10) || currentSoccerClubSeasonYear();
  const leagueParam = String(sp.get('league') || sp.get('leagueId') || '').trim();
  const scope = String(sp.get('scope') || '').trim().toLowerCase();

  let leagueIds: number[] = [];
  if (leagueParam) {
    const byKey = soccerClubLeagueByKey(leagueParam);
    const asId = Number.parseInt(leagueParam, 10);
    const league = byKey ?? (Number.isFinite(asId) ? soccerClubLeagueById(asId) : undefined);
    if (!league) {
      return NextResponse.json({ success: false, error: `Unknown league: ${leagueParam}` }, { status: 400 });
    }
    leagueIds = [league.leagueId];
  } else if (scope === 'all' || scope === 'domestics' || scope === 'domestic' || !scope) {
    leagueIds = soccerProductDomestics().map((l) => l.leagueId);
  } else if (scope === 'with-feeders' || scope === 'domestics-and-feeders' || scope === 'dvp') {
    leagueIds = soccerAllWarmDomestics().map((l) => l.leagueId);
  } else if (scope === 'feeders' || scope === 'feeder') {
    leagueIds = soccerFeederDomestics().map((l) => l.leagueId);
  } else if (scope === 'big5' || scope === 'big-5') {
    leagueIds = SOCCER_CLUB_LEAGUES.filter((l) => l.big5).map((l) => l.leagueId);
  } else {
    return NextResponse.json({ success: false, error: `Unknown scope: ${scope}` }, { status: 400 });
  }

  const teams: Array<{
    teamId: number;
    name: string;
    logo: string | null;
    country: string | null;
    leagueId: number;
    leagueKey: string;
    leagueName: string;
    href: string;
    competitions: Array<{ country: string; competition: string }>;
  }> = [];

  const caches = await readSoccerAfTeamsMany(leagueIds, season);
  for (const [i, leagueId] of leagueIds.entries()) {
    const league = soccerClubLeagueById(leagueId);
    if (!league) continue;
    const cached = caches[i];
    for (const t of cached?.teams ?? []) {
      teams.push({
        teamId: t.teamId,
        name: t.name,
        logo: t.logo,
        country: t.country ?? league.country,
        leagueId: league.leagueId,
        leagueKey: league.key,
        leagueName: league.name,
        href: buildAfTeamHref(t.teamId),
        competitions: [{ country: league.country, competition: league.name }],
      });
    }
  }

  teams.sort((a, b) => a.name.localeCompare(b.name));

  return NextResponse.json(
    {
      success: true,
      season,
      count: teams.length,
      teams,
    },
    { headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600' } }
  );
}
