/**
 * Redis cache for soccer odds-api.net player props (soccer:oddsnet:v1:*).
 * Board is a lightweight event-id index — full props live on per-game keys
 * (a full 48h board exceeds Upstash's ~8MB SET limit).
 */

import sharedCache from '@/lib/sharedCache';
import type { SoccerOddsNetGame } from '@/lib/soccer/oddsApiNet';

const PREFIX = 'soccer:oddsnet:v1';
const BOARD_KEY = `${PREFIX}:board`;
const GAME_TTL = 60 * 60 * 60; // 60h — covers 48h window + buffer
const BOARD_TTL = GAME_TTL;

export type SoccerOddsNetBoardIndex = {
  fetchedAt: string;
  nextUpdate: string;
  eventIds: string[];
  /** Lightweight matchup cards for debugging / listings (no playerProps). */
  summaries: Array<{
    eventId: string;
    leagueKey: string;
    homeTeam: string;
    awayTeam: string;
    commenceTime: string;
    tipMs: number;
  }>;
  requests?: number;
  listed?: number;
  snapped?: number;
  reused?: number;
};

/** Hydrated board used by API readers. */
export type SoccerOddsNetBoard = {
  fetchedAt: string;
  nextUpdate: string;
  games: SoccerOddsNetGame[];
  requests?: number;
  listed?: number;
  snapped?: number;
  reused?: number;
};

export function soccerOddsNetGameKey(eventId: string): string {
  return `${PREFIX}:game:${String(eventId).trim()}`;
}

export async function readSoccerOddsNetGame(eventId: string): Promise<SoccerOddsNetGame | null> {
  const cached = await sharedCache.getJSON<SoccerOddsNetGame>(soccerOddsNetGameKey(eventId));
  return cached && cached.eventId ? cached : null;
}

export async function writeSoccerOddsNetGame(game: SoccerOddsNetGame): Promise<void> {
  // skipMemory: warm verifies via Redis GET; don't hide a failed Upstash SET behind process RAM.
  await sharedCache.setJSON(soccerOddsNetGameKey(game.eventId), game, GAME_TTL, { skipMemory: true });
}

export async function writeSoccerOddsNetBoardIndex(
  index: SoccerOddsNetBoardIndex
): Promise<void> {
  await sharedCache.setJSON(BOARD_KEY, index, BOARD_TTL);
}

export async function readSoccerOddsNetBoardIndex(): Promise<SoccerOddsNetBoardIndex | null> {
  const cached = await sharedCache.getJSON<SoccerOddsNetBoardIndex | SoccerOddsNetBoard>(BOARD_KEY);
  if (!cached || typeof cached !== 'object') return null;
  // New shape
  if (Array.isArray((cached as SoccerOddsNetBoardIndex).eventIds)) {
    return cached as SoccerOddsNetBoardIndex;
  }
  // Legacy full-board shape (may exist briefly in memory-only)
  const legacy = cached as SoccerOddsNetBoard;
  if (Array.isArray(legacy.games)) {
    return {
      fetchedAt: legacy.fetchedAt,
      nextUpdate: legacy.nextUpdate,
      eventIds: legacy.games.map((g) => g.eventId).filter(Boolean),
      summaries: legacy.games.map((g) => ({
        eventId: g.eventId,
        leagueKey: g.leagueKey,
        homeTeam: g.homeTeam,
        awayTeam: g.awayTeam,
        commenceTime: g.commenceTime,
        tipMs: g.tipMs,
      })),
      requests: legacy.requests,
      listed: legacy.listed,
      snapped: legacy.snapped,
      reused: legacy.reused,
    };
  }
  return null;
}

export async function readSoccerOddsNetBoard(): Promise<SoccerOddsNetBoard | null> {
  const index = await readSoccerOddsNetBoardIndex();
  if (!index?.eventIds?.length) {
    if (!index) return null;
    return {
      fetchedAt: index.fetchedAt,
      nextUpdate: index.nextUpdate,
      games: [],
      requests: index.requests,
      listed: index.listed,
      snapped: index.snapped,
      reused: index.reused,
    };
  }

  const rows = await sharedCache.getJSONMany<SoccerOddsNetGame>(
    index.eventIds.map(soccerOddsNetGameKey)
  );
  const games = rows.filter((g): g is SoccerOddsNetGame => Boolean(g?.eventId));
  games.sort((a, b) => a.tipMs - b.tipMs);

  return {
    fetchedAt: index.fetchedAt,
    nextUpdate: index.nextUpdate,
    games,
    requests: index.requests,
    listed: index.listed,
    snapped: index.snapped,
    reused: index.reused,
  };
}

/** @deprecated use writeSoccerOddsNetBoardIndex — kept name for warm callers. */
export async function writeSoccerOddsNetBoard(board: SoccerOddsNetBoard): Promise<void> {
  await writeSoccerOddsNetBoardIndex({
    fetchedAt: board.fetchedAt,
    nextUpdate: board.nextUpdate,
    eventIds: board.games.map((g) => g.eventId).filter(Boolean),
    summaries: board.games.map((g) => ({
      eventId: g.eventId,
      leagueKey: g.leagueKey,
      homeTeam: g.homeTeam,
      awayTeam: g.awayTeam,
      commenceTime: g.commenceTime,
      tipMs: g.tipMs,
    })),
    requests: board.requests,
    listed: board.listed,
    snapped: board.snapped,
    reused: board.reused,
  });
}
