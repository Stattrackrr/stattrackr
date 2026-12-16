import { tennisPlayerIdentityKey } from '@/lib/tennis/aggregatePropsForPaint';
import { tennisOuEvenness } from '@/lib/tennis/oddsTypes';
import { stripJunkTennisPlayerGameRows } from '@/lib/tennis/playerPropsListCache';

type TennisMarketLineRow = {
  playerName?: string | null;
  gameId?: string | null;
  opponent?: string | null;
  statType?: string | null;
  line?: number | null;
  overOdds?: string | null;
  underOdds?: string | null;
  bookmaker?: string | null;
  bookmakerLines?: Array<{
    bookmaker?: string | null;
    line?: number | null;
    overOdds?: string | null;
    underOdds?: string | null;
  }> | null;
};

function tennisMarketCollapseKey(row: TennisMarketLineRow): string {
  const player = tennisPlayerIdentityKey(row.playerName);
  const game = String(row.gameId || '').trim();
  const opp = tennisPlayerIdentityKey(row.opponent);
  const stat = String(row.statType || '').trim().toLowerCase();
  // Opponent first so empty vs filled gameId cannot duplicate; else gameId.
  return `${player}|${opp ? `o:${opp}` : game ? `g:${game}` : 'o:'}|${stat}`;
}

function snapTennisLine(line: number | null | undefined): number {
  const n = Number(line);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function tennisRowBookCount(row: TennisMarketLineRow): number {
  if (Array.isArray(row.bookmakerLines) && row.bookmakerLines.length > 0) {
    return row.bookmakerLines.length;
  }
  return String(row.bookmaker || '').trim() ? 1 : 0;
}

function tennisRowEvennessScore(row: TennisMarketLineRow): number {
  const lines =
    Array.isArray(row.bookmakerLines) && row.bookmakerLines.length
      ? row.bookmakerLines
      : [{ line: row.line, overOdds: row.overOdds, underOdds: row.underOdds }];
  let best = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    const even = tennisOuEvenness({
      line: String(line.line ?? row.line ?? ''),
      over: String(line.overOdds || 'N/A'),
      under: String(line.underOdds || 'N/A'),
    });
    if (even < best) best = even;
  }
  return best;
}

/**
 * One displayed line per player / match / market.
 * The same player can still appear on moneyline, totals, and opponent games.
 */
export function collapseTennisRowsToPrimaryMarketLine<T extends TennisMarketLineRow>(
  rows: T[],
  opts?: { keepAllWinningLineRows?: boolean }
): T[] {
  const keepAll = opts?.keepAllWinningLineRows === true;
  const groups = new Map<string, T[]>();
  for (const row of stripJunkTennisPlayerGameRows(rows)) {
    const key = tennisMarketCollapseKey(row);
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  const out: T[] = [];
  for (const list of groups.values()) {
    if (list.length === 1) {
      out.push(list[0]!);
      continue;
    }
    const byLine = new Map<number, T[]>();
    for (const row of list) {
      const n = snapTennisLine(row.line);
      const bucket = byLine.get(n);
      if (bucket) bucket.push(row);
      else byLine.set(n, [row]);
    }
    let bestBucket: T[] | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const bucket of byLine.values()) {
      const books = bucket.reduce((sum, row) => sum + tennisRowBookCount(row), 0);
      const even = Math.min(...bucket.map(tennisRowEvennessScore));
      const score = books * 1000 - even;
      if (score > bestScore) {
        bestScore = score;
        bestBucket = bucket;
      }
    }
    if (!bestBucket?.length) continue;
    if (keepAll) {
      out.push(...bestBucket);
      continue;
    }
    // Prefer the densest book row, then fold in bookmaker chips from dual-id siblings
    // (API-Tennis + oddsnet) so production does not drop AU books when collapsing.
    const winner = bestBucket.reduce((best, row) =>
      tennisRowBookCount(row) > tennisRowBookCount(best) ? row : best
    );
    out.push(mergeTennisMarketBookmakerLines(winner, bestBucket));
  }
  return out;
}

type TennisMergedBookLine = {
  bookmaker: string;
  line: number;
  overOdds: string;
  underOdds: string;
};

function tennisRowBookmakerLines(row: TennisMarketLineRow): TennisMergedBookLine[] {
  if (Array.isArray(row.bookmakerLines) && row.bookmakerLines.length > 0) {
    const out: TennisMergedBookLine[] = [];
    for (const line of row.bookmakerLines) {
      const bookmaker = String(line.bookmaker || '').trim();
      if (!bookmaker) continue;
      out.push({
        bookmaker,
        line: snapTennisLine(line.line),
        overOdds: String(line.overOdds || 'N/A'),
        underOdds: String(line.underOdds || 'N/A'),
      });
    }
    return out;
  }
  const bookmaker = String(row.bookmaker || '').trim();
  if (!bookmaker) return [];
  return [
    {
      bookmaker,
      line: snapTennisLine(row.line),
      overOdds: String(row.overOdds || 'N/A'),
      underOdds: String(row.underOdds || 'N/A'),
    },
  ];
}

function mergeTennisMarketBookmakerLines<T extends TennisMarketLineRow>(winner: T, bucket: T[]): T {
  if (bucket.length <= 1) return winner;
  const merged: TennisMergedBookLine[] = [];
  const seen = new Set<string>();
  for (const row of [winner, ...bucket]) {
    for (const line of tennisRowBookmakerLines(row)) {
      const key = `${line.bookmaker}|${line.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(line);
    }
  }
  if (!merged.length) return winner;
  const preferNonOddsNet = !String(winner.gameId || '').startsWith('oddsnet:');
  const canonical =
    preferNonOddsNet
      ? winner
      : bucket.find((row) => !String(row.gameId || '').startsWith('oddsnet:')) || winner;
  const primary = merged[0]!;
  return {
    ...canonical,
    bookmakerLines: merged,
    bookmaker: primary.bookmaker || canonical.bookmaker,
    overOdds: primary.overOdds || canonical.overOdds,
    underOdds: primary.underOdds || canonical.underOdds,
    line: primary.line ?? canonical.line,
  };
}
