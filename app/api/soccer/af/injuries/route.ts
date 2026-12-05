import { NextRequest, NextResponse } from 'next/server';
import { parseAfTeamId } from '@/lib/soccer/clubIds';
import { readSoccerAfInjuries, readSoccerAfTeams, writeSoccerAfInjuries } from '@/lib/soccer/clubCache';
import { afLoadInjuries } from '@/lib/soccer/apiFootball';
import {
  currentSoccerClubSeasonYear,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
  SOCCER_CLUB_LEAGUES,
} from '@/lib/soccer/clubLeagues';
import type { SoccerAfInjuriesCache } from '@/lib/soccer/clubTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function resolveLeagueIdForTeam(teamId: number, season: number): Promise<number | null> {
  for (const league of SOCCER_CLUB_LEAGUES.filter((l) => l.domestic)) {
    const teams = await readSoccerAfTeams(league.leagueId, season);
    if (teams?.teams?.some((t) => t.teamId === teamId)) return league.leagueId;
  }
  return null;
}

/** Injuries from AF club cache (optional live refresh). */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const season = Number.parseInt(String(sp.get('season') || ''), 10) || currentSoccerClubSeasonYear();
  const leagueParam = String(sp.get('league') || sp.get('leagueId') || '').trim();
  const teamParam = String(sp.get('team') || sp.get('teamId') || sp.get('href') || '').trim();
  const cacheOnly = sp.get('cacheOnly') === '1' || sp.get('refresh') !== '1';

  const teamId = parseAfTeamId(teamParam) ?? (Number.isFinite(Number(teamParam)) ? Number(teamParam) : undefined);

  let leagueId: number | null = null;
  if (leagueParam) {
    const byKey = soccerClubLeagueByKey(leagueParam);
    const asId = Number.parseInt(leagueParam, 10);
    leagueId = byKey?.leagueId ?? (Number.isFinite(asId) ? asId : null);
  }
  if (leagueId == null && teamId != null) {
    leagueId = await resolveLeagueIdForTeam(teamId, season);
  }

  if (leagueId == null && teamId == null) {
    return NextResponse.json(
      { success: false, error: 'Pass league and/or team (/af/team/{id}).' },
      { status: 400 }
    );
  }

  let cached: SoccerAfInjuriesCache | null = null;
  if (leagueId != null) {
    cached =
      (teamId != null ? await readSoccerAfInjuries(leagueId, season, teamId) : null) ??
      (await readSoccerAfInjuries(leagueId, season));
  }

  if ((!cached || !cached.injuries.length) && !cacheOnly && leagueId != null) {
    try {
      const rows = await afLoadInjuries({
        league: leagueId,
        season,
        ...(teamId != null ? { team: teamId } : {}),
      });
      cached = {
        fetchedAt: new Date().toISOString(),
        leagueId,
        season,
        ...(teamId != null ? { teamId } : {}),
        injuries: rows.map((r) => ({
          playerId: String(r.player.id),
          playerName: r.player.name,
          teamId: r.team.id,
          teamName: r.team.name,
          type: r.player.type,
          reason: r.player.reason,
        })),
      };
      await writeSoccerAfInjuries(cached);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return NextResponse.json({ success: false, error: message }, { status: 502 });
    }
  }

  const league = leagueId != null ? soccerClubLeagueById(leagueId) : undefined;
  let injuries = cached?.injuries ?? [];
  if (teamId != null) {
    injuries = injuries.filter((i) => i.teamId === teamId);
  }

  return NextResponse.json({
    success: true,
    source: 'api-football-cache',
    cache: { source: cached ? 'redis' : 'cache-miss', fetchedAt: cached?.fetchedAt ?? null },
    leagueId,
    leagueName: league?.name ?? null,
    season,
    teamId: teamId ?? null,
    supported: true,
    injuries: injuries.map((i) => ({
      playerId: i.playerId,
      playerName: i.playerName,
      teamId: i.teamId,
      teamName: i.teamName,
      status: 'injury',
      reason: i.reason || i.type || 'Unavailable',
      type: i.type,
      estimatedReturn: null,
    })),
  });
}
