/**
 * Warm API-Football fixture lineups for domestic leagues, map formation+grid →
 * detailed roles (LB/CB/RW/…), patch those roles onto AF player game logs.
 */

import sharedCache from '@/lib/sharedCache';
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
  readSoccerAfPlayerLogsMany,
  readSoccerAfRoster,
  readSoccerAfWarmedFixtures,
  soccerAfFixtureLineupsKey,
  writeSoccerAfFixtureLineups,
  writeSoccerAfRoster,
} from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  type SoccerClubLeague,
} from '@/lib/soccer/clubLeagues';
import type {
  SoccerAfFixtureLineupsCache,
  SoccerAfPlayerGameLog,
  SoccerAfTeamLineup,
} from '@/lib/soccer/clubTypes';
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

async function fetchFixtureLineups(fixture: AfFixture): Promise<SoccerAfFixtureLineupsCache | null> {
  const rows = await afLoadFixtureLineups(fixture.fixture.id);
  if (!rows.length) return null;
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
  return payload;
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

function rosterRole(games: SoccerAfPlayerGameLog[], leagueId: number, season: number) {
  const appearances = games.filter(
    (g) => g.season === season && g.leagueId === leagueId && (g.minutes ?? 0) > 0
  );
  return (
    pickModalPosition(appearances, true)?.code ?? pickModalPosition(appearances, false)?.code ?? null
  );
}

/**
 * Store each roster player's primary position = minutes-weighted mode of season roles.
 * Prefers detailed codes (LB/CB/RW/…) when available; else broad G/D/M/F.
 */
export async function syncSoccerRosterPositionsFromLogs(league: SoccerClubLeague, season: number) {
  return syncRosterPositions(league, season, new Map());
}

async function syncRosterPositions(
  league: SoccerClubLeague,
  season: number,
  roles: Map<string, string | null>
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

  const ids = [...new Set(roster.players.map((p) => String(p.playerId).trim()))]
    .filter((id) => !roles.has(id));
  const batchSize = 40;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const logs = await readSoccerAfPlayerLogsMany(batch);
    for (const [j, id] of batch.entries()) {
      roles.set(id, rosterRole(logs[j]?.games ?? [], league.leagueId, season));
    }
  }

  let updated = 0;
  const nextPlayers = roster.players.map((player) => {
    const role = roles.get(String(player.playerId).trim());
    const nextPos =
      normalizeStoredPosition(preferDetailedSoccerPosition(role, player.position)) || player.position;
    if (nextPos && nextPos !== player.position) updated += 1;
    return { ...player, position: nextPos };
  });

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

    const batchSize = 20;
    const lineups = new Map<number, SoccerAfFixtureLineupsCache | null>();
    for (const [i, fixture] of ordered.entries()) {
      if (!options.force && i % batchSize === 0) {
        lineups.clear();
        const ids = [...new Set(ordered.slice(i, i + batchSize).map((f) => f.fixture.id))];
        const rows = await sharedCache.getJSONMany<SoccerAfFixtureLineupsCache>(
          ids.map(soccerAfFixtureLineupsKey)
        );
        ids.forEach((id, j) => lineups.set(id, rows[j]));
      }
      const id = fixture.fixture.id;
      let cache = lineups.get(id);
      if (cache?.home?.starters?.length || cache?.away?.starters?.length) {
        result.alreadyCached += 1;
      } else {
        // Cached fixtures still count for role patches after the fetch budget runs out.
        if (
          result.fetchedThisRun >= options.maxFixtures ||
          (options.maxRequests > 0 && getApiFootballRequestCount() >= options.maxRequests)
        ) {
          result.skippedQuota = true;
          break;
        }
        cache = await fetchFixtureLineups(fixture);
        result.fetchedThisRun += 1;
        if (!cache) continue;
        if (!options.force) lineups.set(id, cache);
      }

      for (const side of [cache.home, cache.away]) {
        if (!side?.starters?.length) continue;
        allPatches.push(...rolePatchesFromLineup(side, fixture.fixture.id));
      }
    }

    // Only retain primary roles for this league. Re-read changed logs after the
    // writes: the cache may cap games or fall back to a memory-only write.
    const roles = new Map<string, string | null>();
    if (allPatches.length) {
      const patched = await patchSoccerAfPlayerGamePositions(
        allPatches,
        options.refreshRosterRoles
          ? (id, games) => roles.set(id, rosterRole(games, league.leagueId, season))
          : undefined
      );
      result.rolesPatched = patched.gamesPatched;
      result.playersTouched = patched.playersTouched;
    }

    if (options.refreshRosterRoles) {
      await syncRosterPositions(league, season, roles);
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
