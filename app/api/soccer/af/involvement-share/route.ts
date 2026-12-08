import { NextRequest, NextResponse } from 'next/server';
import { isAfPlayerId } from '@/lib/soccer/clubIds';
import { readSoccerAfPlayerLogs, readSoccerAfRoster } from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerAllWarmDomestics,
} from '@/lib/soccer/clubLeagues';
import type { SoccerAfPlayerGameLog } from '@/lib/soccer/clubTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ShareWindow = 'last1' | 'last5' | 'last10' | 'season';

type TeamSharePlayer = {
  playerId: string;
  name: string;
  /** Primary pie value for default ranking (shot share %). */
  usgPct: number;
  minutes: number;
  games: number;
  stats: Record<string, number>;
};

function n(value: unknown): number {
  const v = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(v) ? v : 0;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function limitGames(games: SoccerAfPlayerGameLog[], window: ShareWindow, seasonYear: number): SoccerAfPlayerGameLog[] {
  const sorted = [...games].sort((a, b) => b.kickoffUnix - a.kickoffUnix);
  if (window === 'last1') return sorted.slice(0, 1);
  if (window === 'last5') return sorted.slice(0, 5);
  if (window === 'last10') return sorted.slice(0, 10);
  return sorted.filter((g) => g.season === seasonYear);
}

function normName(value: string | null | undefined): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

type Agg = {
  games: number;
  minutes: number;
  shots: number;
  sot: number;
  ga: number;
  tackles: number;
  foulsCommitted: number;
  foulsWon: number;
};

type ShareBundle = {
  shotShare: number;
  sotShare: number;
  gaShare: number;
  tackleShare: number;
  foulsCommittedShare: number;
  foulsWonShare: number;
};

function aggregate(games: SoccerAfPlayerGameLog[]): Agg | null {
  const played = games.filter((g) => n(g.minutes) > 0);
  if (!played.length) return null;
  let minutes = 0;
  let shots = 0;
  let sot = 0;
  let ga = 0;
  let tackles = 0;
  let foulsCommitted = 0;
  let foulsWon = 0;
  for (const g of played) {
    minutes += n(g.minutes);
    shots += n(g.stats?.total_shots);
    sot += n(g.stats?.shots_on_target);
    ga += n(g.stats?.goals) + n(g.stats?.assists);
    tackles += n(g.stats?.tackles_won);
    foulsCommitted += n(g.stats?.fouls_committed);
    foulsWon += n(g.stats?.fouls_suffered);
  }
  return { games: played.length, minutes, shots, sot, ga, tackles, foulsCommitted, foulsWon };
}

const MIN_AVG_MINUTES = 10;

/**
 * NBA `/api/nba/dash/team-usage` parity for soccer:
 * per-teammate shot / SOT / G+A share of the club’s summed player totals in the window.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const teamId = Number.parseInt(String(sp.get('teamId') || ''), 10);
  const window = (String(sp.get('window') || 'last5').trim().toLowerCase() || 'last5') as ShareWindow;
  const seasonYear = currentSoccerClubSeasonYear();
  const includePlayerId = String(sp.get('playerId') || '').trim();
  const teammatePlayerId = String(sp.get('teammateId') || '').trim();
  const teammateName = String(sp.get('teammateName') || '').trim();
  const ww = String(sp.get('ww') || '').trim().toLowerCase();
  const teammateMode = ww === 'without' ? 'without' : ww === 'with' ? 'with' : null;

  if (!Number.isFinite(teamId) || teamId <= 0) {
    return NextResponse.json({ success: false, error: 'teamId is required', players: [] }, { status: 400 });
  }

  const rosterById = new Map<string, { playerId: string; name: string }>();
  // Product + UEFA feeder domestics — feeder clubs (Sturm Graz, PSV, …) must appear here
  // or Advanced averages collapses to a solo 100% pie with an empty Teammate list.
  for (const league of soccerAllWarmDomestics()) {
    const roster = await readSoccerAfRoster(league.leagueId, seasonYear);
    for (const p of roster?.players ?? []) {
      if (p.teamId !== teamId) continue;
      if (!isAfPlayerId(p.playerId)) continue;
      const prev = rosterById.get(p.playerId);
      if (!prev) rosterById.set(p.playerId, { playerId: p.playerId, name: p.name });
    }
  }

  // Always include focus / teammate ids even if roster cache is thin.
  if (isAfPlayerId(includePlayerId) && !rosterById.has(includePlayerId)) {
    rosterById.set(includePlayerId, { playerId: includePlayerId, name: includePlayerId });
  }
  if (isAfPlayerId(teammatePlayerId) && !rosterById.has(teammatePlayerId)) {
    rosterById.set(teammatePlayerId, { playerId: teammatePlayerId, name: teammatePlayerId });
  }

  const ids = [...rosterById.keys()];
  const logsEntries = await Promise.all(
    ids.map(async (id) => {
      const logs = await readSoccerAfPlayerLogs(id);
      return [id, logs] as const;
    })
  );
  const logsById = new Map(logsEntries);

  for (const [id, logs] of logsById) {
    if (!logs?.playerName) continue;
    const row = rosterById.get(id);
    if (row && (row.name === id || !row.name)) {
      rosterById.set(id, { playerId: id, name: logs.playerName });
    }
  }

  const teamLogs = (id: string): SoccerAfPlayerGameLog[] => {
    const logs = logsById.get(id);
    if (!logs?.games?.length) return [];
    return logs.games.filter((g) => Number(g.teamId) === teamId);
  };

  const resolvedTeammateId =
    (isAfPlayerId(teammatePlayerId) ? teammatePlayerId : '') ||
    (teammateName
      ? [...rosterById.values()].find((p) => normName(p.name) === normName(teammateName))?.playerId ?? ''
      : '');
  const useFilter = Boolean(
    resolvedTeammateId && teammateMode && resolvedTeammateId !== includePlayerId
  );

  type RowAgg = { id: string; name: string; windowGames: SoccerAfPlayerGameLog[]; agg: Agg };
  const baselineRows: RowAgg[] = [];
  for (const id of ids) {
    const windowGames = limitGames(teamLogs(id), window, seasonYear);
    const agg = aggregate(windowGames);
    if (!agg) continue;
    const avgMinutes = agg.minutes / agg.games;
    if (includePlayerId !== id && avgMinutes < MIN_AVG_MINUTES) continue;
    const name = rosterById.get(id)?.name || logsById.get(id)?.playerName || id;
    baselineRows.push({ id, name, windowGames, agg });
  }

  const toPlayer = (row: RowAgg, agg: Agg, shares: ShareBundle): TeamSharePlayer => ({
    playerId: row.id,
    name: row.name,
    usgPct: shares.shotShare,
    minutes: round1(agg.minutes / Math.max(1, agg.games)),
    games: agg.games,
    stats: {
      shotShare: shares.shotShare,
      sotShare: shares.sotShare,
      gaShare: shares.gaShare,
      tackleShare: shares.tackleShare,
      foulsCommittedShare: shares.foulsCommittedShare,
      foulsWonShare: shares.foulsWonShare,
      shotsAvg: round1(agg.shots / Math.max(1, agg.games)),
      sotAvg: round1(agg.sot / Math.max(1, agg.games)),
      gaAvg: round1(agg.ga / Math.max(1, agg.games)),
      tacklesAvg: round1(agg.tackles / Math.max(1, agg.games)),
      foulsCommittedAvg: round1(agg.foulsCommitted / Math.max(1, agg.games)),
      foulsWonAvg: round1(agg.foulsWon / Math.max(1, agg.games)),
      shotsGot: 0,
      shotsOnCourt: 0,
      sotGot: 0,
      sotOnCourt: 0,
      gaGot: 0,
      gaOnCourt: 0,
      tacklesGot: 0,
      tacklesOnCourt: 0,
      foulsCommittedGot: 0,
      foulsCommittedOnCourt: 0,
      foulsWonGot: 0,
      foulsWonOnCourt: 0,
    },
  });

  const withShares = (rows: Array<{ row: RowAgg; agg: Agg }>): TeamSharePlayer[] => {
    const sumShots = rows.reduce((s, r) => s + r.agg.shots, 0);
    const sumSot = rows.reduce((s, r) => s + r.agg.sot, 0);
    const sumGa = rows.reduce((s, r) => s + r.agg.ga, 0);
    const sumTackles = rows.reduce((s, r) => s + r.agg.tackles, 0);
    const sumFoulsCommitted = rows.reduce((s, r) => s + r.agg.foulsCommitted, 0);
    const sumFoulsWon = rows.reduce((s, r) => s + r.agg.foulsWon, 0);
    return rows
      .map(({ row, agg }) => {
        const shares: ShareBundle = {
          shotShare: sumShots > 0 ? round1((agg.shots / sumShots) * 100) : 0,
          sotShare: sumSot > 0 ? round1((agg.sot / sumSot) * 100) : 0,
          gaShare: sumGa > 0 ? round1((agg.ga / sumGa) * 100) : 0,
          tackleShare: sumTackles > 0 ? round1((agg.tackles / sumTackles) * 100) : 0,
          foulsCommittedShare:
            sumFoulsCommitted > 0 ? round1((agg.foulsCommitted / sumFoulsCommitted) * 100) : 0,
          foulsWonShare: sumFoulsWon > 0 ? round1((agg.foulsWon / sumFoulsWon) * 100) : 0,
        };
        const player = toPlayer(row, agg, shares);
        // Count labels: "X of Y" totals in the window (player of club sum).
        player.stats.shotsGot = round1(agg.shots);
        player.stats.shotsOnCourt = round1(sumShots);
        player.stats.sotGot = round1(agg.sot);
        player.stats.sotOnCourt = round1(sumSot);
        player.stats.gaGot = round1(agg.ga);
        player.stats.gaOnCourt = round1(sumGa);
        player.stats.tacklesGot = round1(agg.tackles);
        player.stats.tacklesOnCourt = round1(sumTackles);
        player.stats.foulsCommittedGot = round1(agg.foulsCommitted);
        player.stats.foulsCommittedOnCourt = round1(sumFoulsCommitted);
        player.stats.foulsWonGot = round1(agg.foulsWon);
        player.stats.foulsWonOnCourt = round1(sumFoulsWon);
        return player;
      })
      .sort((a, b) => (b.stats.shotShare ?? 0) - (a.stats.shotShare ?? 0));
  };

  const baseline = withShares(baselineRows.map((row) => ({ row, agg: row.agg })));

  if (!useFilter) {
    return NextResponse.json({
      success: true,
      teamId,
      window,
      season: seasonYear,
      sampleGames: null,
      players: baseline,
    });
  }

  const teammateFixtureIds = new Set(
    limitGames(teamLogs(resolvedTeammateId), window, seasonYear)
      .filter((g) => n(g.minutes) > 0)
      .map((g) => g.fixtureId)
  );

  const focusWindow = includePlayerId
    ? limitGames(teamLogs(includePlayerId), window, seasonYear)
    : [];
  const matchedFocus = focusWindow.filter((g) => (teammateMode === 'with') === teammateFixtureIds.has(g.fixtureId));
  const sampleGames = includePlayerId ? matchedFocus.length : teammateFixtureIds.size;
  const focusKeys = includePlayerId
    ? new Set(matchedFocus.map((g) => g.fixtureId))
    : teammateFixtureIds;

  if (sampleGames <= 0) {
    return NextResponse.json({
      success: true,
      teamId,
      window,
      season: seasonYear,
      sampleGames: 0,
      players: baseline.map((p) => ({
        ...p,
        usgPct: 0,
        minutes: 0,
        games: 0,
        stats: {},
      })),
    });
  }

  const filteredRows: Array<{ row: RowAgg; agg: Agg }> = [];
  for (const row of baselineRows) {
    const games = limitGames(teamLogs(row.id), window, seasonYear).filter((g) => {
      const inFocus = focusKeys.has(g.fixtureId);
      return includePlayerId ? inFocus : teammateMode === 'with' ? inFocus : !inFocus;
    });
    const agg = aggregate(games);
    if (!agg) {
      filteredRows.push({
        row,
        agg: {
          games: 0,
          minutes: 0,
          shots: 0,
          sot: 0,
          ga: 0,
          tackles: 0,
          foulsCommitted: 0,
          foulsWon: 0,
        },
      });
      continue;
    }
    filteredRows.push({ row, agg });
  }

  return NextResponse.json({
    success: true,
    teamId,
    window,
    season: seasonYear,
    sampleGames,
    players: withShares(filteredRows.filter((r) => r.agg.games > 0 || r.row.id === includePlayerId)),
  });
}
