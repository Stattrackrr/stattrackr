/**
 * Shared soccer AF game-log cache for props prefetch + dashboard chart paint.
 * Prefetch and SoccerPlayerPropsTestCard join the same in-flight request and both
 * write memory + localStorage so the chart never waits on a duplicate cold miss.
 */
import type { PlayerMatchStats } from '@/lib/soccerPlayerStatsScrape';
import { isAfPlayerId } from '@/lib/soccer/clubIds';
import { soccerClubChartHistoryYears } from '@/lib/soccer/clubLeagues';
import { preferFullSoccerPlayerName } from '@/lib/soccer/playerDisplayName';

/** Bump when match-row shape / history window changes (v3: drop 0-minute DNPs). */
// v4: invalidate thin logs after CAS merge + force rewarm of history.
export const SOCCER_PLAYER_LOGS_CACHE_PREFIX = 'soccerPlayerLogsCache:v4';
export const SOCCER_PLAYER_LOGS_CACHE_TTL_MS = 1000 * 60 * 60 * 6;

export type SoccerPlayerLogsCacheEntry = {
  createdAt: number;
  years: number[];
  matches: PlayerMatchStats[];
  /** Full AF display name when the logs API provides one. */
  playerName?: string | null;
};

export type SoccerPlayerLogsLoadResult = {
  matches: PlayerMatchStats[];
  playerName: string | null;
};

type MemoryStore = {
  entries: Map<string, SoccerPlayerLogsCacheEntry>;
  inflight: Map<string, Promise<SoccerPlayerLogsLoadResult>>;
};

function store(): MemoryStore {
  const g = globalThis as typeof globalThis & { __soccerPlayerLogsClient?: MemoryStore };
  if (!g.__soccerPlayerLogsClient) {
    g.__soccerPlayerLogsClient = { entries: new Map(), inflight: new Map() };
  }
  return g.__soccerPlayerLogsClient;
}

function historyYears(): number[] {
  return soccerClubChartHistoryYears();
}

export function soccerPlayerLogsCacheKey(playerId: string): string {
  return `${SOCCER_PLAYER_LOGS_CACHE_PREFIX}:${playerId}:${historyYears().join(',')}`;
}

function yearsMatch(years: unknown): boolean {
  return Array.isArray(years) && years.join(',') === historyYears().join(',');
}

function isFresh(createdAt: unknown): boolean {
  return Number.isFinite(createdAt) && Date.now() - Number(createdAt) <= SOCCER_PLAYER_LOGS_CACHE_TTL_MS;
}

function logsUrl(playerId: string): string {
  // `v=` tracks CACHE_PREFIX so browser/CDN HTTP caches don't keep stale payloads.
  return `/api/soccer/af/player-game-logs?playerId=${encodeURIComponent(playerId)}&years=${historyYears().join(',')}&limit=0&v=3`;
}

/** Soft-read: memory first, then localStorage. Stale entries still usable for instant paint. */
export function readSoccerPlayerLogsCache(playerId: string): {
  matches: PlayerMatchStats[];
  fresh: boolean;
  playerName: string | null;
} | null {
  const id = String(playerId || '').trim();
  if (!isAfPlayerId(id)) return null;
  const key = soccerPlayerLogsCacheKey(id);
  const mem = store().entries.get(key);
  if (mem && yearsMatch(mem.years) && Array.isArray(mem.matches)) {
    return {
      matches: mem.matches,
      fresh: isFresh(mem.createdAt),
      playerName: mem.playerName || null,
    };
  }
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SoccerPlayerLogsCacheEntry;
    if (!yearsMatch(parsed.years) || !Array.isArray(parsed.matches)) return null;
    store().entries.set(key, parsed);
    return {
      matches: parsed.matches,
      fresh: isFresh(parsed.createdAt),
      playerName: parsed.playerName || null,
    };
  } catch {
    return null;
  }
}

export function writeSoccerPlayerLogsCache(
  playerId: string,
  matches: PlayerMatchStats[],
  playerName?: string | null
): void {
  const id = String(playerId || '').trim();
  if (!isAfPlayerId(id) || !Array.isArray(matches)) return;
  const key = soccerPlayerLogsCacheKey(id);
  const prev = store().entries.get(key);
  const entry: SoccerPlayerLogsCacheEntry = {
    createdAt: Date.now(),
    years: historyYears(),
    matches,
    playerName:
      preferFullSoccerPlayerName(playerName, prev?.playerName) || null,
  };
  store().entries.set(key, entry);
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(entry));
  } catch {
    /* quota */
  }
}

/** Network load with in-flight dedupe. Uses cache:'default' so CDN HITs are reused. */
export function loadSoccerPlayerLogs(playerId: string): Promise<SoccerPlayerLogsLoadResult> {
  const id = String(playerId || '').trim();
  if (!isAfPlayerId(id)) return Promise.resolve({ matches: [], playerName: null });
  const key = soccerPlayerLogsCacheKey(id);
  const cached = readSoccerPlayerLogsCache(id);
  if (cached?.fresh) {
    return Promise.resolve({ matches: cached.matches, playerName: cached.playerName });
  }

  const existing = store().inflight.get(key);
  if (existing) return existing;

  const pending = fetch(logsUrl(id), { cache: 'default' })
    .then(async (res) => {
      if (!res.ok) throw new Error(`logs ${res.status}`);
      const data = await res.json();
      const matches = Array.isArray(data.matches) ? (data.matches as PlayerMatchStats[]) : [];
      const playerName = String(data?.player || '').trim() || null;
      writeSoccerPlayerLogsCache(id, matches, playerName);
      return { matches, playerName };
    })
    .finally(() => {
      store().inflight.delete(key);
    });

  store().inflight.set(key, pending);
  return pending;
}

/** Fire-and-forget warm from props click — same promise the dashboard awaits. */
export function prefetchSoccerPlayerLogs(playerId: string): void {
  void loadSoccerPlayerLogs(playerId).catch(() => {});
}
