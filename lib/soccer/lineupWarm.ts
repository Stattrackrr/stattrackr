/**
 * Warm API-Football fixture lineups for domestic leagues, map formation+grid →
 * detailed roles (LB/CB/RW/…), patch those roles onto AF player game logs.
 */

import {
  afLoadFixtureLineups,
  afLoadFixtures,
  getApiFootballRequestCount,
  isFinishedAfStatus,
  resetApiFootballRequestCount,
  type AfFixture,
  type AfFixtureLineupTeam,
} from '@/lib/soccer/apiFootball';
import {
  patchSoccerAfPlayerGamePositions,
  readSoccerAfFixtureLineups,
  readSoccerAfRoster,
  readSoccerAfWarmedFixtures,
  writeSoccerAfFixtureLineups,
  writeSoccerAfRoster,
} from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  type SoccerClubLeague,
} from '@/lib/soccer/clubLeagues';
import type { SoccerAfFixtureLineupsCache, SoccerAfTeamLineup } from '@/lib/soccer/clubTypes';
import {
  mapLineupSlotsToDetailedRoles,
  preferDetailedSoccerPosition,
  soccerPositionLooksDetailed,
} from '@/lib/soccer/formationRoleMap';

export type SoccerLineupWarmOptions = {
  scope?: string | null;
  season?: number | null;
  /** Max fixtures to fetch lineups for this run (API pacing). */
  maxFixtures?: number;
  /** Soft AF request budget for this run. */
  maxRequests?: number;
  /** Also rebuild roster primary positions from detailed game roles. */
  refreshRosterRoles?: boolean;
  force?: boolean;
};

export type SoccerLineupWarmLeagueResult = {
  leagueId: number;
  key: string;
  name: string;
  season: number;
  finished: number;
  alreadyCached: number;
  fetchedThisRun: number;
  rolesPatched: number;
  playersTouched: number;
  skippedQuota: boolean;
  error?: string;
};

export type SoccerLineupWarmResult = {
  ok: boolean;
  season: number;
  scope: string;
  requestCount: number;
  leagues: SoccerLineupWarmLeagueResult[];
  fetched: number;
  rolesPatched: number;
  playersTouched: number;
  elapsedMs: number;
};

function afPlayerPhotoUrl(playerId: number | string): string {
  return `https://media.api-sports.io/football/players/${String(playerId).trim()}.png`;
}

function mapTeamLineup(row: AfFixtureLineupTeam): SoccerAfTeamLineup {
  const mapPlayer = (slot: AfFixtureLineupTeam['startXI'][number]) => ({
    playerId: String(slot.player.id),
    name: String(slot.player.name || '').trim(),
    number: slot.player.number ?? null,
    position: slot.player.pos ?? null,
    grid: slot.player.grid ?? null,
    photo: afPlayerPhotoUrl(slot.player.id),
  });
  return {
    teamId: row.team.id,
    teamName: row.team.name,
    teamLogo: row.team.logo || null,
    formation: row.formation || null,
    starters: (row.startXI ?? []).map(mapPlayer).filter((p) => p.name),
    substitutes: (row.substitutes ?? []).map(mapPlayer).filter((p) => p.name),
  };
}

function rolePatchesFromLineup(lineup: SoccerAfTeamLineup, fixtureId: number) {
  const roles = mapLineupSlotsToDetailedRoles({
    formation: lineup.formation,
    starters: lineup.starters.map((s) => ({
      playerId: s.playerId,
      name: s.name,
      pos: s.position,
      grid: s.grid,
    })),
  });
  const patches: Array<{ playerId: string; fixtureId: number; position: string }> = [];
  for (const [playerId, position] of roles.entries()) {
    patches.push({ playerId, fixtureId, position });
  }
  return patches;
}

async function ensureFixtureLineups(
  fixture: AfFixture,
  force: boolean
): Promise<{ cache: SoccerAfFixtureLineupsCache | null; fetched: boolean }> {
  if (!force) {
    const cached = await readSoccerAfFixtureLineups(fixture.fixture.id);
    if (cached?.home?.starters?.length || cached?.away?.starters?.length) {
      return { cache: cached, fetched: false };
    }
  }
  const rows = await afLoadFixtureLineups(fixture.fixture.id);
  if (!rows.length) {
    return { cache: null, fetched: true };
  }
  const mapped = rows.map(mapTeamLineup);
  const payload: SoccerAfFixtureLineupsCache = {
    fetchedAt: new Date().toISOString(),
    fixtureId: fixture.fixture.id,
    date: fixture.fixture.date || null,
    kickoffUnix: fixture.fixture.timestamp || null,
    home: mapped[0] ?? null,
    away: mapped[1] ?? null,
  };
  await writeSoccerAfFixtureLineups(payload);
  return { cache: payload, fetched: true };
}

function normalizeStoredPosition(code: string | null | undefined): string | null {
  const c = String(code || '').trim().toUpperCase();
  if (!c) return null;
  if (c === 'G') return 'GK';
  if (c === 'A' || c === 'FW' || c === 'FWD') return 'ST';
  if (c === 'DEF') return 'CB';
  if (c === 'MID') return 'CM';
  return c;
}

function pickModalPosition(
  games: Array<{ position: string | null; minutes: number }>,
  detailedOnly: boolean
): { code: string; minutes: number; appearances: number; share: number } | null {
  const counts = new Map<string, { minutes: number; appearances: number }>();
  let totalMinutes = 0;
  for (const g of games) {
    const raw = normalizeStoredPosition(g.position);
    if (!raw) continue;
    if (detailedOnly && !soccerPositionLooksDetailed(raw)) continue;
    const mins = Math.max(1, Number(g.minutes) || 0);
    totalMinutes += mins;
    const cur = counts.get(raw) ?? { minutes: 0, appearances: 0 };
    cur.minutes += mins;
    cur.appearances += 1;
    counts.set(raw, cur);
  }
  if (!counts.size || totalMinutes <= 0) return null;
  let best: string | null = null;
  let bestMins = -1;
  let bestApps = -1;
  for (const [code, n] of counts.entries()) {
    if (n.minutes > bestMins || (n.minutes === bestMins && n.appearances > bestApps)) {
      best = code;
      bestMins = n.minutes;
      bestApps = n.appearances;
    }
  }
  if (!best) return null;
  return {
    code: best,
    minutes: bestMins,
    appearances: bestApps,
    share: bestMins / totalMinutes,
  };
}

/**
 * Store each roster player's primary position = minutes-weighted mode of season roles.
 * Prefers detailed codes (LB/CB/RW/…) when available; else broad G/D/M/F.
 */
export async function syncSoccerRosterPositionsFromLogs(
  league: SoccerClubLeague,
  season: number
): Promise<{
  players: number;
  detailed: number;
  broad: number;
  missing: number;
  updated: number;
  byPosition: Record<string, number>;
}> {
  const roster = await readSoccerAfRoster(league.leagueId, season);
  if (!roster?.players?.length) {
    return { players: 0, detailed: 0, broad: 0, missing: 0, updated: 0, byPosition: {} };
  }

  const { readSoccerAfPlayerLogs } = await import('@/lib/soccer/clubCache');
  const nextPlayers = [];
  let updated = 0;
  const batchSize = 40;
  for (let i = 0; i < roster.players.length; i += batchSize) {
    const batch = roster.players.slice(i, i + batchSize);
    const logs = await Promise.all(batch.map((p) => readSoccerAfPlayerLogs(p.playerId)));
    for (let j = 0; j < batch.length; j += 1) {
      const player = batch[j];
      const games = (logs[j]?.games ?? []).filter(
        (g) => g.season === season && g.leagueId === league.leagueId && (g.minutes ?? 0) > 0
      );
      const detailed = pickModalPosition(games, true);
      const any = pickModalPosition(games, false);
      const nextPos =
        normalizeStoredPosition(
          preferDetailedSoccerPosition(detailed?.code, any?.code, player.position)
        ) || player.position;
      if (nextPos && nextPos !== player.position) updated += 1;
      nextPlayers.push({
        ...player,
        position: nextPos,
      });
    }
  }

  await writeSoccerAfRoster({
    ...roster,
    fetchedAt: new Date().toISOString(),
    players: nextPlayers,
  });

  const byPosition: Record<string, number> = {};
  let detailed = 0;
  let broad = 0;
  let missing = 0;
  for (const p of nextPlayers) {
    const code = normalizeStoredPosition(p.position);
    if (!code) {
      missing += 1;
      continue;
    }
    byPosition[code] = (byPosition[code] || 0) + 1;
    if (soccerPositionLooksDetailed(code)) detailed += 1;
    else broad += 1;
  }

  return {
    players: nextPlayers.length,
    detailed,
    broad,
    missing,
    updated,
    byPosition,
  };
}

async function refreshRosterDetailedRoles(league: SoccerClubLeague, season: number): Promise<void> {
  await syncSoccerRosterPositionsFromLogs(league, season);
}

async function warmLeagueLineups(
  league: SoccerClubLeague,
  season: number,
  options: {
    maxFixtures: number;
    maxRequests: number;
    force: boolean;
    refreshRosterRoles: boolean;
  }
): Promise<SoccerLineupWarmLeagueResult> {
  const result: SoccerLineupWarmLeagueResult = {
    leagueId: league.leagueId,
    key: league.key,
    name: league.name,
    season,
    finished: 0,
    alreadyCached: 0,
    fetchedThisRun: 0,
    rolesPatched: 0,
    playersTouched: 0,
    skippedQuota: false,
  };

  try {
    const fixtures = await afLoadFixtures(league.leagueId, season);
    const finished = fixtures
      .filter((f) => isFinishedAfStatus(f.fixture.status.short))
      .sort((a, b) => (a.fixture.timestamp || 0) - (b.fixture.timestamp || 0));
    result.finished = finished.length;

    // Prefer fixtures we already have player stats for (warmer DVP impact).
    const warmed = await readSoccerAfWarmedFixtures(league.leagueId, season);
    const warmedSet = new Set(warmed?.fixtureIds ?? []);
    const ordered = [
      ...finished.filter((f) => warmedSet.has(f.fixture.id)),
      ...finished.filter((f) => !warmedSet.has(f.fixture.id)),
    ];

    const allPatches: Array<{ playerId: string; fixtureId: number; position: string }> = [];

    for (const fixture of ordered) {
      const existingCache = options.force
        ? null
        : await readSoccerAfFixtureLineups(fixture.fixture.id);
      const haveCache = Boolean(
        existingCache?.home?.starters?.length || existingCache?.away?.starters?.length
      );
      // Only count uncached fetches against the fixture budget.
      if (!haveCache && result.fetchedThisRun >= options.maxFixtures) {
        result.skippedQuota = true;
        break;
      }
      if (
        !haveCache &&
        options.maxRequests > 0 &&
        getApiFootballRequestCount() >= options.maxRequests
      ) {
        result.skippedQuota = true;
        break;
      }

      const { cache, fetched } = haveCache
        ? { cache: existingCache, fetched: false }
        : await ensureFixtureLineups(fixture, options.force);
      if (fetched) result.fetchedThisRun += 1;
      else result.alreadyCached += 1;
      if (!cache) continue;

      for (const side of [cache.home, cache.away]) {
        if (!side?.starters?.length) continue;
        allPatches.push(...rolePatchesFromLineup(side, fixture.fixture.id));
      }
    }

    if (allPatches.length) {
      const patched = await patchSoccerAfPlayerGamePositions(allPatches);
      result.rolesPatched = patched.gamesPatched;
      result.playersTouched = patched.playersTouched;
    }

    if (options.refreshRosterRoles) {
      await refreshRosterDetailedRoles(league, season);
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  return result;
}

/**
 * Fetch finished-fixture lineups for current (or given) season, map roles, patch logs.
 */
export async function warmSoccerLineupRoles(
  options: SoccerLineupWarmOptions = {}
): Promise<SoccerLineupWarmResult> {
  const started = Date.now();
  resetApiFootballRequestCount();
  const scope = String(options.scope || 'all').trim() || 'all';
  const season =
    options.season != null && Number.isFinite(options.season)
      ? Math.trunc(options.season)
      : currentSoccerClubSeasonYear();
  const maxFixtures = Math.max(1, Math.min(5000, options.maxFixtures ?? 250));
  const maxRequests = Math.max(0, options.maxRequests ?? 400);
  const force = options.force === true;
  const refreshRosterRoles = options.refreshRosterRoles !== false;
  const leagues = resolveSoccerClubWarmLeagues(scope);

  // Share fixture budget across leagues (round-robin-ish: equal slices).
  const perLeagueCap = Math.max(1, Math.ceil(maxFixtures / Math.max(1, leagues.length)));

  const leagueResults: SoccerLineupWarmLeagueResult[] = [];
  for (const league of leagues) {
    if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) {
      leagueResults.push({
        leagueId: league.leagueId,
        key: league.key,
        name: league.name,
        season,
        finished: 0,
        alreadyCached: 0,
        fetchedThisRun: 0,
        rolesPatched: 0,
        playersTouched: 0,
        skippedQuota: true,
      });
      continue;
    }
    const remaining = Math.max(0, maxFixtures - leagueResults.reduce((n, r) => n + r.fetchedThisRun, 0));
    if (remaining <= 0) {
      leagueResults.push({
        leagueId: league.leagueId,
        key: league.key,
        name: league.name,
        season,
        finished: 0,
        alreadyCached: 0,
        fetchedThisRun: 0,
        rolesPatched: 0,
        playersTouched: 0,
        skippedQuota: true,
      });
      continue;
    }
    const slot = await warmLeagueLineups(league, season, {
      maxFixtures: Math.min(perLeagueCap, remaining),
      maxRequests,
      force,
      refreshRosterRoles,
    });
    leagueResults.push(slot);
  }

  return {
    ok: leagueResults.every((r) => !r.error),
    season,
    scope,
    requestCount: getApiFootballRequestCount(),
    leagues: leagueResults,
    fetched: leagueResults.reduce((n, r) => n + r.fetchedThisRun, 0),
    rolesPatched: leagueResults.reduce((n, r) => n + r.rolesPatched, 0),
    playersTouched: leagueResults.reduce((n, r) => n + r.playersTouched, 0),
    elapsedMs: Date.now() - started,
  };
}
