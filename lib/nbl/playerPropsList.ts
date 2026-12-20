/**
 * NBL props-page list. Cache only (odds-api.net board + disk snapshots + player logs).
 * O/U replaces milestones when both exist. Milestone prices on this list must
 * sit between $1.55 and $2.60; the dashboard stays unfiltered.
 * Snapshots are game-day scoped — last week's closing O/U never rides onto the
 * next matchup, same as the dashboard.
 */

import fs from 'fs';
import path from 'path';
import type { CombinedAflGame, CombinedPlayerProp } from '@/lib/combinedPropsSnapshotTypes';
import {
  applyLiveAflPropsCutoff,
  isAflCommenceTimePropsEligible,
} from '@/lib/combinedPropsSnapshotTypes';
import { calculateImpliedProbabilities } from '@/lib/impliedProbability';
import { getBookmakerRegion, rankPropsBookmakerLines } from '@/lib/bookmakers';
import { oddsStringToDecimal } from '@/lib/currencyUtils';
import {
  nblBookLines,
  nblFilterMilestoneLinesForPropsPage,
  nblPreferOuLines,
  parseNblOddsLine,
  type NblBookRow,
  type NblPropLine,
} from '@/lib/nbl/oddsTypes';
import {
  listNblPlayerPropSnapshots,
  type NblPlayerPropSnapshot,
} from '@/lib/nbl/playerPropSnapshots';
import { buildNblPropDvpIndex, lookupNblPropDvp, type NblPropDvpIndex } from '@/lib/nbl/playerPropsDvp';
import { lookupNblPlayerPlayType } from '@/lib/nbl/playTypes';
import {
  NBL_LIST_SCHEMA,
  readNblPlayerPropsListCache,
  writeNblPlayerPropsListCache,
  type NblListCachePayload,
} from '@/lib/nbl/playerPropsListCache';
import {
  getNblPulseScoreBoard,
  isPulsePlayerName,
  namesMatch,
  pulseBooksByStat,
  pulseMarketPlayerName,
  type PulseNblGame,
} from '@/lib/nbl/pulseScore';
import type { NblGameLogRow } from '@/lib/nbl/rosettaTypes';
import { enrichNblGamesAdvancedRates } from '@/lib/nbl/teamBoxScores';
import {
  NBL_CHART_HISTORY_YEARS,
  NBL_CURRENT_SEASON_YEAR,
  officialNblClubName,
  resolveNblClubName,
} from '@/lib/nblTeamCanonical';

export const NBL_USER_NO_ODDS = 'No odds available. Come back later.';

const LIST_DISK_PATH = path.join(
  process.cwd(),
  'data',
  'nbl-model',
  'cache',
  'player-props-list.json'
);

function readListDiskCache(): NblListCachePayload | null {
  const parsed = readJson<NblListCachePayload>(LIST_DISK_PATH);
  if (parsed && Array.isArray(parsed.data) && parsed.data.length > 0) return parsed;
  return null;
}

function writeListDiskCache(payload: NblListCachePayload): void {
  try {
    fs.mkdirSync(path.dirname(LIST_DISK_PATH), { recursive: true });
    fs.writeFileSync(LIST_DISK_PATH, JSON.stringify(payload));
  } catch {
    /* ignore quota / readonly */
  }
}

function listBookmakerCount(payload: NblListCachePayload | null): number {
  if (!payload?.data?.length) return 0;
  const books = new Set<string>();
  for (const row of payload.data) {
    if (row.bookmaker) books.add(row.bookmaker);
    for (const line of row.bookmakerLines || []) {
      if (line.bookmaker) books.add(line.bookmaker);
    }
  }
  return books.size;
}

function listOddsAreTwoWay(over?: string | null, under?: string | null): boolean {
  const o = String(over || '').trim();
  const u = String(under || '').trim();
  return o !== '' && o !== 'N/A' && u !== '' && u !== 'N/A';
}

function listTwoWayCount(payload: NblListCachePayload | null): number {
  if (!payload?.data?.length) return 0;
  let count = 0;
  for (const row of payload.data) {
    const lines = Array.isArray(row.bookmakerLines) ? row.bookmakerLines : [];
    if (
      listOddsAreTwoWay(row.overOdds, row.underOdds) ||
      lines.some((line) => listOddsAreTwoWay(line.overOdds, line.underOdds))
    ) {
      count += 1;
    }
  }
  return count;
}

function listUpdatedAt(payload: NblListCachePayload | null): number {
  const t = Date.parse(String(payload?.lastUpdated || ''));
  return Number.isFinite(t) ? t : 0;
}

async function readUsableNblListCache(): Promise<NblListCachePayload | null> {
  const redis = await readNblPlayerPropsListCache();
  const disk = readListDiskCache();
  const candidates = [redis, disk].filter((row): row is NblListCachePayload => Boolean(row?.data?.length));
  if (!candidates.length) return null;
  if (candidates.length === 1) return candidates[0];

  // Prefer the cache that still has tipoff-eligible props (finished tips are useless
  // on the props page and would otherwise paint an empty board after cutoff).
  let best = candidates[0];
  let bestLive = -1;
  let bestTwoWay = -1;
  let bestBooks = -1;
  let bestAt = -1;
  for (const candidate of candidates) {
    const live = applyLiveAflPropsCutoff(
      Array.isArray(candidate.data) ? candidate.data : [],
      Array.isArray(candidate.games) ? candidate.games : []
    );
    const liveCount = live.props.length;
    const twoWay = listTwoWayCount({ ...candidate, data: live.props });
    const books = listBookmakerCount(candidate);
    const updatedAt = listUpdatedAt(candidate);
    if (
      liveCount > bestLive ||
      (liveCount === bestLive && twoWay > bestTwoWay) ||
      (liveCount === bestLive && twoWay === bestTwoWay && books > bestBooks) ||
      (liveCount === bestLive && twoWay === bestTwoWay && books === bestBooks && updatedAt > bestAt)
    ) {
      best = candidate;
      bestLive = liveCount;
      bestTwoWay = twoWay;
      bestBooks = books;
      bestAt = updatedAt;
    }
  }
  return best;
}

async function persistNblListCache(payload: NblPlayerPropsListPayload): Promise<void> {
  await writeNblPlayerPropsListCache(payload);
  writeListDiskCache(payload);
}

const LIST_STATS = ['points', 'rebounds', 'assists', 'threeMade', 'pra', 'pr', 'pa', 'ra'] as const;
const PREFERRED_THRESHOLDS: Record<string, number> = {
  points: 20,
  rebounds: 6,
  assists: 4,
  threeMade: 1,
  pra: 25,
  pr: 20,
  pa: 25,
  ra: 10,
};

type RosterPlayer = {
  playerId?: string | null;
  name: string;
  team?: string | null;
  imageUrl?: string | null;
  position?: string | null;
};

export type NblPlayerPropsListPayload = {
  success: boolean;
  listSchema?: number;
  data: CombinedPlayerProp[];
  games: CombinedAflGame[];
  propsCount: number;
  gamesCount: number;
  lastUpdated: string | null;
  nextUpdate: string | null;
  noAflOdds: boolean;
  noNblOdds: boolean;
  ingestMessage: string | null;
};

function readJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

function loadRoster(): RosterPlayer[] {
  const file = path.join(process.cwd(), 'data', `nbl-roster-${NBL_CURRENT_SEASON_YEAR}.json`);
  const snap = readJson<{ players?: RosterPlayer[] }>(file);
  return Array.isArray(snap?.players) ? snap.players : [];
}

function loadPlayerGames(playerId: string, year: number): NblGameLogRow[] {
  const file = path.join(
    process.cwd(),
    'data',
    'nbl-model',
    'cache',
    'player-logs',
    `${playerId}-${year}.json`
  );
  const snap = readJson<{ games?: NblGameLogRow[] }>(file);
  return Array.isArray(snap?.games) ? snap.games : [];
}

function mergeGameLogs(seasons: NblGameLogRow[][]): NblGameLogRow[] {
  const seen = new Set<string>();
  const out: NblGameLogRow[] = [];
  for (const games of seasons) {
    for (const game of games) {
      const key = String(game.matchId || `${game.date}|${game.opponent}`);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(game);
    }
  }
  return out.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

function loadPlayerFormAndSeason(playerId: string): {
  season: NblGameLogRow[];
  form: NblGameLogRow[];
  career: NblGameLogRow[];
} {
  const season = loadPlayerGames(playerId, NBL_CURRENT_SEASON_YEAR);
  const previous = loadPlayerGames(playerId, NBL_CURRENT_SEASON_YEAR - 1);
  const career = mergeGameLogs(NBL_CHART_HISTORY_YEARS.map((year) => loadPlayerGames(playerId, year)));
  return { season, form: mergeGameLogs([previous, season]), career };
}

function officialTeam(raw: string | null | undefined): string {
  const s = String(raw || '').trim();
  return resolveNblClubName(s) || s;
}

function teamsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const ca = officialTeam(a);
  const cb = officialTeam(b);
  if (!ca || !cb) return false;
  return ca.toLowerCase() === cb.toLowerCase();
}

/** Same derby even when home/away stamps differ. Date is required separately. */
function matchupKey(home: string | null | undefined, away: string | null | undefined): string {
  return [officialTeam(home), officialTeam(away)].filter(Boolean).sort().join('|');
}

/** One NBL game — teams plus calendar day. Rematches do not share a stamp. */
export function nblListGameStamp(
  home: string | null | undefined,
  away: string | null | undefined,
  commenceTime: string | null | undefined
): string {
  return `${String(commenceTime || '').slice(0, 10)}|${matchupKey(home, away)}`;
}

export function nblListSnapshotForGame(
  snapshots: NblPlayerPropSnapshot[],
  game: { gameId?: string | null; homeTeam: string; awayTeam: string; commenceTime: string }
): NblPlayerPropSnapshot | null {
  const stamp = nblListGameStamp(game.homeTeam, game.awayTeam, game.commenceTime);
  if (!matchupKey(game.homeTeam, game.awayTeam) || !String(game.commenceTime || '').slice(0, 10)) return null;
  const matches = snapshots.filter((snap) => {
    if (game.gameId && snap.gameId && game.gameId === snap.gameId) return true;
    return nblListGameStamp(snap.homeTeam, snap.awayTeam, snap.commenceTime) === stamp;
  });
  if (!matches.length) return null;
  return matches.sort((a, b) => (b.lineCount || 0) - (a.lineCount || 0))[0];
}

function mergeBooks(a: NblBookRow[], b: NblBookRow[]): NblBookRow[] {
  const byName = new Map<string, NblBookRow>();
  for (const book of [...a, ...b]) {
    const prev = byName.get(book.name);
    if (!prev) {
      byName.set(book.name, book);
      continue;
    }
    const seen = new Set<string>();
    const lines: NblPropLine[] = [];
    for (const line of [...nblBookLines(prev), ...nblBookLines(book)]) {
      const key = `${line.kind}|${line.line}|${line.label}`;
      const existing = lines.find((row) => `${row.kind}|${row.line}|${row.label}` === key);
      if (!existing) {
        if (seen.has(key)) continue;
        seen.add(key);
        lines.push({ ...line });
        continue;
      }
      if (existing.over === 'N/A' && line.over !== 'N/A') existing.over = line.over;
      if (existing.under === 'N/A' && line.under !== 'N/A') existing.under = line.under;
    }
    const preferred = nblPreferOuLines(lines);
    const main = pickMainLine(preferred, 'points') ?? preferred[0];
    byName.set(book.name, {
      ...prev,
      ...book,
      Total: main
        ? { line: main.line, over: main.over, under: main.under }
        : book.Total || prev.Total,
      lines: preferred,
    });
  }
  return [...byName.values()];
}

function mergeDuplicatePropRows(props: CombinedPlayerProp[]): CombinedPlayerProp[] {
  const byKey = new Map<string, CombinedPlayerProp>();
  for (const row of props) {
    const key = `${row.playerId}|${row.statType}|${nblListGameStamp(row.homeTeam, row.awayTeam, row.gameDate)}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, row);
      continue;
    }
    const prevH2h = prev.h2hAvg != null ? 1 : 0;
    const nextH2h = row.h2hAvg != null ? 1 : 0;
    const prevBooks = prev.bookmakerLines?.length || 0;
    const nextBooks = row.bookmakerLines?.length || 0;
    const keep = nextH2h > prevH2h || (nextH2h === prevH2h && nextBooks > prevBooks) ? row : prev;
    const other = keep === row ? prev : row;
    const lines = [...(keep.bookmakerLines || [])];
    for (const line of other.bookmakerLines || []) {
      if (!lines.some((existing) => existing.bookmaker === line.bookmaker && existing.line === line.line)) {
        lines.push(line);
      }
    }
    byKey.set(key, { ...keep, bookmakerLines: lines });
  }
  return [...byKey.values()];
}

function finiteStat(raw: unknown): number | null {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function statValue(game: NblGameLogRow, stat: string): number | null {
  if (stat === 'points') return finiteStat(game.points);
  if (stat === 'rebounds') return finiteStat(game.rebounds);
  if (stat === 'assists') return finiteStat(game.assists);
  if (stat === 'threeMade') return finiteStat(game.threeMade);
  const points = finiteStat(game.points);
  const rebounds = finiteStat(game.rebounds);
  const assists = finiteStat(game.assists);
  if (stat === 'pra') return finiteStat(game.pra) ?? (points != null && rebounds != null && assists != null ? points + rebounds + assists : null);
  if (stat === 'pr') return finiteStat(game.pr) ?? (points != null && rebounds != null ? points + rebounds : null);
  if (stat === 'pa') return finiteStat(game.pa) ?? (points != null && assists != null ? points + assists : null);
  if (stat === 'ra') return finiteStat(game.ra) ?? (rebounds != null && assists != null ? rebounds + assists : null);
  return null;
}

function windowHits(
  games: NblGameLogRow[],
  stat: string,
  line: number,
  count: number | null,
  opponent?: string | null
) {
  let pool = [...games].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  if (opponent) {
    pool = pool.filter((g) => teamsMatch(g.opponent, opponent) || teamsMatch(g.opponentCode, opponent));
  } else if (count != null) {
    pool = pool.slice(-count);
  }
  let hits = 0;
  let total = 0;
  for (const g of pool) {
    const value = statValue(g, stat);
    if (value == null) continue;
    total += 1;
    if (value > line) hits += 1;
  }
  if (!total) return { avg: null as number | null, hitRate: null as { hits: number; total: number } | null };
  const avg =
    pool.reduce((sum, g) => sum + (statValue(g, stat) ?? 0), 0) / total;
  return { avg, hitRate: { hits, total } };
}

/** Newest-first over streak, same as AFL props. */
function streakOver(games: NblGameLogRow[], stat: string, line: number): number | null {
  const newestFirst = [...games].sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).reverse();
  const values: number[] = [];
  for (const game of newestFirst) {
    const value = statValue(game, stat);
    if (value == null) continue;
    values.push(value);
  }
  if (!values.length) return null;
  let streak = 0;
  for (const value of values) {
    if (value > line) streak += 1;
    else break;
  }
  return streak;
}

function pickMainLine(lines: NblPropLine[], stat: string): NblPropLine | null {
  const preferred = nblPreferOuLines(lines);
  if (!preferred.length) return null;
  const twoWay = preferred.find((l) => l.kind === 'ou');
  if (twoWay) return twoWay;
  const want = PREFERRED_THRESHOLDS[stat];
  if (want != null) {
    const exact = preferred.find((l) => l.label === `${want}+`);
    if (exact) return exact;
    return [...preferred].sort((a, b) => {
      const da = Math.abs((parseFloat(a.label) || parseFloat(a.line) || 0) - want);
      const db = Math.abs((parseFloat(b.label) || parseFloat(b.line) || 0) - want);
      return da - db;
    })[0];
  }
  return preferred[0];
}

function nblLineValue(line: NblPropLine): number | null {
  return parseNblOddsLine(line.line);
}

function bookLineAt(book: NblBookRow, value: number): NblPropLine | null {
  return (
    nblBookLines(book).find((line) => {
      const next = nblLineValue(line);
      return next != null && Math.abs(next - value) < 0.01;
    }) ?? null
  );
}

function isTwoWayOuLine(line: NblPropLine): boolean {
  return line.kind === 'ou' && line.under !== 'N/A' && line.over !== 'N/A';
}

function booksHaveTwoWayOu(books: NblBookRow[]): boolean {
  return books.some((book) => nblBookLines(book).some(isTwoWayOuLine));
}

/** Consensus line for the props list. Two-way O/U wins the market even if more books only have a milestone. */
export function nblListConsensusLine(books: NblBookRow[], stat: string): number | null {
  const counts = new Map<number, { books: number; twoWay: number }>();
  for (const book of books) {
    const seen = new Set<number>();
    for (const line of nblBookLines(book)) {
      const value = nblLineValue(line);
      if (value == null) continue;
      const key = Math.round(value * 2) / 2;
      if (seen.has(key)) continue;
      seen.add(key);
      const row = counts.get(key) ?? { books: 0, twoWay: 0 };
      row.books += 1;
      if (isTwoWayOuLine(line)) row.twoWay += 1;
      counts.set(key, row);
    }
  }
  if (!counts.size) return null;
  const ouPool = [...counts.entries()].filter(([, row]) => row.twoWay > 0);
  const pool = ouPool.length ? ouPool : [...counts.entries()];
  const want = PREFERRED_THRESHOLDS[stat];
  const wantChart = want != null ? want - 0.5 : null;
  return pool.sort((a, b) => {
    if (b[1].twoWay !== a[1].twoWay) return b[1].twoWay - a[1].twoWay;
    if (b[1].books !== a[1].books) return b[1].books - a[1].books;
    if (wantChart != null) {
      const da = Math.abs(a[0] - wantChart);
      const db = Math.abs(b[0] - wantChart);
      if (da !== db) return da - db;
    }
    return a[0] - b[0];
  })[0][0];
}

function booksFromSnapshot(
  snap: NblPlayerPropSnapshot,
  player: string,
  stat: string
): NblBookRow[] {
  const rows: NblBookRow[] = [];
  const books = [...new Set(snap.lines.filter((l) => l.stat === stat && namesMatch(player, l.player)).map((l) => l.book))];
  for (const book of books) {
    const lines = nblPreferOuLines(
      snap.lines
        .filter((l) => l.book === book && l.stat === stat && namesMatch(player, l.player))
        .map((l): NblPropLine => ({
          line: String(l.line),
          over: l.over,
          under: l.under,
          kind: l.kind,
          label: l.label,
        }))
    );
    if (!lines.length) continue;
    const main = pickMainLine(lines, stat);
    if (!main) continue;
    rows.push({
      name: book,
      H2H: { home: 'N/A', away: 'N/A' },
      Spread: { line: 'N/A', over: 'N/A', under: 'N/A' },
      Total: { line: main.line, over: main.over, under: main.under },
      lines,
    });
  }
  return rows;
}

function snapshotPlayers(snap: NblPlayerPropSnapshot): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of snap.lines) {
    const key = line.playerKey || line.player.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line.player);
  }
  return out;
}

function pulsePlayers(game: PulseNblGame): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const book of game.bookmakers) {
    for (const market of book.markets || []) {
      for (const sel of market.selections || []) {
        const name = pulseMarketPlayerName(market, sel);
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(name);
      }
    }
  }
  return out;
}

function toCombinedRow(opts: {
  player: RosterPlayer | { name: string; playerId?: string | null; team?: string | null; imageUrl?: string | null; position?: string | null };
  opponent: string;
  team: string;
  stat: string;
  game: { gameId: string; homeTeam: string; awayTeam: string; commenceTime: string };
  books: NblBookRow[];
  games: NblGameLogRow[];
  seasonGames: NblGameLogRow[];
  careerGames?: NblGameLogRow[];
  dvpIndex: NblPropDvpIndex;
}): CombinedPlayerProp | null {
  const filteredBooks = opts.books
    .map((book) => {
      const lines = nblFilterMilestoneLinesForPropsPage(nblBookLines(book));
      if (!lines.length) return null;
      const main = pickMainLine(lines, opts.stat);
      if (!main) return null;
      return {
        ...book,
        Total: { line: main.line, over: main.over, under: main.under },
        lines,
      };
    })
    .filter((b): b is NonNullable<typeof b> => b != null);
  if (!filteredBooks.length) return null;

  const line = nblListConsensusLine(filteredBooks, opts.stat);
  if (line == null) return null;
  const booksAtLine = filteredBooks
    .map((book) => {
      const match = bookLineAt(book, line);
      if (!match) return null;
      return { book, match };
    })
    .filter((row): row is NonNullable<typeof row> => row != null);
  if (!booksAtLine.length) return null;

  const hasTwoWayOu = (row: { match: NblPropLine }) =>
    row.match.kind === 'ou' && row.match.under !== 'N/A' && row.match.over !== 'N/A';
  const isAu = (row: (typeof booksAtLine)[number]) => getBookmakerRegion(row.book.name) === 'au';
  const rankBookRow = (row: (typeof booksAtLine)[number]) => {
    const au = isAu(row) ? 0 : 1;
    const ou = hasTwoWayOu(row) ? 0 : 1;
    const over = oddsStringToDecimal(row.match.over) ?? Number.NEGATIVE_INFINITY;
    return { au, ou, over };
  };
  const preferred = [...booksAtLine].sort((a, b) => {
    const ra = rankBookRow(a);
    const rb = rankBookRow(b);
    if (ra.au !== rb.au) return ra.au - rb.au;
    if (ra.ou !== rb.ou) return ra.ou - rb.ou;
    return rb.over - ra.over;
  })[0]!;
  const main = preferred.match;

  const implied = calculateImpliedProbabilities(main.over, main.under);
  const last5 = windowHits(opts.games, opts.stat, line, 5);
  const last10 = windowHits(opts.games, opts.stat, line, 10);
  const season = windowHits(opts.seasonGames, opts.stat, line, null);
  const h2hOpponent = teamsMatch(opts.opponent, opts.team)
    ? officialTeam(opts.game.homeTeam) === officialTeam(opts.team)
      ? officialTeam(opts.game.awayTeam)
      : officialTeam(opts.game.homeTeam)
    : opts.opponent;
  const h2h = windowHits(opts.careerGames?.length ? opts.careerGames : opts.games, opts.stat, line, null, h2hOpponent);

  return {
    playerName: opts.player.name,
    playerId: String(opts.player.playerId || opts.player.name),
    team: opts.team,
    opponent: h2hOpponent,
    statType: opts.stat,
    line,
    overProb: implied?.overImpliedProb ?? 0,
    underProb: implied?.underImpliedProb ?? 0,
    overOdds: main.over,
    underOdds: main.under,
    impliedOverProb: implied?.overImpliedProb ?? 0,
    impliedUnderProb: implied?.underImpliedProb ?? 0,
    bestLine: line,
    bookmaker: preferred.book.name,
    confidence: 'Medium',
    gameDate: opts.game.commenceTime,
    last5Avg: last5.avg,
    last10Avg: last10.avg,
    h2hAvg: h2h.avg,
    last5HitRate: last5.hitRate,
    last10HitRate: last10.hitRate,
    h2hHitRate: h2h.hitRate,
    seasonAvg: season.avg,
    seasonHitRate: season.hitRate,
    streak: streakOver(opts.games, opts.stat, line),
    ...lookupNblPropDvp(opts.dvpIndex, {
      playerId: opts.player.playerId,
      playerName: opts.player.name,
      opponent: h2hOpponent,
      stat: opts.stat,
    }),
    position: null,
    nblPosition: opts.player.position || null,
    nblPlayType: lookupNblPlayerPlayType({
      playerId: opts.player.playerId,
      playerName: opts.player.name,
    }),
    bookmakerLines: rankPropsBookmakerLines(
      booksAtLine.map(({ book, match }) => ({
        bookmaker: book.name,
        line,
        overOdds: match.over,
        underOdds: match.under,
      }))
    ),
    gameId: opts.game.gameId,
    homeTeam: opts.game.homeTeam,
    awayTeam: opts.game.awayTeam,
    playerTeam: opts.team,
    headshotUrl: opts.player.imageUrl || null,
  };
}

function matchRoster(roster: RosterPlayer[], name: string, team?: string | null): RosterPlayer | null {
  const named = roster.filter((p) => namesMatch(p.name, name));
  if (!named.length) return null;
  if (team) {
    const onTeam = named.find((p) => teamsMatch(p.team, team));
    if (onTeam) return onTeam;
  }
  return named[0];
}

function emptyNblListPayload(): NblPlayerPropsListPayload {
  return {
    success: true,
    listSchema: NBL_LIST_SCHEMA,
    data: [],
    games: [],
    propsCount: 0,
    gamesCount: 0,
    lastUpdated: null,
    nextUpdate: null,
    noAflOdds: false,
    noNblOdds: true,
    ingestMessage: NBL_USER_NO_ODDS,
  };
}

function tagNblRows(rows: CombinedPlayerProp[]): CombinedPlayerProp[] {
  return rows
    .filter((row) => !row.sportSource || row.sportSource === 'nbl')
    .map((row) => (row.sportSource === 'nbl' ? row : { ...row, sportSource: 'nbl' }));
}

function payloadFromCache(cached: NonNullable<Awaited<ReturnType<typeof readNblPlayerPropsListCache>>>): NblPlayerPropsListPayload {
  const live = applyLiveAflPropsCutoff(
    tagNblRows(Array.isArray(cached.data) ? cached.data : []),
    Array.isArray(cached.games) ? cached.games : []
  );
  const empty = live.props.length === 0;
  return {
    success: true,
    listSchema: Number(cached.listSchema) || 0,
    data: live.props,
    games: live.games,
    propsCount: live.props.length,
    gamesCount: live.games.length,
    lastUpdated: cached.lastUpdated ?? null,
    nextUpdate: cached.nextUpdate ?? null,
    noAflOdds: false,
    noNblOdds: empty,
    ingestMessage: empty ? NBL_USER_NO_ODDS : cached.ingestMessage ?? null,
  };
}

async function buildNblPlayerPropsList(): Promise<NblPlayerPropsListPayload> {
  const roster = loadRoster();
  const pulseGames = await getNblPulseScoreBoard();
  const snapshots = await listNblPlayerPropSnapshots();
  const usedStamps = new Set<string>();

  const games: CombinedAflGame[] = [];
  const seenGames = new Set<string>();
  const props: CombinedPlayerProp[] = [];
  const dvpIndex = buildNblPropDvpIndex();

  const considerGame = (
    game: { gameId: string; homeTeam: string; awayTeam: string; commenceTime: string },
    players: string[],
    booksFor: (player: string, stat: string) => NblBookRow[]
  ) => {
    const home = officialTeam(game.homeTeam);
    const away = officialTeam(game.awayTeam);
    const key = nblListGameStamp(home, away, game.commenceTime);
    if (!seenGames.has(key)) {
      seenGames.add(key);
      games.push({
        gameId: game.gameId,
        homeTeam: home,
        awayTeam: away,
        commenceTime: game.commenceTime,
      });
    }

    for (const playerName of players) {
      if (!isPulsePlayerName(playerName)) continue;
      const homeHit = matchRoster(roster, playerName, home);
      const awayHit = matchRoster(roster, playerName, away);
      const rosterHit =
        (homeHit?.team && teamsMatch(homeHit.team, home) ? homeHit : null) ||
        (awayHit?.team && teamsMatch(awayHit.team, away) ? awayHit : null) ||
        homeHit ||
        awayHit;
      if (!rosterHit) continue;
      const team = officialTeam(rosterHit.team) || '';
      if (!team || (!teamsMatch(team, home) && !teamsMatch(team, away))) continue;
      const opponent = teamsMatch(team, home) ? away : home;
      const logs = rosterHit?.playerId
        ? loadPlayerFormAndSeason(String(rosterHit.playerId))
        : { season: [], form: [], career: [] };

      for (const stat of LIST_STATS) {
        const books = booksFor(rosterHit?.name || playerName, stat);
        const row = toCombinedRow({
          player: rosterHit || { name: playerName },
          opponent,
          team,
          stat,
          game: { ...game, homeTeam: home, awayTeam: away },
          books,
          games: logs.form,
          seasonGames: logs.season,
          careerGames: logs.career,
          dvpIndex,
        });
        if (row) props.push(row);
      }
    }
  };

  for (const game of pulseGames) {
    if (!officialNblClubName(game.homeTeam) || !officialNblClubName(game.awayTeam)) continue;
    if (!isAflCommenceTimePropsEligible(game.commenceTime)) continue;
    const home = officialTeam(game.homeTeam);
    const away = officialTeam(game.awayTeam);
    const snap = nblListSnapshotForGame(snapshots, {
      gameId: game.gameId,
      homeTeam: home,
      awayTeam: away,
      commenceTime: game.commenceTime,
    });
    if (snap) {
      usedStamps.add(nblListGameStamp(snap.homeTeam, snap.awayTeam, snap.commenceTime));
      if (snap.gameId) usedStamps.add(snap.gameId);
    }
    usedStamps.add(nblListGameStamp(home, away, game.commenceTime));
    if (game.gameId) usedStamps.add(game.gameId);
    const players = [
      ...new Set([...pulsePlayers(game), ...(snap ? snapshotPlayers(snap) : [])]),
    ].filter(isPulsePlayerName);
    considerGame(game, players, (player, stat) => {
      const live = pulseBooksByStat(game, player)[stat] || [];
      const fromSnap = snap ? booksFromSnapshot(snap, player, stat) : [];
      if (!live.length) return fromSnap;
      if (!booksHaveTwoWayOu(live) && booksHaveTwoWayOu(fromSnap)) return live;
      return mergeBooks(live, fromSnap);
    });
  }

  for (const snap of snapshots) {
    const stamp = nblListGameStamp(snap.homeTeam, snap.awayTeam, snap.commenceTime);
    if (usedStamps.has(stamp) || (snap.gameId && usedStamps.has(snap.gameId))) continue;
    if (!officialNblClubName(snap.homeTeam) || !officialNblClubName(snap.awayTeam)) continue;
    if (!isAflCommenceTimePropsEligible(snap.commenceTime)) continue;
    considerGame(
      {
        gameId: snap.gameId,
        homeTeam: snap.homeTeam,
        awayTeam: snap.awayTeam,
        commenceTime: snap.commenceTime,
      },
      snapshotPlayers(snap),
      (player, stat) => booksFromSnapshot(snap, player, stat)
    );
  }

  const deduped = mergeDuplicatePropRows(props);
  deduped.sort((a, b) => {
    const tip = String(a.gameDate).localeCompare(String(b.gameDate));
    if (tip) return tip;
    const name = a.playerName.localeCompare(b.playerName);
    if (name) return name;
    return a.statType.localeCompare(b.statType);
  });

  // Props page only — drop finished tips so we don't paint a full board of
  // ineligible rows that the UI then filters to empty.
  const live = applyLiveAflPropsCutoff(tagNblRows(deduped), games);
  const empty = live.props.length === 0;
  return {
    success: true,
    listSchema: NBL_LIST_SCHEMA,
    data: live.props,
    games: live.games,
    propsCount: live.props.length,
    gamesCount: live.games.length,
    lastUpdated: new Date().toISOString(),
    nextUpdate: null,
    noAflOdds: false,
    noNblOdds: empty,
    ingestMessage: empty ? NBL_USER_NO_ODDS : null,
  };
}

let listBuildInflight: Promise<NblPlayerPropsListPayload> | null = null;

/**
 * User/combined path: cache only. Pass refresh to rebuild from odds-api.net/disk cache.
 * Never rebuilds inline on a cache miss — that made /api/props/combined wait seconds.
 */
export async function getNblPlayerPropsList(opts?: {
  refresh?: boolean;
}): Promise<NblPlayerPropsListPayload> {
  if (!opts?.refresh) {
    const cached = await readUsableNblListCache();
    if (cached?.data?.length && Number(cached.listSchema) === NBL_LIST_SCHEMA) {
      return payloadFromCache(cached);
    }
    return emptyNblListPayload();
  }
  if (listBuildInflight) return listBuildInflight;
  listBuildInflight = (async () => {
    const payload = await buildNblPlayerPropsList();
    if (payload.data.length > 0) {
      await persistNblListCache(payload);
      return payload;
    }
    const previous = await readUsableNblListCache();
    if (previous?.data?.length && Number(previous.listSchema) === NBL_LIST_SCHEMA) {
      return payloadFromCache(previous);
    }
    return payload;
  })().finally(() => {
    listBuildInflight = null;
  });
  return listBuildInflight;
}

/** Last 10 games for one player's prop stat (oldest first), as counted by the list's L10. */
export function nblRecentStatGames(
  playerId: string,
  stat: string
): Array<{ date: string | null; opponent: string; value: number; advanced: number | null }> {
  if (!/^[0-9a-f-]{8,64}$/i.test(playerId)) return [];
  const { form } = loadPlayerFormAndSeason(playerId);
  const recent = [...form].sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).slice(-10);
  // Usage % comes from team box scores, the same enrichment the NBL dashboard uses.
  const bySeason = new Map<number, NblGameLogRow[]>();
  for (const game of recent) {
    const year = typeof game.season === 'number' ? game.season : NBL_CURRENT_SEASON_YEAR;
    bySeason.set(year, [...(bySeason.get(year) ?? []), game]);
  }
  const enriched = new Map<string, NblGameLogRow>();
  for (const [year, games] of bySeason) {
    for (const game of enrichNblGamesAdvancedRates(games, year)) enriched.set(String(game.matchId || game.date), game);
  }
  return recent
    .map((game) => enriched.get(String(game.matchId || game.date)) ?? game)
    .flatMap((game) => {
      const value = statValue(game, stat);
      const advanced = finiteStat(game.usgPct);
      return value == null ? [] : [{ date: game.date, opponent: game.opponentCode || game.opponent, value, advanced }];
    });
}
