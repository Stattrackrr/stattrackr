/**
 * Warm soccer odds-api.net player props for the 12 domestics + cup/UEFA boards (next 48h, ~every 20m).
 */

import {
  fetchSoccerOddsNetSnapshot,
  listSoccerOddsNetEvents,
  soccerOddsNetLeagueEntries,
  SOCCER_ODDS_NET_MIN_FRESH_MS,
  type SoccerOddsNetEvent,
  type SoccerOddsNetGame,
} from '@/lib/soccer/oddsApiNet';
import {
  readSoccerOddsNetGame,
  writeSoccerOddsNetBoard,
  writeSoccerOddsNetGame,
  type SoccerOddsNetBoard,
} from '@/lib/soccer/oddsNetCache';
import { appendSoccerOddsNetLineMovement } from '@/lib/soccer/oddsNetLineMovement';

export type SoccerOddsNetWarmResult = {
  ok: boolean;
  fetchedAt: string;
  nextUpdate: string;
  listed: number;
  snapped: number;
  reused: number;
  requests: number;
  games: number;
  persistedGames?: number;
  redisMisses?: number;
  lineMoves: number;
  leagues: Array<{ key: string; listed: number; error?: string }>;
  error?: string;
};

function isFresh(game: SoccerOddsNetGame | null, nowMs: number): boolean {
  if (!game?.fetchedAt) return false;
  const t = Date.parse(game.fetchedAt);
  return Number.isFinite(t) && nowMs - t < SOCCER_ODDS_NET_MIN_FRESH_MS;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]!);
    }
  }
  const n = Math.max(1, Math.min(limit, items.length || 1));
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

export async function warmSoccerOddsNet(opts?: {
  /** Force re-fetch even if fresh. */
  force?: boolean;
}): Promise<SoccerOddsNetWarmResult> {
  const nowMs = Date.now();
  const fetchedAt = new Date(nowMs).toISOString();
  const nextUpdate = new Date(nowMs + 20 * 60 * 1000).toISOString();
  const force = Boolean(opts?.force);

  if (!String(process.env.ODDS_API_NET_KEY || process.env.ODDS_API_NET || '').trim()) {
    return {
      ok: false,
      fetchedAt,
      nextUpdate,
      listed: 0,
      snapped: 0,
      reused: 0,
      requests: 0,
      games: 0,
      lineMoves: 0,
      leagues: [],
      error: 'ODDS_API_NET_KEY missing',
    };
  }

  let requests = 0;
  let listed = 0;
  let snapped = 0;
  let reused = 0;
  let lineMoves = 0;
  const leagueRows: SoccerOddsNetWarmResult['leagues'] = [];
  const allEvents: SoccerOddsNetEvent[] = [];

  for (const league of soccerOddsNetLeagueEntries()) {
    try {
      const { events, requests: req } = await listSoccerOddsNetEvents(league.key, nowMs);
      requests += req;
      listed += events.length;
      leagueRows.push({ key: league.key, listed: events.length });
      allEvents.push(...events);
    } catch (err) {
      leagueRows.push({
        key: league.key,
        listed: 0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const byId = new Map<string, SoccerOddsNetEvent>();
  for (const ev of allEvents) byId.set(ev.eventId, ev);
  const unique = [...byId.values()].sort((a, b) => a.tipMs - b.tipMs);

  const games: SoccerOddsNetGame[] = [];

  // Fetch snapshots with light concurrency, then persist sequentially so Upstash
  // doesn't drop SETs to process-memory (which vanish when the warm process exits).
  const results = await mapLimit(unique, 2, async (ev) => {
    const prev = await readSoccerOddsNetGame(ev.eventId);
    if (!force && isFresh(prev, nowMs) && prev) {
      return {
        kind: 'reuse' as const,
        game: {
          ...prev,
          ...ev,
          playerProps: prev.playerProps,
          bookTimes: prev.bookTimes,
          fetchedAt: prev.fetchedAt,
        },
      };
    }
    const { game, requests: req } = await fetchSoccerOddsNetSnapshot(ev);
    return { kind: 'snap' as const, game, req };
  });

  let redisMisses = 0;
  for (const r of results) {
    if (r.kind === 'reuse') {
      reused += 1;
      games.push(r.game);
      continue;
    }
    requests += r.req;
    if (!r.game) continue;
    snapped += 1;

    let persisted = false;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      await writeSoccerOddsNetGame(r.game);
      const verified = await readSoccerOddsNetGame(r.game.eventId);
      if (verified?.eventId === r.game.eventId) {
        persisted = true;
        break;
      }
      await new Promise((res) => setTimeout(res, 250 * attempt));
    }
    if (!persisted) {
      redisMisses += 1;
      console.warn(`[soccer oddsnet warm] Redis miss for ${r.game.eventId} ${r.game.homeTeam} vs ${r.game.awayTeam}`);
    }

    try {
      lineMoves += await appendSoccerOddsNetLineMovement(r.game);
    } catch {
      /* non-fatal */
    }
    games.push(r.game);
  }
  if (redisMisses) {
    console.warn(`[soccer oddsnet warm] ${redisMisses}/${snapped} games failed Redis persist`);
  }

  const board: SoccerOddsNetBoard = {
    fetchedAt,
    nextUpdate,
    games,
    requests,
    listed,
    snapped,
    reused,
  };
  await writeSoccerOddsNetBoard(board);

  // Confirm index + at least one game are readable from Redis (cross-process).
  const persistedGames = games.length - redisMisses;
  const ok = persistedGames > 0 && redisMisses < snapped;

  return {
    ok,
    fetchedAt,
    nextUpdate,
    listed,
    snapped,
    reused,
    requests,
    games: games.length,
    persistedGames,
    redisMisses,
    lineMoves,
    leagues: leagueRows,
    error: ok ? undefined : `Redis persist failed for ${redisMisses}/${snapped} games`,
  };
}
