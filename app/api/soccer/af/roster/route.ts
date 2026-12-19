import { NextRequest, NextResponse } from 'next/server';
import { buildAfTeamHref, parseAfTeamId } from '@/lib/soccer/clubIds';
import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
} from '@/lib/soccer/clubLeagues';
import { readSoccerAfPlayerLogsMany, readSoccerAfRosters } from '@/lib/soccer/clubCache';
import {
  preferFullSoccerPlayerName,
  soccerPlayerNameLooksAbbreviated,
} from '@/lib/soccer/playerDisplayName';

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
  } else {
    // Mirror /af/teams: all = product 12; with-feeders = product + UEFA feeders.
    const leagues = resolveSoccerClubWarmLeagues(scope || 'all');
    if (!leagues.length && scope) {
      return NextResponse.json({ success: false, error: `Unknown scope: ${scope}` }, { status: 400 });
    }
    leagueIds = leagues.map((l) => l.leagueId);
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

  const rosters = await readSoccerAfRosters(leagueIds, season);
  for (const [i, leagueId] of leagueIds.entries()) {
    const league = soccerClubLeagueById(leagueId);
    if (!league) continue;
    const roster = rosters[i];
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

  // Upgrade squad abbreviations (D. Huijsen) using full names stored on AF game logs.
  const abbreviated = players.filter((p) => soccerPlayerNameLooksAbbreviated(p.displayName));
  const batchSize = 40;
  for (let i = 0; i < abbreviated.length; i += batchSize) {
    const batch = abbreviated.slice(i, i + batchSize);
    const logs = await readSoccerAfPlayerLogsMany(batch.map((p) => p.playerKey));
    for (let j = 0; j < batch.length; j += 1) {
      const full = preferFullSoccerPlayerName(logs[j]?.playerName, batch[j].displayName);
      if (full) batch[j].displayName = full;
    }
  }

  players.sort((a, b) => b.matchCount - a.matchCount || a.displayName.localeCompare(b.displayName));

  return NextResponse.json(
    {
      success: true,
      season,
      count: players.length,
      players,
    },
    { headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600' } }
  );
}
