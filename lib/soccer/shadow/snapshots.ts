/**
 * Append-only AU shots/SOT quote snapshots for soccer shadow CLV.
 * Sourced from the existing oddsnet board (fetch time = board game.fetchedAt).
 */

import { SOCCER_SHOT_MARKETS, type SoccerShotMarket } from '@/lib/aiPicks/soccer/leagues';
import { oddsStringToDecimal } from '@/lib/currencyUtils';
import { readSoccerOddsNetBoard } from '@/lib/soccer/oddsNetCache';
import type { SoccerOddsNetGame } from '@/lib/soccer/oddsApiNet';
import sharedCache from '@/lib/sharedCache';

const PREFIX = 'soccer:shadow:quotes:v1';
const INDEX_KEY = `${PREFIX}:index`;
const TTL = 7 * 24 * 60 * 60;

export type SoccerShadowQuote = {
  capturedAt: string;
  leagueKey: string;
  eventId: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  player: string;
  market: SoccerShotMarket;
  line: number;
  side: 'over' | 'under';
  price: number;
  book: string;
  oneWay: boolean;
};

export type SoccerShadowSnapSummary = {
  games: number;
  quotes: number;
  /** Same book/side/line/price as the last stored row — not re-appended. */
  skippedUnchanged: number;
  oneWay: number;
  twoWay: number;
  byLeague: Record<string, { games: number; quotes: number }>;
  boardFetchedAt: string | null;
  errors: string[];
};

function bucketKey(eventId: string, market: string, player: string): string {
  return `${PREFIX}:${eventId}:${market}:${player.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function parsePrice(raw: string | undefined): number | null {
  if (!raw || raw === 'N/A') return null;
  const d = oddsStringToDecimal(raw);
  return d != null && d > 1 ? d : null;
}

function quotesFromGame(game: SoccerOddsNetGame, leagueFilter: Set<string> | null): SoccerShadowQuote[] {
  if (leagueFilter && !leagueFilter.has(game.leagueKey)) return [];
  const capturedAt = game.fetchedAt || new Date().toISOString();
  const out: SoccerShadowQuote[] = [];
  for (const [book, players] of Object.entries(game.playerProps || {})) {
    for (const [player, stats] of Object.entries(players || {})) {
      for (const market of SOCCER_SHOT_MARKETS) {
        const entries = stats?.[market] ?? [];
        for (const e of entries) {
          const lineNum = Number(e.line);
          if (!Number.isFinite(lineNum)) continue;
          const over = parsePrice(e.over);
          const under = parsePrice(e.under);
          const oneWay = Boolean(e.milestone) || (over != null && under == null);
          if (over != null) {
            out.push({
              capturedAt,
              leagueKey: game.leagueKey,
              eventId: game.eventId,
              homeTeam: game.homeTeam,
              awayTeam: game.awayTeam,
              commenceTime: game.commenceTime,
              player,
              market,
              line: oneWay && e.milestone ? lineNum : lineNum,
              side: 'over',
              price: over,
              book,
              oneWay,
            });
          }
          if (under != null && !oneWay) {
            out.push({
              capturedAt,
              leagueKey: game.leagueKey,
              eventId: game.eventId,
              homeTeam: game.homeTeam,
              awayTeam: game.awayTeam,
              commenceTime: game.commenceTime,
              player,
              market,
              line: lineNum,
              side: 'under',
              price: under,
              book,
              oneWay: false,
            });
          }
        }
      }
    }
  }
  return out;
}

/** Append current board quotes; identical rows in the same minute are skipped by key+payload hash. */
export async function appendSoccerShadowSnapshots(opts: {
  leagueKeys?: string[];
}): Promise<SoccerShadowSnapSummary> {
  const summary: SoccerShadowSnapSummary = {
    games: 0,
    quotes: 0,
    skippedUnchanged: 0,
    oneWay: 0,
    twoWay: 0,
    byLeague: {},
    boardFetchedAt: null,
    errors: [],
  };
  const board = await readSoccerOddsNetBoard();
  if (!board?.games?.length) {
    summary.errors.push('no oddsnet board');
    return summary;
  }
  summary.boardFetchedAt = board.fetchedAt;
  const filter = opts.leagueKeys?.length ? new Set(opts.leagueKeys) : null;
  const index = (await sharedCache.getJSON<{ keys: string[] }>(INDEX_KEY)) ?? { keys: [] };
  const keySet = new Set(index.keys);

  // Cap write volume per cron (AU boards are huge); prefer near-tip games.
  const games = board.games
    .filter((g) => !filter || filter.has(g.leagueKey))
    .sort((a, b) => a.tipMs - b.tipMs)
    .slice(0, 12);

  for (const game of games) {
    summary.games += 1;
    const league = (summary.byLeague[game.leagueKey] ??= { games: 0, quotes: 0 });
    league.games += 1;
    const rows = quotesFromGame(game, filter).slice(0, 400);
    // Group by player/market bucket for fewer Redis round-trips.
    const byBucket = new Map<string, SoccerShadowQuote[]>();
    for (const row of rows) {
      const key = bucketKey(row.eventId, row.market, row.player);
      const list = byBucket.get(key) ?? [];
      list.push(row);
      byBucket.set(key, list);
    }
    for (const [key, batch] of byBucket) {
      const prev = (await sharedCache.getJSON<SoccerShadowQuote[]>(key)) ?? [];
      let changed = false;
      for (const row of batch) {
        // Dedup by quote identity, not fetch timestamp — unchanged prices must not re-append.
        const lastSame = [...prev]
          .reverse()
          .find((q) => q.book === row.book && q.side === row.side && q.line === row.line);
        if (lastSame && lastSame.price === row.price) {
          summary.skippedUnchanged += 1;
          continue;
        }
        prev.push(row);
        changed = true;
        summary.quotes += 1;
        league.quotes += 1;
        if (row.oneWay) summary.oneWay += 1;
        else summary.twoWay += 1;
      }
      if (!changed) continue;
      const kept = prev.length > 200 ? prev.slice(-200) : prev;
      await sharedCache.setJSON(key, kept, TTL);
      if (!keySet.has(key)) {
        keySet.add(key);
        index.keys.push(key);
      }
    }
  }
  await sharedCache.setJSON(INDEX_KEY, { keys: index.keys.slice(-5000) }, TTL);
  return summary;
}

export async function readSoccerShadowQuotes(
  eventId: string,
  market: SoccerShotMarket,
  player: string
): Promise<SoccerShadowQuote[]> {
  return (await sharedCache.getJSON<SoccerShadowQuote[]>(bucketKey(eventId, market, player))) ?? [];
}
