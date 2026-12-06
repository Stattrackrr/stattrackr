import sharedCache from '@/lib/sharedCache';
import { currentXgstatsSeasonYear } from '@/lib/soccer/xgstats/leagues';
import type { XgstatsShot } from '@/lib/soccer/xgstats/types';

/** v3: full-squad indexes + AF/odds team aliases + cross-league club resolve. */
const PREFIX = 'soccer:xgstats:v3';
const PLAYER_TTL = 60 * 60 * 12;
const LEAGUE_INDEX_TTL = 60 * 60 * 24;
const DEFENSE_TTL = 60 * 60 * 6;

export type XgstatsPlayerShotsCache = {
  fetchedAt: number;
  playerId: string;
  slug: string;
  url: string;
  playerName: string | null;
  shots: XgstatsShot[];
};

export type XgstatsLeagueIndexCache = {
  fetchedAt: number;
  leagueSlug: string;
  players: Array<{ id: string; slug: string; href: string; nameHint: string }>;
  teams: Array<{ slug: string; href: string }>;
};

export type XgstatsDefenseCache = {
  fetchedAt: number;
  team: string;
  leagueSlug: string;
  /** Season year these ranks/shots were built for (current campaign only). */
  seasonYear: number;
  shots: XgstatsShot[];
  shooterCount: number;
  teamsCompared: number;
  /** Per-zone league ranks for this team (1 = toughest / fewest allowed). */
  ranks: Array<{
    zone: string;
    rank: number | null;
    teamsCompared: number;
    attempts: number;
    sot: number;
    goals: number;
    xgSum: number;
    share: number;
    goalsPct: number;
  }>;
  /** Per-situation league ranks (1 = toughest / fewest shots allowed). */
  situationRanks?: Array<{
    type: string;
    rank: number | null;
    teamsCompared: number;
    attempts: number;
    leagueAvg?: number | null;
  }>;
};

export function xgstatsPlayerShotsKey(playerId: string): string {
  return `${PREFIX}:player:${String(playerId).trim()}`;
}

export function xgstatsLeagueIndexKey(leagueSlug: string): string {
  return `${PREFIX}:league-index:${String(leagueSlug).trim()}`;
}

export function xgstatsDefenseKey(
  leagueSlug: string,
  teamNorm: string,
  seasonYear: number = currentXgstatsSeasonYear()
): string {
  return `${PREFIX}:defense:${String(leagueSlug).trim()}:${seasonYear}:${String(teamNorm).trim()}`;
}

export async function readXgstatsPlayerShots(playerId: string): Promise<XgstatsPlayerShotsCache | null> {
  const cached = await sharedCache.getJSON<XgstatsPlayerShotsCache>(xgstatsPlayerShotsKey(playerId));
  return cached && Array.isArray(cached.shots) ? cached : null;
}

export async function writeXgstatsPlayerShots(payload: XgstatsPlayerShotsCache): Promise<void> {
  await sharedCache.setJSON(xgstatsPlayerShotsKey(payload.playerId), payload, PLAYER_TTL);
}

export async function readXgstatsLeagueIndex(leagueSlug: string): Promise<XgstatsLeagueIndexCache | null> {
  const cached = await sharedCache.getJSON<XgstatsLeagueIndexCache>(xgstatsLeagueIndexKey(leagueSlug));
  return cached && Array.isArray(cached.players) ? cached : null;
}

export async function writeXgstatsLeagueIndex(payload: XgstatsLeagueIndexCache): Promise<void> {
  await sharedCache.setJSON(xgstatsLeagueIndexKey(payload.leagueSlug), payload, LEAGUE_INDEX_TTL);
}

export async function readXgstatsDefense(
  leagueSlug: string,
  teamNorm: string,
  seasonYear: number = currentXgstatsSeasonYear()
): Promise<XgstatsDefenseCache | null> {
  const cached = await sharedCache.getJSON<XgstatsDefenseCache>(
    xgstatsDefenseKey(leagueSlug, teamNorm, seasonYear)
  );
  if (!cached || !Array.isArray(cached.shots)) return null;
  if (cached.seasonYear != null && cached.seasonYear !== seasonYear) return null;
  return cached;
}

export async function writeXgstatsDefense(payload: XgstatsDefenseCache): Promise<void> {
  await sharedCache.setJSON(
    xgstatsDefenseKey(payload.leagueSlug, payload.team, payload.seasonYear),
    payload,
    DEFENSE_TTL
  );
}
