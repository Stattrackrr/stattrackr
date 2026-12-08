import { NextRequest, NextResponse } from 'next/server';
import { afLoadInjuries } from '@/lib/soccer/apiFootball';
import { readSoccerAfInjuries, writeSoccerAfInjuries } from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerAllWarmDomestics,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
} from '@/lib/soccer/clubLeagues';
import type { SoccerAfInjuriesCache } from '@/lib/soccer/clubTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function toDashInjury(row: SoccerAfInjuriesCache['injuries'][number]) {
  const type = String(row.type || '').trim();
  const reason = String(row.reason || '').trim();
  const injury = type || reason || 'Unavailable';
  const returning =
    reason && type && reason.toLowerCase() !== type.toLowerCase()
      ? reason
      : reason && !type
        ? reason
        : '-';
  return {
    team: row.teamName,
    teamId: row.teamId,
    player: row.playerName,
    playerId: row.playerId,
    injury,
    returning,
    description: reason || type || null,
  };
}

function mapAfRows(
  leagueId: number,
  season: number,
  rows: Awaited<ReturnType<typeof afLoadInjuries>>,
  teamId?: number
): SoccerAfInjuriesCache {
  return {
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
}

async function loadLeagueInjuries(
  leagueId: number,
  season: number,
  allowLive: boolean
): Promise<SoccerAfInjuriesCache | null> {
  let cached = await readSoccerAfInjuries(leagueId, season);
  if ((!cached || !cached.injuries.length) && allowLive) {
    try {
      const rows = await afLoadInjuries({ league: leagueId, season });
      const next = mapAfRows(leagueId, season, rows);
      // Only replace when AF returned rows (or we had nothing at all).
      if (next.injuries.length || !cached?.injuries?.length) {
        await writeSoccerAfInjuries(next);
      }
      cached = (await readSoccerAfInjuries(leagueId, season)) ?? next;
    } catch {
      return cached;
    }
  }
  return cached;
}

async function loadTeamInjuries(
  leagueId: number,
  season: number,
  teamId: number,
  allowLive: boolean
): Promise<SoccerAfInjuriesCache | null> {
  let cached = await readSoccerAfInjuries(leagueId, season, teamId);
  if ((!cached || !cached.injuries.length) && allowLive) {
    try {
      const rows = await afLoadInjuries({ team: teamId, season });
      const next = mapAfRows(leagueId, season, rows, teamId);
      if (next.injuries.length || !cached?.injuries?.length) {
        await writeSoccerAfInjuries(next);
      }
      cached = (await readSoccerAfInjuries(leagueId, season, teamId)) ?? next;
    } catch {
      return cached;
    }
  }
  return cached;
}

/** GET /api/soccer/af/injuries - NBA dash-style injury feed from API-Football cache. */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const season = Number.parseInt(String(sp.get('season') || ''), 10) || currentSoccerClubSeasonYear();
  const leagueParam = String(sp.get('league') || sp.get('leagueId') || '').trim();
  const teamIdRaw = Number.parseInt(String(sp.get('teamId') || ''), 10);
  const teamId = Number.isFinite(teamIdRaw) && teamIdRaw > 0 ? teamIdRaw : null;
  const cacheOnly = sp.get('cacheOnly') === '1';

  try {
    // Product + feeders — feeder clubs need their domestic injury cache addressable.
    let leagues = soccerAllWarmDomestics();
    if (leagueParam) {
      const byKey = soccerClubLeagueByKey(leagueParam);
      const asId = Number.parseInt(leagueParam, 10);
      const league = byKey ?? (Number.isFinite(asId) ? soccerClubLeagueById(asId) : undefined);
      if (!league) {
        return NextResponse.json(
          { error: 'Unknown league: ' + leagueParam, injuries: [] },
          { status: 400 }
        );
      }
      leagues = [league];
    }

    // Dashboard = Redis/last-good only. Warmers pass live=1 (+ single leagueId) to fill.
    // Never live-fanout all domestics from a user click.
    const allowLive = !cacheOnly && sp.get('live') === '1' && leagues.length === 1;

    const caches = await Promise.all(
      leagues.map((league) => loadLeagueInjuries(league.leagueId, season, allowLive))
    );

    let raw = caches.flatMap((c) => c?.injuries ?? []);

    // League feed empty/cold: try team-scoped AF injuries (often still populated).
    if (!raw.length && teamId != null && leagues.length === 1) {
      const teamCache = await loadTeamInjuries(leagues[0]!.leagueId, season, teamId, allowLive);
      raw = teamCache?.injuries ?? [];
    }

    // AF often returns one row per fixture miss — keep latest row per player+team.
    const byPlayer = new Map<string, (typeof raw)[number]>();
    for (const row of raw) {
      const key = `${row.teamId}:${row.playerId}`;
      byPlayer.set(key, row);
    }
    let injuriesList = [...byPlayer.values()].map(toDashInjury);
    injuriesList.sort(
      (a, b) =>
        String(a.team || '').localeCompare(String(b.team || '')) ||
        String(a.player || '').localeCompare(String(b.player || ''))
    );

    const generatedAt =
      caches
        .map((c) => c?.fetchedAt)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null;

    return NextResponse.json(
      {
        generatedAt,
        source: 'api-football',
        season,
        leagueId: leagues.length === 1 ? leagues[0]!.leagueId : null,
        injuries: injuriesList,
      },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err), injuries: [] },
      { status: 502 }
    );
  }
}
