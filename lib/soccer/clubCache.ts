/**
 * Redis cache for API-Football club soccer (soccer:af:v1:*).
 * Separate from Soccerway soccer:* keys and World Cup international_*.
 */

import sharedCache from '@/lib/sharedCache';
import type {
  SoccerAfInjuriesCache,
  SoccerAfNextGameCache,
  SoccerAfPlayerLogsCache,
  SoccerAfRosterCache,
  SoccerAfTeamsCache,
  SoccerAfWarmedFixturesCache,
  SoccerAfFixtureTeamStats,
} from '@/lib/soccer/clubTypes';

const PREFIX = 'soccer:af:v1';
const PLAYER_LOGS_TTL = 60 * 60 * 24 * 400;
const ROSTER_TTL = 60 * 60 * 24 * 14;
const TEAMS_TTL = 60 * 60 * 24 * 30;
const WARMED_TTL = 60 * 60 * 24 * 400;
const NEXT_GAME_TTL = 60 * 60 * 6;
const INJURIES_TTL = 60 * 60 * 6;
const TEAM_STATS_TTL = 60 * 60 * 24 * 120;
const MAX_GAMES_PER_PLAYER = 120;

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

export function soccerAfTeamFixtureStatsKey(fixtureId: number, teamId: number): string {
  return `${PREFIX}:teamstats:${fixtureId}:${teamId}`;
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

export async function writeSoccerAfPlayerLogs(payload: SoccerAfPlayerLogsCache): Promise<void> {
  await sharedCache.setJSON(soccerAfPlayerLogsKey(payload.playerId), capGames(payload), PLAYER_LOGS_TTL);
}

export async function mergeSoccerAfPlayerLogs(
  playerId: string,
  playerName: string,
  photo: string | null,
  incoming: SoccerAfPlayerLogsCache['games']
): Promise<SoccerAfPlayerLogsCache> {
  const existing = (await readSoccerAfPlayerLogs(playerId)) ?? {
    fetchedAt: new Date().toISOString(),
    playerId,
    playerName,
    photo,
    games: [],
  };
  const byFixture = new Map<number, (typeof incoming)[number]>();
  for (const g of existing.games) byFixture.set(g.fixtureId, g);
  for (const g of incoming) byFixture.set(g.fixtureId, g);
  const next: SoccerAfPlayerLogsCache = {
    fetchedAt: new Date().toISOString(),
    playerId,
    playerName: playerName || existing.playerName,
    photo: photo ?? existing.photo,
    games: [...byFixture.values()].sort((a, b) => a.kickoffUnix - b.kickoffUnix),
  };
  await writeSoccerAfPlayerLogs(next);
  return next;
}

export async function readSoccerAfRoster(leagueId: number, season: number): Promise<SoccerAfRosterCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfRosterCache>(soccerAfRosterKey(leagueId, season));
  return cached && Array.isArray(cached.players) ? cached : null;
}

export async function writeSoccerAfRoster(payload: SoccerAfRosterCache): Promise<void> {
  await sharedCache.setJSON(soccerAfRosterKey(payload.leagueId, payload.season), payload, ROSTER_TTL);
}

export async function readSoccerAfTeams(leagueId: number, season: number): Promise<SoccerAfTeamsCache | null> {
  const cached = await sharedCache.getJSON<SoccerAfTeamsCache>(soccerAfTeamsKey(leagueId, season));
  return cached && Array.isArray(cached.teams) ? cached : null;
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

export async function writeSoccerAfNextGame(payload: SoccerAfNextGameCache): Promise<void> {
  await sharedCache.setJSON(soccerAfNextGameKey(payload.teamId), payload, NEXT_GAME_TTL);
}

export async function readSoccerAfInjuries(
  leagueId: number,
  season: number,
  teamId?: number
): Promise<SoccerAfInjuriesCache | null> {
  return sharedCache.getJSON<SoccerAfInjuriesCache>(soccerAfInjuriesKey(leagueId, season, teamId));
}

export async function writeSoccerAfInjuries(payload: SoccerAfInjuriesCache): Promise<void> {
  await sharedCache.setJSON(
    soccerAfInjuriesKey(payload.leagueId, payload.season, payload.teamId),
    payload,
    INJURIES_TTL
  );
}

export async function writeSoccerAfTeamFixtureStats(payload: SoccerAfFixtureTeamStats): Promise<void> {
  await sharedCache.setJSON(
    soccerAfTeamFixtureStatsKey(payload.fixtureId, payload.teamId),
    payload,
    TEAM_STATS_TTL
  );
}
