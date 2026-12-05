import { NextRequest, NextResponse } from 'next/server';
import { buildAfTeamHref, parseAfTeamId } from '@/lib/soccer/clubIds';
import {
  currentSoccerClubSeasonYear,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
  SOCCER_CLUB_LEAGUES,
} from '@/lib/soccer/clubLeagues';
import { readSoccerAfRoster } from '@/lib/soccer/clubCache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Cached AF player roster for a league (optional team filter). */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const season = Number.parseInt(String(sp.get('season') || ''), 10) || currentSoccerClubSeasonYear();
  const leagueParam = String(sp.get('league') || sp.get('leagueId') || '').trim();
  const teamParam = String(sp.get('team') || sp.get('teamId') || sp.get('href') || '').trim();
  const scope = String(sp.get('scope') || '').trim().toLowerCase();
  const minMatches = Math.max(0, Number.parseInt(String(sp.get('minMatches') || '1'), 10) || 0);

  const teamIdFromHref = parseAfTeamId(teamParam);
  const teamId =
    teamIdFromHref ??
    (Number.isFinite(Number.parseInt(teamParam, 10)) ? Number.parseInt(teamParam, 10) : null);

  let leagueIds: number[] = [];
  if (leagueParam) {
    const byKey = soccerClubLeagueByKey(leagueParam);
    const asId = Number.parseInt(leagueParam, 10);
    const league = byKey ?? (Number.isFinite(asId) ? soccerClubLeagueById(asId) : undefined);
    if (!league) {
      return NextResponse.json({ success: false, error: `Unknown league: ${leagueParam}` }, { status: 400 });
    }
    leagueIds = [league.leagueId];
  } else if (scope === 'all' || scope === 'domestics' || scope === 'domestic') {
    leagueIds = SOCCER_CLUB_LEAGUES.filter((l) => l.domestic).map((l) => l.leagueId);
  } else {
    // Default Big 5 for dashboard picker
    leagueIds = SOCCER_CLUB_LEAGUES.filter((l) => l.big5).map((l) => l.leagueId);
  }

  const players: Array<{
    playerKey: string;
    displayName: string;
    matchCount: number;
    teamHref: string;
    teamId: number;
    teamName: string;
    teamLogo: string | null;
    position: string | null;
    number: number | null;
    photo: string | null;
    leagueId: number;
    leagueKey: string;
    leagueName: string;
  }> = [];

  for (const leagueId of leagueIds) {
    const league = soccerClubLeagueById(leagueId);
    if (!league) continue;
    const roster = await readSoccerAfRoster(leagueId, season);
    for (const p of roster?.players ?? []) {
      if (teamId != null && p.teamId !== teamId) continue;
      if (p.matchCount < minMatches) continue;
      players.push({
        playerKey: p.playerId,
        displayName: p.name,
        matchCount: p.matchCount,
        teamHref: buildAfTeamHref(p.teamId),
        teamId: p.teamId,
        teamName: p.teamName,
        teamLogo: p.teamLogo,
        position: p.position,
        number: p.number,
        photo: p.photo,
        leagueId: league.leagueId,
        leagueKey: league.key,
        leagueName: league.name,
      });
    }
  }

  players.sort((a, b) => b.matchCount - a.matchCount || a.displayName.localeCompare(b.displayName));

  return NextResponse.json({
    success: true,
    season,
    count: players.length,
    players,
  });
}
