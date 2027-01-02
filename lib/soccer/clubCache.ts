/**
 * Redis cache for API-Football club soccer (soccer:af:v1:*).
 * Separate from Soccerway soccer:* keys and World Cup international_*.
 */

import { gunzipSync } from 'zlib';
import sharedCache from '@/lib/sharedCache';
import type {
  SoccerAfInjuriesCache,
  SoccerAfNextGameCache,
  SoccerAfPlayerLogsCache,
  SoccerAfRosterCache,
  SoccerAfStandingsCache,
  SoccerAfTeamsCache,
  SoccerAfWarmedFixturesCache,
  SoccerAfFixtureTeamStats,
  SoccerAfTeamResultMatch,
  SoccerAfTeamResultsCache,
  SoccerAfFixtureLineupsCache,
} from '@/lib/soccer/clubTypes';
import { preferFullSoccerPlayerName } from '@/lib/soccer/playerDisplayName';
import { preferDetailedSoccerPosition } from '@/lib/soccer/formationRoleMap';
import type { SoccerSteStatsPayload } from '@/lib/soccer/teamSteStatsShared';

/** Decode raw Redis CAS payload (plain JSON or sharedCache gzip-json wrapper). */
function parseSoccerAfCacheRaw<T>(raw: string | null | undefined): T | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      (parsed as { encoding?: string }).encoding === 'gzip-json' &&
      typeof (parsed as { payload?: unknown }).payload === 'string'
    ) {
      const json = gunzipSync(
        Buffer.from((parsed as { payload: string }).payload, 'base64')
      ).toString('utf8');
      return JSON.parse(json) as T;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

const PREFIX = 'soccer:af:v1';
const PLAYER_LOGS_TTL = 60 * 60 * 24 * 400;
const ROSTER_TTL = 60 * 60 * 24 * 14;
const TEAMS_TTL = 60 * 60 * 24 * 30;
const WARMED_TTL = 60 * 60 * 24 * 400;
const NEXT_GAME_TTL = 60 * 60 * 6;
const INJURIES_TTL = 60 * 60 * 6;
/** Keep a longer last-good injuries snapshot so AF quota/empty responses don't blank the card. */
const INJURIES_LAST_GOOD_TTL = 60 * 60 * 24 * 7;
const STANDINGS_TTL = 60 * 60 * 6;
const TEAM_STATS_TTL = 60 * 60 * 24 * 120;
const TEAM_RESULTS_TTL = 60 * 60 * 24 * 120;
const LINEUPS_TTL = 60 * 60 * 24 * 120;
/** Opponent Breakdown / Team Matchup STE board (rebuilt from team-results). */
const STE_STATS_TTL = 60 * 60 * 12;
/** Defense VS Position (DVP) matrix from AF player logs. */
const DVP_MATRIX_TTL = 60 * 60 * 12;
/** ~3 domestic seasons of starts (plus a buffer for cups / MLS). */
const MAX_GAMES_PER_PLAYER = 200;
const MAX_TEAM_RESULTS = 120;

export function soccerAfPlayerLogsKey(playerId: string | number): string {
  return `${PREFIX}:logs:${String(playerId).trim()}`;
}

export function soccerAfRosterKey(leagueId: number, season: number): string {
  return `${PREFIX}:roster:${leagueId}:${season}`;
}

export function soccerAfTeamsKey(leagueId: number, season: number): string {
  return `${PREFIX}:teams:${leagueId}:${season}`;
}

export function soccerAfWarmedFixturesKey(leagueId: number, season: number): string {
  return `${PREFIX}:warmed:${leagueId}:${season}`;
}

export function soccerAfNextGameKey(teamId: number): string {
  return `${PREFIX}:next:${teamId}`;
}

export function soccerAfInjuriesKey(leagueId: number, season: number, teamId?: number): string {
  return teamId != null
    ? `${PREFIX}:injuries:${leagueId}:${season}:team:${teamId}`
    : `${PREFIX}:injuries:${leagueId}:${season}`;
}

export function soccerAfInjuriesLastGoodKey(leagueId: number, season: number, teamId?: number): string {
  return `${soccerAfInjuriesKey(leagueId, season, teamId)}:last-good`;
}

export function soccerAfStandingsKey(leagueId: number, season: number): string {
  return `${PREFIX}:standings:${leagueId}:${season}`;
}

export function soccerAfTeamFixtureStatsKey(fixtureId: number, teamId: number): string {
  return `${PREFIX}:teamstats:${fixtureId}:${teamId}`;
}

export function soccerAfTeamResultsKey(teamId: number): string {
  return `${PREFIX}:team-results:${teamId}`;
}

export function soccerAfFixtureLineupsKey(fixtureId: number): string {
  return `${PREFIX}:lineups:${fixtureId}`;
}

export function soccerAfSteStatsKey(leagueId: number, seasonYear: number, window: number): string {
  return `${PREFIX}:ste:${leagueId}:${seasonYear}:w${Math.max(0, Math.trunc(window))}`;
}

export async function readSoccerAfSteStats(
  leagueId: number,
  seasonYear: number,
  window: number
): Promise<SoccerSteStatsPayload | null> {
  const cached = await sharedCache.getJSON<SoccerSteStatsPayload>(
    soccerAfSteStatsKey(leagueId, seasonYear, window)
  );
  if (!cached?.metrics || !cached.forMetrics) return null;
  // Season boards must cover most of the league — never serve a half-empty cache
  // (e.g. 8/20 Prem teams) as "ready" while team-results are still catching up.
  if (Math.max(0, Math.trunc(window)) === 0) {
    const teamCount = Math.max(
      Number(cached.teamCount) || 0,
      Array.isArray(cached.teams) ? cached.teams.length : 0
    );
    const withGames = Array.isArray(cached.teams)
      ? cached.teams.filter((t) => Number(t?.games) > 0).length
      : Object.values(cached.games || {}).filter((n) => Number(n) > 0).length;
    if (teamCount >= 8 && withGames < Math.ceil(teamCount * 0.6)) return null;
  }
  return cached;
}

export async function writeSoccerAfSteStats(payload: SoccerSteStatsPayload): Promise<void> {
  await sharedCache.setJSON(
    soccerAfSteStatsKey(payload.leagueId, payload.year, payload.window),
    payload,
    STE_STATS_TTL
  );
}

export type SoccerAfDvpTimeframe = 'season' | 'last10' | 'last5';

export type SoccerAfDvpMatrixCache = {
  fetchedAt: string;
  leagueId: number;
  seasonYear: number;
  timeframe: SoccerAfDvpTimeframe;
  competitionName: string;
  competitionCountry: string | null;
  competitionLabel: string;
  opponentsSampled: number;
  opponents: string[];
  roles: Array<{ id: string; label: string }>;
  opponentRows: Array<{
    name: string;
    href: string | null;
    rowsByRole: Record<string, unknown[]>;
  }>;
  note?: string;
};

export function soccerAfDvpMatrixKey(
  leagueId: number,
  seasonYear: number,
  timeframe: SoccerAfDvpTimeframe
): string {
  // v3: coarse AF D/F roles dual-attribute to Fullback+CB / Winger+Striker boards.
  return `${PREFIX}:dvp:v3:${leagueId}:${seasonYear}:${timeframe}`;
}

export async function readSoccerAfDvpMatrix(
  leagueId: number,
  seasonYear: number,
  timeframe: SoccerAfDvpTimeframe
): Promise<SoccerAfDvpMatrixCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfDvpMatrixCache>(
    soccerAfDvpMatrixKey(leagueId, seasonYear, timeframe)
  );
  return cached && Array.isArray(cached.opponentRows) ? cached : null;
}

export async function writeSoccerAfDvpMatrix(payload: SoccerAfDvpMatrixCache): Promise<void> {
  await sharedCache.setJSON(
    soccerAfDvpMatrixKey(payload.leagueId, payload.seasonYear, payload.timeframe),
    payload,
    DVP_MATRIX_TTL
  );
}

function capGames(payload: SoccerAfPlayerLogsCache): SoccerAfPlayerLogsCache {
  if (payload.games.length <= MAX_GAMES_PER_PLAYER) return payload;
  const games = [...payload.games]
    .sort((a, b) => a.kickoffUnix - b.kickoffUnix)
    .slice(-MAX_GAMES_PER_PLAYER);
  return { ...payload, games };
}

export async function readSoccerAfPlayerLogs(playerId: string | number): Promise<SoccerAfPlayerLogsCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfPlayerLogsCache>(soccerAfPlayerLogsKey(playerId));
  return cached && typeof cached === 'object' && Array.isArray(cached.games) ? cached : null;
}

/** Keep positions aligned with the input IDs, including misses and invalid cache entries. */
export async function readSoccerAfPlayerLogsMany(ids: Array<string | number>) {
  const rows = await sharedCache.getJSONMany<SoccerAfPlayerLogsCache>(ids.map(soccerAfPlayerLogsKey));
  return rows.map((row) => row && Array.isArray(row.games) ? row : null);
}

export async function writeSoccerAfPlayerLogs(payload: SoccerAfPlayerLogsCache): Promise<void> {
  await sharedCache.setJSON(soccerAfPlayerLogsKey(payload.playerId), capGames(payload), PLAYER_LOGS_TTL);
}

export async function mergeSoccerAfPlayerLogs(
  playerId: string,
  playerName: string,
  photo: string | null,
  incoming: SoccerAfPlayerLogsCache['games']
): Promise<SoccerAfPlayerLogsCache> {
  const key = soccerAfPlayerLogsKey(playerId);
  const buildNext = (existing: SoccerAfPlayerLogsCache | null): SoccerAfPlayerLogsCache => {
    const byFixture = new Map<number, SoccerAfPlayerLogsCache['games'][number]>();
    for (const g of existing?.games ?? []) byFixture.set(g.fixtureId, g);
    for (const g of incoming) byFixture.set(g.fixtureId, g);
    return capGames({
      fetchedAt: new Date().toISOString(),
      playerId,
      playerName:
        preferFullSoccerPlayerName(playerName, existing?.playerName) ||
        playerName ||
        existing?.playerName ||
        playerName,
      photo: photo ?? existing?.photo ?? null,
      games: [...byFixture.values()].sort((a, b) => a.kickoffUnix - b.kickoffUnix),
    });
  };

  // CAS merge — concurrent warm/cron writers must not clobber each other's fixtures.
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const [raw] = await sharedCache.getRawManyStrict([key]);
    const existing = parseSoccerAfCacheRaw<SoccerAfPlayerLogsCache>(raw);
    const next = buildNext(
      existing && Array.isArray(existing.games)
        ? existing
        : {
            fetchedAt: new Date().toISOString(),
            playerId,
            playerName,
            photo,
            games: [],
          }
    );
    const [applied] = await sharedCache.casSetMany([
      { key, expectedRaw: raw, value: next, ttlSeconds: PLAYER_LOGS_TTL },
    ]);
    if (applied) return next;
  }

  const fallback = buildNext(await readSoccerAfPlayerLogs(playerId));
  await writeSoccerAfPlayerLogs(fallback);
  return fallback;
}

/**
 * Patch starter role codes onto existing game logs without wiping stats.
 * Used after formation+grid lineup mapping (LB/CB/RW/…).
 */
export async function patchSoccerAfPlayerGamePositions(
  patches: Array<{ playerId: string; fixtureId: number; position: string }>,
  onUnchangedLogs?: (playerId: string, games: SoccerAfPlayerLogsCache['games']) => void
): Promise<{ playersTouched: number; gamesPatched: number }> {
  const byPlayer = new Map<string, Map<number, string>>();
  for (const p of patches) {
    const playerId = String(p.playerId || '').trim();
    const position = String(p.position || '').trim();
    const fixtureId = Number(p.fixtureId);
    if (!playerId || !position || !Number.isFinite(fixtureId)) continue;
    const roles = byPlayer.get(playerId) ?? new Map<number, string>();
    if (!roles.has(fixtureId)) roles.set(fixtureId, position);
    byPlayer.set(playerId, roles);
  }

  let playersTouched = 0;
  let gamesPatched = 0;
  const players = [...byPlayer.entries()];
  const batchSize = 20;
  for (let i = 0; i < players.length; i += batchSize) {
    const batch = players.slice(i, i + batchSize);
    const logs = await readSoccerAfPlayerLogsMany(batch.map(([id]) => id));
    for (const [j, [playerId, roles]] of batch.entries()) {
      let cached = logs[j];
      if (!cached?.games.length) continue;
      const replacement = (g: SoccerAfPlayerLogsCache['games'][number]) => {
        const role = roles.get(g.fixtureId);
        if (!role) return null;
        const next = preferDetailedSoccerPosition(role, g.position);
        return next && next !== g.position ? next : null;
      };
      if (!cached.games.some(replacement)) {
        onUnchangedLogs?.(playerId, cached.games);
        continue;
      }
      // Use the batch only to skip unchanged players. Refresh any write candidate
      // in case ingestion updated their stats since the prefetch.
      cached = await readSoccerAfPlayerLogs(playerId);
      if (!cached?.games.length) continue;
      let changed = 0;
      const games = cached.games.map((g) => {
        const position = replacement(g);
        if (!position) return g;
        changed += 1;
        return { ...g, position };
      });
      if (!changed) continue;
      playersTouched += 1;
      gamesPatched += changed;
      await writeSoccerAfPlayerLogs({
        ...cached,
        fetchedAt: new Date().toISOString(),
        games,
      });
    }
  }
  return { playersTouched, gamesPatched };
}

export async function readSoccerAfRoster(leagueId: number, season: number): Promise<SoccerAfRosterCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfRosterCache>(soccerAfRosterKey(leagueId, season));
  return cached && Array.isArray(cached.players) ? cached : null;
}

export async function readSoccerAfRosters(leagueIds: number[], season: number) {
  const keys = leagueIds.map((id) => soccerAfRosterKey(id, season));
  const rows = await sharedCache.getJSONMany<SoccerAfRosterCache>(keys);
  return rows.map((row) => row && Array.isArray(row.players) ? row : null);
}

export async function writeSoccerAfRoster(payload: SoccerAfRosterCache): Promise<void> {
  await sharedCache.setJSON(soccerAfRosterKey(payload.leagueId, payload.season), payload, ROSTER_TTL);
}

export async function readSoccerAfTeams(leagueId: number, season: number): Promise<SoccerAfTeamsCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfTeamsCache>(soccerAfTeamsKey(leagueId, season));
  return cached && Array.isArray(cached.teams) ? cached : null;
}

export async function readSoccerAfTeamsMany(leagueIds: number[], season: number) {
  const keys = leagueIds.map((id) => soccerAfTeamsKey(id, season));
  const rows = await sharedCache.getJSONMany<SoccerAfTeamsCache>(keys);
  return rows.map((row) => row && Array.isArray(row.teams) ? row : null);
}

export async function writeSoccerAfTeams(payload: SoccerAfTeamsCache): Promise<void> {
  await sharedCache.setJSON(soccerAfTeamsKey(payload.leagueId, payload.season), payload, TEAMS_TTL);
}

export async function readSoccerAfWarmedFixtures(
  leagueId: number,
  season: number
): Promise<SoccerAfWarmedFixturesCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfWarmedFixturesCache>(soccerAfWarmedFixturesKey(leagueId, season));
  return cached && Array.isArray(cached.fixtureIds) ? cached : null;
}

export async function writeSoccerAfWarmedFixtures(payload: SoccerAfWarmedFixturesCache): Promise<void> {
  await sharedCache.setJSON(soccerAfWarmedFixturesKey(payload.leagueId, payload.season), payload, WARMED_TTL);
}

export async function readSoccerAfNextGame(teamId: number): Promise<SoccerAfNextGameCache | null> {
  return sharedCache.getJSON<SoccerAfNextGameCache>(soccerAfNextGameKey(teamId));
}

export async function readSoccerAfNextGameMany(
  teamIds: number[]
): Promise<Array<SoccerAfNextGameCache | null>> {
  return sharedCache.getJSONMany<SoccerAfNextGameCache>(teamIds.map(soccerAfNextGameKey));
}

export async function writeSoccerAfNextGame(payload: SoccerAfNextGameCache): Promise<void> {
  await sharedCache.setJSON(soccerAfNextGameKey(payload.teamId), payload, NEXT_GAME_TTL);
}

export async function readSoccerAfInjuries(
  leagueId: number,
  season: number,
  teamId?: number
): Promise<SoccerAfInjuriesCache | null> {
  const primary = await sharedCache.getJSON<SoccerAfInjuriesCache>(
    soccerAfInjuriesKey(leagueId, season, teamId)
  );
  if (primary && Array.isArray(primary.injuries) && primary.injuries.length > 0) return primary;
  const lastGood = await sharedCache.getJSON<SoccerAfInjuriesCache>(
    soccerAfInjuriesLastGoodKey(leagueId, season, teamId)
  );
  if (lastGood && Array.isArray(lastGood.injuries) && lastGood.injuries.length > 0) return lastGood;
  return primary ?? lastGood;
}

export async function writeSoccerAfInjuries(payload: SoccerAfInjuriesCache): Promise<void> {
  const key = soccerAfInjuriesKey(payload.leagueId, payload.season, payload.teamId);
  const hasRows = Array.isArray(payload.injuries) && payload.injuries.length > 0;
  // Never persist an empty AF response over a populated last-good snapshot.
  if (!hasRows) {
    const existing = await sharedCache.getJSON<SoccerAfInjuriesCache>(key);
    const lastGood = await sharedCache.getJSON<SoccerAfInjuriesCache>(
      soccerAfInjuriesLastGoodKey(payload.leagueId, payload.season, payload.teamId)
    );
    if ((existing?.injuries?.length ?? 0) > 0 || (lastGood?.injuries?.length ?? 0) > 0) {
      return;
    }
  }
  await sharedCache.setJSON(key, payload, INJURIES_TTL);
  if (hasRows) {
    await sharedCache.setJSON(
      soccerAfInjuriesLastGoodKey(payload.leagueId, payload.season, payload.teamId),
      payload,
      INJURIES_LAST_GOOD_TTL
    );
  }
}

export async function readSoccerAfStandings(
  leagueId: number,
  season: number
): Promise<SoccerAfStandingsCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfStandingsCache>(soccerAfStandingsKey(leagueId, season));
  return cached && Array.isArray(cached.teams) ? cached : null;
}

export async function writeSoccerAfStandings(payload: SoccerAfStandingsCache): Promise<void> {
  await sharedCache.setJSON(soccerAfStandingsKey(payload.leagueId, payload.season), payload, STANDINGS_TTL);
}

export async function writeSoccerAfTeamFixtureStats(payload: SoccerAfFixtureTeamStats): Promise<void> {
  await sharedCache.setJSON(
    soccerAfTeamFixtureStatsKey(payload.fixtureId, payload.teamId),
    payload,
    TEAM_STATS_TTL
  );
}

export async function readSoccerAfTeamFixtureStats(
  fixtureId: number,
  teamId: number
): Promise<SoccerAfFixtureTeamStats | null> {
  return sharedCache.getJSON<SoccerAfFixtureTeamStats>(soccerAfTeamFixtureStatsKey(fixtureId, teamId));
}

export async function readSoccerAfTeamResults(teamId: number): Promise<SoccerAfTeamResultsCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfTeamResultsCache>(soccerAfTeamResultsKey(teamId));
  return cached && Array.isArray(cached.matches) ? cached : null;
}

export async function readSoccerAfTeamResultsMany(ids: number[]) {
  const rows = await sharedCache.getJSONMany<SoccerAfTeamResultsCache>(ids.map(soccerAfTeamResultsKey));
  return rows.map((row) => row && Array.isArray(row.matches) ? row : null);
}

export async function writeSoccerAfTeamResults(payload: SoccerAfTeamResultsCache): Promise<void> {
  const matches = [...payload.matches]
    .sort((a, b) => b.kickoffUnix - a.kickoffUnix)
    .slice(0, MAX_TEAM_RESULTS);
  await sharedCache.setJSON(
    soccerAfTeamResultsKey(payload.teamId),
    { ...payload, matches },
    TEAM_RESULTS_TTL
  );
}

export async function readSoccerAfFixtureLineups(
  fixtureId: number
): Promise<SoccerAfFixtureLineupsCache | null> {
  return sharedCache.getJSON<SoccerAfFixtureLineupsCache>(soccerAfFixtureLineupsKey(fixtureId));
}

export async function writeSoccerAfFixtureLineups(payload: SoccerAfFixtureLineupsCache): Promise<void> {
  await sharedCache.setJSON(soccerAfFixtureLineupsKey(payload.fixtureId), payload, LINEUPS_TTL);
}

export async function mergeSoccerAfTeamResult(
  teamId: number,
  match: SoccerAfTeamResultMatch
): Promise<SoccerAfTeamResultsCache> {
  const key = soccerAfTeamResultsKey(teamId);
  const buildNext = (existing: SoccerAfTeamResultsCache | null): SoccerAfTeamResultsCache => {
    const byId = new Map<number, SoccerAfTeamResultMatch>();
    for (const row of existing?.matches ?? []) byId.set(row.fixtureId, row);
    const prev = byId.get(match.fixtureId);
    const incomingStatCount =
      Object.keys(match.homeStats || {}).length + Object.keys(match.awayStats || {}).length;
    const prevStatCount =
      Object.keys(prev?.homeStats || {}).length + Object.keys(prev?.awayStats || {}).length;
    // Prefer the write that carries team stats when racing H2H (stat-less) vs STE warm.
    // Never let a stat-less write erase richer home/away stats for the same fixture.
    if (!prev) {
      byId.set(match.fixtureId, match);
    } else if (incomingStatCount > prevStatCount) {
      byId.set(match.fixtureId, match);
    } else if (incomingStatCount === prevStatCount) {
      byId.set(match.fixtureId, { ...prev, ...match, homeStats: match.homeStats, awayStats: match.awayStats });
    } else {
      byId.set(match.fixtureId, {
        ...match,
        homeStats: prev.homeStats,
        awayStats: prev.awayStats,
      });
    }
    return {
      fetchedAt: new Date().toISOString(),
      teamId,
      matches: [...byId.values()].sort((a, b) => b.kickoffUnix - a.kickoffUnix).slice(0, MAX_TEAM_RESULTS),
    };
  };

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const [raw] = await sharedCache.getRawManyStrict([key]);
    const existing = parseSoccerAfCacheRaw<SoccerAfTeamResultsCache>(raw);
    const next = buildNext(
      existing && Array.isArray(existing.matches) ? existing : null
    );
    const [applied] = await sharedCache.casSetMany([
      { key, expectedRaw: raw, value: next, ttlSeconds: TEAM_RESULTS_TTL },
    ]);
    if (applied) return next;
  }

  // Last resort if the key keeps changing under parallel warmers.
  const fallback = buildNext(await readSoccerAfTeamResults(teamId));
  await writeSoccerAfTeamResults(fallback);
  return fallback;
}
