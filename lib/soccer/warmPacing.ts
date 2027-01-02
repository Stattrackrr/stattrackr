/**
 * What the API-Football warm can leave for a later run. Refetching every squad, next game and
 * stat-less fixture every 15 minutes pushed each run past the 300s function limit.
 */

import sharedCache from '@/lib/sharedCache';
import type { SoccerAfNextGameCache } from '@/lib/soccer/clubTypes';

const PREFIX = 'soccer:af:v1';
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** Squads change a few times a week; results and lineups update rosters in between. */
const SQUADS_TTL_SECONDS = 6 * 60 * 60;
/** Leagues whose squads may refresh in one run, so they never all fall due together. */
export const MAX_SQUAD_LEAGUES_PER_RUN = 1;

const EMPTY_FIXTURES_TTL_SECONDS = 400 * 24 * 60 * 60;
/** Player stats can lag full time, so recent fixtures are retried on every run. */
const EMPTY_RECENT_MS = 48 * HOUR_MS;
const EMPTY_RETRY_MS = 24 * HOUR_MS;

export const isPastDeadline = (deadlineAt?: number | null) =>
  deadlineAt != null && Date.now() >= deadlineAt;

const squadsKey = (leagueId: number, season: number) => `${PREFIX}:squads-fresh:${leagueId}:${season}`;

export async function squadsAreFresh(leagueId: number, season: number): Promise<boolean> {
  return Boolean(await sharedCache.getJSON(squadsKey(leagueId, season)));
}

export async function markSquadsFresh(leagueId: number, season: number): Promise<void> {
  await sharedCache.setJSON(squadsKey(leagueId, season), { at: Date.now() }, SQUADS_TTL_SECONDS);
}

/** Due once the saved game has kicked off, else every 45-75 minutes (spread by team). */
export function nextGameIsDue(
  teamId: number,
  cached: SoccerAfNextGameCache | null | undefined,
  now = Date.now()
): boolean {
  const fetchedAt = Date.parse(String(cached?.fetchedAt ?? ''));
  if (!cached || !Number.isFinite(fetchedAt)) return true;
  if (cached.fixture && cached.fixture.kickoffUnix * 1000 <= now) return true;
  return now - fetchedAt >= (43 + (teamId % 3) * 15) * MINUTE_MS;
}

/** Fixture id -> when it last came back without player stats. */
export type EmptyFixtures = Record<string, number>;

const emptyFixturesKey = (leagueId: number, season: number) =>
  `${PREFIX}:empty-fixtures:${leagueId}:${season}`;

export async function readEmptyFixtures(leagueId: number, season: number): Promise<EmptyFixtures> {
  return (await sharedCache.getJSON<EmptyFixtures>(emptyFixturesKey(leagueId, season))) ?? {};
}

export async function writeEmptyFixtures(
  leagueId: number,
  season: number,
  empty: EmptyFixtures
): Promise<void> {
  await sharedCache.setJSON(emptyFixturesKey(leagueId, season), empty, EMPTY_FIXTURES_TTL_SECONDS);
}

/** False while an older fixture that had no player stats waits for its daily retry. */
export function fixtureIsDue(
  fixture: { id: number; timestamp: number },
  empty: EmptyFixtures,
  now = Date.now()
): boolean {
  const triedAt = empty[fixture.id];
  if (!triedAt) return true;
  if (now - (fixture.timestamp || 0) * 1000 < EMPTY_RECENT_MS) return true;
  return now - triedAt >= EMPTY_RETRY_MS;
}
