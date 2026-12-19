/**
 * Match odds from API-Tennis get_odds, mapped to the AFL dashboard book row shape.
 * Home in API-Tennis is event_first_player.
 */

import { americanToDecimal, decimalToAmerican } from '@/lib/currencyUtils';
import { getBookmakerInfo, getBookmakerRegion } from '@/lib/bookmakers';
import sharedCache from '@/lib/sharedCache';
import { readOddsApiTennisCatalog, tennisTourFromOdds } from '@/lib/tennis/oddsApi';
import {
  getTennisNextGame,
  listUniqueUpcomingTennisGames,
  tennisCommenceTimeForMatch,
  tennisFixtureNamesMatch,
  warmTennisUpcomingFixtures,
  type TennisNextGame,
} from '@/lib/tennis/nextGame';
import {
  tennisCommenceTimeStillOnBoard,
  tennisFindUpcomingForListedMatch,
  tennisOddsMatchStillOnBoard,
  tennisPairingMatches,
} from '@/lib/tennis/oddsBoard';
import { fetchExtraTennisBooks, type ExtraTennisBooks } from '@/lib/tennis/extraBooks';
import { isTennisOddsNetMatchId } from '@/lib/tennis/oddsApiNet';
import { deleteTennisPlayerPropsListCache } from '@/lib/tennis/playerPropsListCache';
import { lookupTennisSurface } from '@/lib/tennis/surfaces';
import {
  filterTennisOuLines,
  tennisAustralianBet365,
  type TennisBookRow,
  type TennisExtraMarket,
  type TennisMatchOdds,
  type TennisOuLine,
} from '@/lib/tennis/oddsTypes';

export type { TennisBookRow, TennisMatchOdds } from '@/lib/tennis/oddsTypes';

const API_BASE = 'https://api.api-tennis.com/tennis/';
const ODDS_CACHE_TTL_SECONDS = 5 * 60;
const SNAPSHOT_TTL_SECONDS = 24 * 60 * 60;
/** Shared board cadence for props + Tools ARB/EV/MID (cron every 5m). */
const MIN_REFRESH_MS = 4 * 60 * 1000;
const MAX_SNAPSHOT_MATCHES = 80;
const REFRESH_META_KEY = 'tennis_odds_refresh_meta_v2';
const ODDS_INDEX_KEY = 'tennis_odds_index_v1';
const EMPTY_OU = { line: 'N/A', over: 'N/A', under: 'N/A' };

export type TennisOddsSnapshot = {
  matchId: string;
  homeName: string;
  awayName: string;
  bookmakers: TennisBookRow[];
  fetchedAt: string;
  oddsApiEventId?: string;
  commenceTime?: string | null;
  tour?: string | null;
  tournamentName?: string | null;
  sportKey?: string | null;
};

export type TennisOddsIndexMatch = {
  matchId: string;
  homeName: string;
  awayName: string;
  commenceTime?: string | null;
  tour?: string | null;
  tournamentName?: string | null;
  oddsApiEventId?: string;
  sportKey?: string | null;
};

type TennisOddsRefreshMeta = {
  fetchedAt: string;
  upcoming: number;
  snapshots: number;
  oddsApiSports: number;
  oddsApiEvents: number;
  matchIds?: string[];
  /** Matches priced by each extra bookmaker feed. */
  extraBooks?: Record<string, number>;
  /** True when a refresh found no priced matches and kept the previous board. */
  keptPrevious?: boolean;
  keepReason?: string;
};

export type TennisOddsRefreshResult = TennisOddsRefreshMeta & {
  skipped: boolean;
};

type DecimalByBook = Record<string, string>;
type NestedByLine = Record<string, DecimalByBook>;

function apiKey(): string {
  return String(process.env.API_TENNIS_KEY || '').trim();
}

function cacheKey(matchId: string): string {
  return `tennis_match_odds_v1_${matchId}`;
}

function snapshotKey(matchId: string): string {
  return `tennis_odds_snapshot_v1_${matchId}`;
}

function oddsRuntime(): { inflight: Map<string, Promise<Record<string, unknown> | null>> } {
  const g = globalThis as typeof globalThis & {
    __tennisOddsInflight?: { inflight: Map<string, Promise<Record<string, unknown> | null>> };
  };
  if (!g.__tennisOddsInflight) g.__tennisOddsInflight = { inflight: new Map() };
  return g.__tennisOddsInflight;
}

async function apiTennisCall(params: Record<string, string>): Promise<any> {
  const key = apiKey();
  if (!key) return null;
  const qs = new URLSearchParams({ APIkey: key, timezone: 'UTC', ...params });
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(`${API_BASE}?${qs.toString()}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (res.status === 429 || res.status >= 500) {
      await new Promise((resolve) => setTimeout(resolve, attempt * 700));
      continue;
    }
    return res.json();
  }
  return null;
}

function asDecimalByBook(value: unknown): DecimalByBook | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.length) return null;
  const out: DecimalByBook = {};
  for (const [book, price] of entries) {
    if (typeof price === 'string' || typeof price === 'number') {
      out[book] = String(price);
    } else {
      return null;
    }
  }
  return Object.keys(out).length ? out : null;
}

function asNestedByLine(value: unknown): NestedByLine | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: NestedByLine = {};
  for (const [line, books] of Object.entries(value as Record<string, unknown>)) {
    const map = asDecimalByBook(books);
    if (map) out[line] = map;
  }
  return Object.keys(out).length ? out : null;
}

function market(raw: Record<string, unknown>, name: string): unknown {
  return raw[name];
}

function formatAmericanFromDecimal(raw: string | undefined): string {
  const n = Number.parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 1) return 'N/A';
  return decimalToAmerican(n);
}

function bookNamesFromMap(map: DecimalByBook | null | undefined): string[] {
  return map ? Object.keys(map) : [];
}

function bookNamesFromNested(nested: NestedByLine | null | undefined): string[] {
  if (!nested) return [];
  const names = new Set<string>();
  for (const books of Object.values(nested)) {
    for (const name of Object.keys(books)) names.add(name);
  }
  return [...names];
}

function collectAllLines(
  overByLine: NestedByLine | null,
  underByLine: NestedByLine | null,
  book: string
): TennisOuLine[] {
  const keys = new Set<string>([
    ...Object.keys(overByLine || {}),
    ...Object.keys(underByLine || {}),
  ]);
  const out: TennisOuLine[] = [];
  for (const line of keys) {
    const over = formatAmericanFromDecimal(overByLine?.[line]?.[book]);
    const under = formatAmericanFromDecimal(underByLine?.[line]?.[book]);
    if (over === 'N/A' && under === 'N/A') continue;
    const n = Number.parseFloat(String(line).replace(',', '.'));
    if (!Number.isFinite(n)) continue;
    out.push({ line: String(n), over, under });
  }
  out.sort((a, b) => Number.parseFloat(a.line) - Number.parseFloat(b.line));
  return out;
}

function pickMainLine(lines: TennisOuLine[]): TennisOuLine | null {
  if (!lines.length) return null;
  const half = lines.filter((row) => {
    const n = Number.parseFloat(row.line);
    return Number.isFinite(n) && Math.abs(Math.abs(n) % 1 - 0.5) < 0.01;
  });
  const pool = half.length ? half : lines;
  let best: TennisOuLine | null = null;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const row of pool) {
    const overAm = Number.parseFloat(String(row.over).replace(/[^0-9.+-]/g, ''));
    const underAm = Number.parseFloat(String(row.under).replace(/[^0-9.+-]/g, ''));
    if (!Number.isFinite(overAm) || !Number.isFinite(underAm) || row.over === 'N/A' || row.under === 'N/A') continue;
    const gap = Math.abs(americanToDecimal(overAm) - americanToDecimal(underAm));
    if (gap < bestGap) {
      bestGap = gap;
      best = row;
    }
  }
  return best ?? pool[0] ?? null;
}

function emptyOu(): TennisOuLine {
  return { ...EMPTY_OU };
}

function flipSpread(spread: TennisOuLine): TennisOuLine {
  const n = Number.parseFloat(String(spread.line).replace(/[^0-9.+-]/g, ''));
  if (!Number.isFinite(n) || spread.line === 'N/A') return spread;
  return {
    line: String(-n),
    over: spread.under,
    under: spread.over,
  };
}

function nestedMarket(
  raw: Record<string, unknown>,
  marketName: string,
  overKeys: string[],
  underKeys: string[]
): { over: NestedByLine | null; under: NestedByLine | null } {
  const block = market(raw, marketName) as Record<string, unknown> | undefined;
  if (!block || typeof block !== 'object') return { over: null, under: null };
  let over: NestedByLine | null = null;
  let under: NestedByLine | null = null;
  for (const key of overKeys) {
    over = asNestedByLine(block[key]);
    if (over) break;
  }
  for (const key of underKeys) {
    under = asNestedByLine(block[key]);
    if (under) break;
  }
  return { over, under };
}

function marketKeys(raw: Record<string, unknown>, name: string): string[] {
  const block = market(raw, name);
  return block && typeof block === 'object' ? Object.keys(block as Record<string, unknown>) : [];
}

/** Set handicaps and "Number of sets" only translate to win-a-set / over 2.5 in best of 3. */
function setMarketsAreBestOfThree(raw: Record<string, unknown>): boolean {
  const scores = marketKeys(raw, 'Set Betting');
  if (!scores.length) return false;
  return scores.every((key) => /^[0-2]:[0-2]$/.test(key.trim()));
}

/**
 * API-Tennis labels the away set handicap backwards on some feeds. Within one side and book,
 * +1.5 (win a set) is always shorter than -1.5 (win in straight sets), so order by price.
 */
export function tennisSetHandicapSide(
  block: Record<string, unknown> | undefined,
  side: 'Home' | 'Away'
): { winASet: DecimalByBook; straightSets: DecimalByBook } {
  const winASet: DecimalByBook = {};
  const straightSets: DecimalByBook = {};
  const lines = asNestedByLine(block?.[`Asian Handicap (Sets) ${side}`] ?? block?.[side]);
  const plus = lines?.['+1.5'] ?? lines?.['1.5'];
  const minus = lines?.['-1.5'];
  if (!plus || !minus) return { winASet, straightSets };
  for (const book of Object.keys(plus)) {
    const a = Number.parseFloat(String(plus[book]).replace(',', '.'));
    const b = Number.parseFloat(String(minus[book] ?? '').replace(',', '.'));
    if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 1 || b <= 1 || a === b) continue;
    winASet[book] = String(Math.min(a, b));
    straightSets[book] = String(Math.max(a, b));
  }
  return { winASet, straightSets };
}

/** Over/under 0.5 sets won for one player. Direct "Win at least one set" first, set handicaps fill other books. */
export function tennisWinASetMarket(
  raw: Record<string, unknown>,
  side: 'Home' | 'Away'
): { over: NestedByLine | null; under: NestedByLine | null } {
  const direct = market(raw, `Win at least one set (Player ${side === 'Home' ? 1 : 2})`) as
    | Record<string, unknown>
    | undefined;
  const over: DecimalByBook = { ...(asDecimalByBook(direct?.Yes) ?? {}) };
  const under: DecimalByBook = { ...(asDecimalByBook(direct?.No) ?? {}) };
  // "Opponent wins in straight sets: No" is exactly "this player wins a set", in any format.
  const otherStraight = market(raw, `Win In Straigh Sets (Player ${side === 'Home' ? 2 : 1})`) as
    | Record<string, unknown>
    | undefined;
  for (const [book, price] of Object.entries(asDecimalByBook(otherStraight?.No) ?? {})) {
    if (over[book] == null) over[book] = price;
  }
  for (const [book, price] of Object.entries(asDecimalByBook(otherStraight?.Yes) ?? {})) {
    if (under[book] == null) under[book] = price;
  }
  if (setMarketsAreBestOfThree(raw)) {
    const handicap = market(raw, 'Asian Handicap (Sets)') as Record<string, unknown> | undefined;
    const own = tennisSetHandicapSide(handicap, side);
    const other = tennisSetHandicapSide(handicap, side === 'Home' ? 'Away' : 'Home');
    for (const [book, price] of Object.entries(own.winASet)) {
      if (over[book] == null) over[book] = price;
    }
    for (const [book, price] of Object.entries(other.straightSets)) {
      if (under[book] == null) under[book] = price;
    }
  }
  return {
    over: Object.keys(over).length ? { '0.5': over } : null,
    under: Object.keys(under).length ? { '0.5': under } : null,
  };
}

/** "Number of sets" in best of 3: "3" is over 2.5, the other key (2, or "Away" on this feed) is under. */
function numberOfSetsMarket(raw: Record<string, unknown>): { over: NestedByLine | null; under: NestedByLine | null } {
  if (!setMarketsAreBestOfThree(raw)) return { over: null, under: null };
  const block = market(raw, 'Number of sets') as Record<string, unknown> | undefined;
  const keys = block ? Object.keys(block) : [];
  if (keys.length !== 2 || !keys.includes('3')) return { over: null, under: null };
  const over = asDecimalByBook(block?.['3']);
  const under = asDecimalByBook(block?.[keys.find((key) => key !== '3')!]);
  return { over: over ? { '2.5': over } : null, under: under ? { '2.5': under } : null };
}

function parseMatchMarkets(raw: Record<string, unknown>): TennisBookRow[] {
  const h2h = market(raw, 'Home/Away') as Record<string, unknown> | undefined;
  const homeH2H = asDecimalByBook(h2h?.Home);
  const awayH2H = asDecimalByBook(h2h?.Away);

  const gamesAh = nestedMarket(
    raw,
    'Asian Handicap (Games)',
    ['Asian Handicap (Games) Home', 'Home'],
    ['Asian Handicap (Games) Away', 'Away']
  );
  const totals = nestedMarket(
    raw,
    'Over/Under by Games in Match',
    ['Over/Under by Games in Match Over', 'Over'],
    ['Over/Under by Games in Match Under', 'Under']
  );
  const homeGames = nestedMarket(raw, 'Total - Home', ['Total Over', 'Over'], ['Total Under', 'Under']);
  const awayGames = nestedMarket(raw, 'Total - Away', ['Total Over', 'Over'], ['Total Under', 'Under']);
  const setTotals = nestedMarket(raw, 'Over/Under', ['Over/Under Over', 'Over'], ['Over/Under Under', 'Under']);
  const numberOfSets = numberOfSetsMarket(raw);
  const homeWinASet = tennisWinASetMarket(raw, 'Home');
  const awayWinASet = tennisWinASetMarket(raw, 'Away');

  const names = new Set<string>([
    ...bookNamesFromNested(numberOfSets.over),
    ...bookNamesFromNested(numberOfSets.under),
    ...bookNamesFromNested(homeWinASet.over),
    ...bookNamesFromNested(homeWinASet.under),
    ...bookNamesFromNested(awayWinASet.over),
    ...bookNamesFromNested(awayWinASet.under),
    ...bookNamesFromMap(homeH2H),
    ...bookNamesFromMap(awayH2H),
    ...bookNamesFromNested(gamesAh.over),
    ...bookNamesFromNested(gamesAh.under),
    ...bookNamesFromNested(totals.over),
    ...bookNamesFromNested(totals.under),
    ...bookNamesFromNested(homeGames.over),
    ...bookNamesFromNested(homeGames.under),
    ...bookNamesFromNested(awayGames.over),
    ...bookNamesFromNested(awayGames.under),
    ...bookNamesFromNested(setTotals.over),
    ...bookNamesFromNested(setTotals.under),
  ]);

  const rows: TennisBookRow[] = [];
  for (const name of names) {
    const spreadLines = filterTennisOuLines('spread', collectAllLines(gamesAh.over, gamesAh.under, name));
    const rawMatchTotals = collectAllLines(totals.over, totals.under, name);
    const totalLines = filterTennisOuLines('totalGames', rawMatchTotals);
    const gamesWonLines = filterTennisOuLines('gamesWon', collectAllLines(homeGames.over, homeGames.under, name));
    const gamesLostLines = filterTennisOuLines('gamesLost', collectAllLines(awayGames.over, awayGames.under, name));
    const totalSetsLines = filterTennisOuLines(
      'totalSets',
      [
        ...collectAllLines(setTotals.over, setTotals.under, name),
        ...collectAllLines(numberOfSets.over, numberOfSets.under, name),
        ...filterTennisOuLines('totalSets', rawMatchTotals),
      ]
    );
    const setsWonLines = filterTennisOuLines('setsWon', collectAllLines(homeWinASet.over, homeWinASet.under, name));
    const setsLostLines = filterTennisOuLines('setsWon', collectAllLines(awayWinASet.over, awayWinASet.under, name));
    rows.push({
      name,
      region: getBookmakerRegion(name),
      H2H: {
        home: formatAmericanFromDecimal(homeH2H?.[name]),
        away: formatAmericanFromDecimal(awayH2H?.[name]),
      },
      Spread: pickMainLine(spreadLines) ?? emptyOu(),
      Total: pickMainLine(totalLines) ?? emptyOu(),
      GamesWon: pickMainLine(gamesWonLines) ?? emptyOu(),
      GamesLost: pickMainLine(gamesLostLines) ?? emptyOu(),
      TotalSets: pickMainLine(totalSetsLines) ?? emptyOu(),
      SpreadLines: spreadLines,
      TotalLines: totalLines,
      GamesWonLines: gamesWonLines,
      GamesLostLines: gamesLostLines,
      TotalSetsLines: totalSetsLines,
      SetsWon: setsWonLines[0] ?? emptyOu(),
      SetsLost: setsLostLines[0] ?? emptyOu(),
      SetsWonLines: setsWonLines,
      SetsLostLines: setsLostLines,
    });
  }

  rows.sort((a, b) => a.name.localeCompare(b.name));
  return rows;
}

function orientBooksForPlayer(books: TennisBookRow[], playerIsHome: boolean): TennisBookRow[] {
  if (playerIsHome) return books;
  return books.map((book) => ({
    ...book,
    H2H: { home: book.H2H.away, away: book.H2H.home },
    Spread: flipSpread(book.Spread),
    SpreadLines: book.SpreadLines.map(flipSpread).sort(
      (a, b) => Number.parseFloat(a.line) - Number.parseFloat(b.line)
    ),
    Total: { ...book.Total },
    TotalLines: [...book.TotalLines],
    GamesWon: { ...book.GamesLost },
    GamesLost: { ...book.GamesWon },
    GamesWonLines: [...book.GamesLostLines],
    GamesLostLines: [...book.GamesWonLines],
    TotalSets: { ...book.TotalSets },
    TotalSetsLines: [...book.TotalSetsLines],
    SetsWon: book.SetsLost ? { ...book.SetsLost } : undefined,
    SetsLost: book.SetsWon ? { ...book.SetsWon } : undefined,
    SetsWonLines: [...(book.SetsLostLines ?? [])],
    SetsLostLines: [...(book.SetsWonLines ?? [])],
  }));
}

async function fetchRawOdds(
  matchId: string,
  opts?: { force?: boolean }
): Promise<Record<string, unknown> | null> {
  const runtime = oddsRuntime();
  const inflightKey = opts?.force ? `${matchId}:force` : matchId;
  const inflight = runtime.inflight.get(inflightKey);
  if (inflight) return inflight;
  const pending = (async () => {
    if (!opts?.force) {
      const cached = await sharedCache.getJSON<Record<string, unknown>>(cacheKey(matchId));
      if (cached && typeof cached === 'object') return cached;
    }
    const json = await apiTennisCall({ method: 'get_odds', match_key: matchId });
    const result = json?.result;
    const raw =
      result && typeof result === 'object'
        ? ((result[matchId] ?? result[Object.keys(result)[0] ?? '']) as Record<string, unknown> | undefined)
        : null;
    if (!raw || typeof raw !== 'object') return null;
    await sharedCache.setJSON(cacheKey(matchId), raw, ODDS_CACHE_TTL_SECONDS);
    return raw;
  })();
  runtime.inflight.set(inflightKey, pending);
  try {
    return await pending;
  } finally {
    runtime.inflight.delete(inflightKey);
  }
}

function mergeOuLineLists(primary: TennisOuLine[], extra: TennisOuLine[]): TennisOuLine[] {
  const byLine = new Map<string, TennisOuLine>();
  for (const row of [...primary, ...extra]) {
    const n = Number.parseFloat(row.line);
    if (!Number.isFinite(n)) continue;
    const key = String(n);
    const prev = byLine.get(key);
    if (!prev) {
      byLine.set(key, { line: key, over: row.over, under: row.under });
      continue;
    }
    byLine.set(key, {
      line: key,
      over: prev.over !== 'N/A' ? prev.over : row.over,
      under: prev.under !== 'N/A' ? prev.under : row.under,
    });
  }
  return [...byLine.values()].sort((a, b) => Number.parseFloat(a.line) - Number.parseFloat(b.line));
}

/** Both sources' extra markets; where both price the same selection, the first source's price stays. */
function mergeExtraMarkets(a: TennisExtraMarket[] | undefined, b: TennisExtraMarket[] | undefined): TennisExtraMarket[] {
  const out = new Map<string, TennisExtraMarket>();
  for (const m of [...(a ?? []), ...(b ?? [])]) {
    const key = `${m.market}|${m.selection}|${m.line ?? ''}`;
    if (!out.has(key)) out.set(key, m);
  }
  return [...out.values()];
}

function mergeBookRows(primary: TennisBookRow[], extra: TennisBookRow[]): TennisBookRow[] {
  const byKey = new Map<string, TennisBookRow>();
  const displayName = (name: string) => getBookmakerInfo(name).name;
  const regionOf = (row: TennisBookRow) => row.region ?? getBookmakerRegion(row.name);
  const mergeKey = (row: TennisBookRow) => `${displayName(row.name).toLowerCase()}::${regionOf(row)}`;
  for (const row of [...primary, ...extra]) {
    const key = mergeKey(row);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...row, name: displayName(row.name), region: regionOf(row) });
      continue;
    }
    const spreadLines = filterTennisOuLines('spread', mergeOuLineLists(prev.SpreadLines, row.SpreadLines));
    const totalLines = filterTennisOuLines('totalGames', mergeOuLineLists(prev.TotalLines, row.TotalLines));
    const gamesWonLines = filterTennisOuLines('gamesWon', mergeOuLineLists(prev.GamesWonLines, row.GamesWonLines));
    const gamesLostLines = filterTennisOuLines('gamesLost', mergeOuLineLists(prev.GamesLostLines, row.GamesLostLines));
    const totalSetsLines = filterTennisOuLines('totalSets', mergeOuLineLists(prev.TotalSetsLines, row.TotalSetsLines));
    const setsWonLines = filterTennisOuLines(
      'setsWon',
      mergeOuLineLists(prev.SetsWonLines ?? [], row.SetsWonLines ?? [])
    );
    const setsLostLines = filterTennisOuLines(
      'setsWon',
      mergeOuLineLists(prev.SetsLostLines ?? [], row.SetsLostLines ?? [])
    );
    const extraMarkets = mergeExtraMarkets(prev.extraMarkets, row.extraMarkets);
    byKey.set(key, {
      name: prev.name,
      region: prev.region ?? regionOf(row),
      ...(extraMarkets.length ? { extraMarkets } : {}),
      H2H: {
        home: prev.H2H.home !== 'N/A' ? prev.H2H.home : row.H2H.home,
        away: prev.H2H.away !== 'N/A' ? prev.H2H.away : row.H2H.away,
      },
      Spread: pickMainLine(spreadLines) ?? emptyOu(),
      Total: pickMainLine(totalLines) ?? emptyOu(),
      GamesWon: pickMainLine(gamesWonLines) ?? emptyOu(),
      GamesLost: pickMainLine(gamesLostLines) ?? emptyOu(),
      TotalSets: pickMainLine(totalSetsLines) ?? emptyOu(),
      SpreadLines: spreadLines,
      TotalLines: totalLines,
      GamesWonLines: gamesWonLines,
      GamesLostLines: gamesLostLines,
      TotalSetsLines: totalSetsLines,
      SetsWon: setsWonLines[0] ?? emptyOu(),
      SetsLost: setsLostLines[0] ?? emptyOu(),
      SetsWonLines: setsWonLines,
      SetsLostLines: setsLostLines,
    });
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** API-Tennis get_odds → book rows. Extra AU books are merged separately in refresh. */
function booksFromApiTennis(raw: Record<string, unknown> | null): TennisBookRow[] {
  return raw ? parseMatchMarkets(raw) : [];
}

function presentSnapshot(snapshot: TennisOddsSnapshot, next: TennisNextGame): TennisMatchOdds {
  const playerIsHome = Boolean(next.playerIsHome);
  return {
    matchId: snapshot.matchId,
    homeTeam: playerIsHome ? next.homeName : next.awayName,
    awayTeam: playerIsHome ? next.awayName : next.homeName,
    bookmakers: orientBooksForPlayer(snapshot.bookmakers, playerIsHome),
    fetchedAt: snapshot.fetchedAt,
  };
}

async function writeSnapshot(
  next: TennisNextGame,
  books: TennisBookRow[],
  extra?: { oddsApiEventId?: string; sportKey?: string | null }
): Promise<TennisOddsSnapshot> {
  const slimBooks = tennisAustralianBet365(books).map((book) => {
    if (!book.extraMarkets?.length) return book;
    const { extraMarkets: _extra, ...rest } = book;
    return rest;
  });
  const snapshot: TennisOddsSnapshot = {
    matchId: String(next.matchId),
    homeName: next.homeName,
    awayName: next.awayName,
    bookmakers: slimBooks,
    fetchedAt: new Date().toISOString(),
    oddsApiEventId: extra?.oddsApiEventId,
    commenceTime: next.tipoff,
    tour: next.tour,
    tournamentName: next.tournamentName,
    sportKey: extra?.sportKey ?? null,
  };
  await sharedCache.setJSON(snapshotKey(snapshot.matchId), snapshot, SNAPSHOT_TTL_SECONDS);
  return snapshot;
}

type StoredSnapshot = TennisOddsSnapshot & { bet365Au?: TennisBookRow | null };

/** Older snapshots kept the AU bet365 row apart and the international one whole; both get merged on the way out. */
function decodeSnapshot(snapshot: StoredSnapshot | null): TennisOddsSnapshot | null {
  if (!snapshot || (snapshot.bookmakers != null && !Array.isArray(snapshot.bookmakers))) return null;
  const { bet365Au, ...rest } = snapshot;
  const books = [...(rest.bookmakers ?? []), ...(bet365Au ? [bet365Au] : [])];
  return { ...rest, bookmakers: tennisAustralianBet365(books) };
}

async function getSnapshot(matchId: string): Promise<TennisOddsSnapshot | null> {
  return decodeSnapshot(await sharedCache.getJSON<StoredSnapshot>(snapshotKey(matchId)));
}

export async function readTennisOddsSnapshots(ids: string[]): Promise<Array<TennisOddsSnapshot | null>> {
  const keys = ids.map((id) => String(id || '').trim());
  const stored = await sharedCache.getJSONMany<StoredSnapshot>(keys.filter(Boolean).map(snapshotKey));
  let index = 0;
  return keys.map((id) => {
    if (!id) return null;
    const raw = stored[index++];
    try {
      const snapshot = decodeSnapshot(raw);
      return snapshot?.bookmakers?.length ? snapshot : null;
    } catch {
      // A malformed legacy book must not hide the other matches on the board.
      return null;
    }
  });
}

export async function readTennisOddsSnapshot(matchId: string): Promise<TennisOddsSnapshot | null> {
  const id = String(matchId || '').trim();
  if (!id) return null;
  const snapshot = await getSnapshot(id);
  return snapshot?.bookmakers?.length ? snapshot : null;
}

export async function listTennisOddsIndex(): Promise<TennisOddsIndexMatch[]> {
  const index = await sharedCache.getJSON<{ matches?: TennisOddsIndexMatch[] }>(ODDS_INDEX_KEY);
  return Array.isArray(index?.matches) ? index.matches : [];
}

async function writeOddsIndex(matches: TennisOddsIndexMatch[]): Promise<void> {
  await sharedCache.setJSON(
    ODDS_INDEX_KEY,
    { fetchedAt: new Date().toISOString(), matches },
    SNAPSHOT_TTL_SECONDS
  );
}

/** 0 = ATP/WTA main tour, 1 = Challenger, 2 = ITF. */
export function tennisRefreshTier(game: Pick<TennisNextGame, 'eventType' | 'tournamentName'>): number {
  const type = String(game.eventType || '').toLowerCase();
  if (type.includes('itf')) return 2;
  if (type.includes('challenger')) return 1;
  if (/^(atp|wta) singles$/.test(type.trim())) return 0;
  if (/^[MW]\d{2,3}\b/.test(String(game.tournamentName || '').trim())) return 2;
  return type ? 1 : 0;
}

/** The snapshot cap is filled main tour first; time order alone hands it to the ITF morning slate. */
export function pickRefreshTargets(games: TennisNextGame[]): TennisNextGame[] {
  return games
    .map((game, order) => ({ game, order }))
    .sort(
      (a, b) =>
        Number(b.game.live) - Number(a.game.live) ||
        tennisRefreshTier(a.game) - tennisRefreshTier(b.game) ||
        a.order - b.order
    )
    .slice(0, MAX_SNAPSHOT_MATCHES)
    .map(({ game }) => game);
}

function refreshInflightRuntime(): {
  inflight: Promise<TennisOddsRefreshResult> | null;
} {
  const g = globalThis as typeof globalThis & {
    __tennisOddsRefresh?: { inflight: Promise<TennisOddsRefreshResult> | null };
  };
  if (!g.__tennisOddsRefresh) g.__tennisOddsRefresh = { inflight: null };
  return g.__tennisOddsRefresh;
}

function keepOddsIndexMatch(row: TennisOddsIndexMatch, upcoming: TennisNextGame[]): boolean {
  return tennisOddsMatchStillOnBoard({
    homeName: row.homeName,
    awayName: row.awayName,
    matchId: row.matchId,
    commenceTime: row.commenceTime,
    playerNextGame: tennisFindUpcomingForListedMatch(upcoming, {
      matchId: row.matchId,
      homeName: row.homeName,
      awayName: row.awayName,
    }),
  });
}

export async function syncTennisCommenceTimesFromUpcoming(): Promise<{ updated: number }> {
  const upcoming = await listUniqueUpcomingTennisGames({ waitForFresh: false });
  const index = await listTennisOddsIndex();
  if (!index.length) return { updated: 0 };
  const boardable = upcoming.length ? index.filter((row) => keepOddsIndexMatch(row, upcoming)) : index;
  let updated = 0;
  const nextIndex = boardable.map((row) => {
    const tip = tennisCommenceTimeForMatch(upcoming, {
      matchId: row.matchId,
      homeName: row.homeName,
      awayName: row.awayName,
    });
    if (tip && tip !== row.commenceTime) {
      updated += 1;
      return { ...row, commenceTime: tip };
    }
    return row;
  });
  if (updated || nextIndex.length !== index.length) await writeOddsIndex(nextIndex);
  await Promise.all(
    nextIndex.map(async (row) => {
      const tip = tennisCommenceTimeForMatch(upcoming, {
        matchId: row.matchId,
        homeName: row.homeName,
        awayName: row.awayName,
      });
      if (!tip) return;
      const snap = await readTennisOddsSnapshot(row.matchId);
      if (!snap || snap.commenceTime === tip) return;
      await sharedCache.setJSON(snapshotKey(row.matchId), { ...snap, commenceTime: tip }, SNAPSHOT_TTL_SECONDS);
    })
  );
  return { updated };
}

function oddsIndexCoversUpcoming(
  index: TennisOddsIndexMatch[],
  upcoming: TennisNextGame[]
): boolean {
  if (!upcoming.length) return true;
  return upcoming.every((game) => {
    const matchId = String(game.matchId || '').trim();
    return index.some(
      (row) =>
        (matchId && row.matchId === matchId) ||
        tennisPairingMatches(row.homeName, row.awayName, game.homeName, game.awayName)
    );
  });
}

/** Keep serving the last good board; never rewrite the odds index or delete the props list. */
async function keepPreviousTennisBoard(
  previous: TennisOddsRefreshMeta | null,
  opts: {
    keepReason: string;
    upcoming: number;
    extraBooks?: Record<string, number>;
  }
): Promise<TennisOddsRefreshResult> {
  const meta: TennisOddsRefreshMeta = {
    fetchedAt: previous?.fetchedAt || new Date().toISOString(),
    upcoming: opts.upcoming || previous?.upcoming || 0,
    snapshots: previous?.snapshots || 0,
    oddsApiSports: 0,
    oddsApiEvents: 0,
    matchIds: previous?.matchIds,
    extraBooks: opts.extraBooks,
    keptPrevious: true,
    keepReason: opts.keepReason,
  };
  await sharedCache.setJSON(
    REFRESH_META_KEY,
    { ...meta, fetchedAt: new Date().toISOString() },
    SNAPSHOT_TTL_SECONDS
  );
  return { ...meta, skipped: false };
}

/** True when a refresh would replace a healthy board with almost nothing (transient API miss). */
function tennisRefreshTooThin(snapshots: number, previous: TennisOddsRefreshMeta | null): boolean {
  if (snapshots <= 0) return true;
  const prev = previous?.snapshots ?? 0;
  if (prev < 10) return false;
  return snapshots < Math.max(5, Math.floor(prev * 0.25));
}

/**
 * Rebuild tennis odds snapshots from API-Tennis get_odds (+ AU extra books).
 * Does not use The Odds API (ODDS_API_KEY) — that is unused for the props board.
 * Empty / catastrophic runs keep the previous index and props list intact.
 */
export async function refreshTennisOddsSnapshots(opts?: {
  force?: boolean;
}): Promise<TennisOddsRefreshResult> {
  const runtime = refreshInflightRuntime();
  if (runtime.inflight) return runtime.inflight;
  runtime.inflight = (async () => {
    const previous = await sharedCache.getJSON<TennisOddsRefreshMeta>(REFRESH_META_KEY);
    const ageMs = previous?.fetchedAt ? Date.now() - Date.parse(previous.fetchedAt) : Number.POSITIVE_INFINITY;
    await warmTennisUpcomingFixtures({ force: true });
    const upcoming = await listUniqueUpcomingTennisGames({ waitForFresh: false });
    const index = await listTennisOddsIndex();
    const slateUnchanged = oddsIndexCoversUpcoming(index, upcoming);
    if (!opts?.force && Number.isFinite(ageMs) && ageMs < MIN_REFRESH_MS && previous && slateUnchanged) {
      try {
        await syncTennisCommenceTimesFromUpcoming();
      } catch {
        /* keep serving odds; times refresh on the upcoming cron */
      }
      return { ...previous, skipped: true };
    }

    // API-Tennis can be empty while AU books still price Challenger/ITF singles.
    // Keep serving orphans from odds-api.net instead of freezing the prior board.
    const targets = upcoming.length ? pickRefreshTargets(upcoming) : [];
    const extra: ExtraTennisBooks = await fetchExtraTennisBooks(targets).catch(() => ({
      rows: new Map(),
      counts: {},
      orphans: [],
    }));
    const orphanGames = extra.orphans.map((row) => row.game);
    const refreshGames = [...targets, ...orphanGames];
    if (!refreshGames.length) {
      return keepPreviousTennisBoard(previous, {
        keepReason: upcoming.length ? 'targets_empty' : 'upcoming_empty',
        upcoming: upcoming.length,
        extraBooks: extra.counts,
      });
    }
    let snapshots = 0;
    const pricedIds = new Set<string>();
    for (let i = 0; i < refreshGames.length; i += 4) {
      const batch = refreshGames.slice(i, i + 4);
      await Promise.all(
        batch.map(async (game) => {
          const matchId = String(game.matchId || '').trim();
          if (!matchId) return;
          let books: TennisBookRow[] = [];
          if (!isTennisOddsNetMatchId(matchId)) {
            const raw = await fetchRawOdds(matchId, { force: true });
            books = booksFromApiTennis(raw);
          }
          const extraRows = extra.rows.get(matchId);
          if (extraRows?.length) books = mergeBookRows(books, extraRows);
          if (!books.length) return;
          await writeSnapshot(game, books);
          pricedIds.add(matchId);
          snapshots += 1;
        })
      );
    }

    if (tennisRefreshTooThin(snapshots, previous)) {
      return keepPreviousTennisBoard(previous, {
        keepReason: snapshots === 0 ? 'snapshots_empty' : 'snapshots_too_thin',
        upcoming: upcoming.length,
        extraBooks: extra.counts,
      });
    }

    const indexMatches: TennisOddsIndexMatch[] = [];
    const seen = new Set<string>();
    const upcomingForIndex = [...upcoming, ...orphanGames];
    for (const game of refreshGames) {
      const matchId = String(game.matchId || '').trim();
      if (!matchId || seen.has(matchId) || !pricedIds.has(matchId)) continue;
      seen.add(matchId);
      indexMatches.push({
        matchId,
        homeName: game.homeName,
        awayName: game.awayName,
        commenceTime: game.tipoff,
        tour: game.tour,
        tournamentName: game.tournamentName,
      });
    }
    // Challenger/ITF oddsnet orphans flicker off the props board when a refresh prices
    // the main tour but misses this cycle's orphan pull (quota/timeout/cap). Keep prior
    // oddsnet index rows that still have snapshots and a tip still on the board — unless
    // API-Tennis (or another non-oddsnet id) already covers the same pairing, which would
    // paint the same "To Win a Set" market twice on production Redis.
    for (const row of index) {
      const matchId = String(row.matchId || '').trim();
      if (!matchId || seen.has(matchId) || !isTennisOddsNetMatchId(matchId)) continue;
      if (!keepOddsIndexMatch(row, upcomingForIndex)) continue;
      const coveredByCanonical = indexMatches.some(
        (other) =>
          !isTennisOddsNetMatchId(other.matchId) &&
          tennisPairingMatches(row.homeName, row.awayName, other.homeName, other.awayName)
      );
      if (coveredByCanonical) continue;
      const snap = await getSnapshot(matchId);
      if (!snap?.bookmakers?.length) continue;
      seen.add(matchId);
      indexMatches.push(row);
    }
    const boardable = indexMatches.filter((row) => keepOddsIndexMatch(row, upcomingForIndex));
    if (!boardable.length) {
      return keepPreviousTennisBoard(previous, {
        keepReason: 'index_empty_after_filter',
        upcoming: upcoming.length,
        extraBooks: extra.counts,
      });
    }

    await writeOddsIndex(boardable);
    await Promise.all([
      deleteTennisPlayerPropsListCache(),
      sharedCache.deleteJSON('tennis_props_empty_atp_v1'),
      sharedCache.deleteJSON('tennis_props_empty_wta_v1'),
      sharedCache.deleteJSON('tennis_props_empty_all_v1'),
    ]).catch(() => undefined);
    const meta: TennisOddsRefreshMeta = {
      fetchedAt: new Date().toISOString(),
      upcoming: upcoming.length,
      snapshots,
      oddsApiSports: 0,
      oddsApiEvents: 0,
      matchIds: boardable.map((row) => row.matchId),
      extraBooks: extra.counts,
    };
    await sharedCache.setJSON(REFRESH_META_KEY, meta, SNAPSHOT_TTL_SECONDS);
    return { ...meta, skipped: false };
  })();
  try {
    return await runtime.inflight;
  } finally {
    runtime.inflight = null;
  }
}

function snapshotHasChartLines(snapshot: TennisOddsSnapshot | null | undefined): boolean {
  return Boolean(
    snapshot?.bookmakers?.some(
      (book) =>
        (book.TotalLines?.length || 0) > 0 ||
        (book.SpreadLines?.length || 0) > 0 ||
        (book.GamesWonLines?.length || 0) > 0 ||
        (book.GamesLostLines?.length || 0) > 0
    )
  );
}

function presentIfUseful(
  snapshot: TennisOddsSnapshot | null | undefined,
  next: TennisNextGame | null
): TennisMatchOdds | null {
  if (!snapshot?.bookmakers?.length || !next) return null;
  return presentSnapshot(snapshot, next);
}

export async function getTennisMatchOddsForPlayer(opts: {
  playerId?: string | null;
  playerName?: string | null;
  opponentName?: string | null;
}): Promise<TennisMatchOdds | null> {
  const playerId = String(opts.playerId || '').trim();
  const playerName = String(opts.playerName || '').trim();
  const opponentName = String(opts.opponentName || '').trim();
  if (!playerId && !playerName) return null;
  const fixture = await getTennisNextGame({
    playerId,
    playerName,
    opponentName: opponentName || null,
  });
  const fixtureId = String(fixture?.matchId || '').trim();
  const fixtureSnapshot = fixtureId ? await getSnapshot(fixtureId) : null;
  const fromOdds = await findTennisNextGameFromOdds({
    playerName: playerName || fixture?.homeName || fixture?.awayName,
    opponentName: opponentName || fixture?.opponent,
    tour: fixture?.tour,
    tipoff: fixture?.tipoff,
  });
  const oddsId = String(fromOdds?.matchId || '').trim();
  const oddsSnapshot =
    fromOdds && oddsId && oddsId !== fixtureId ? await getSnapshot(oddsId) : null;
  const fixturePriced = presentIfUseful(fixtureSnapshot, fixture);
  const oddsPriced = presentIfUseful(oddsSnapshot, fromOdds);
  if (snapshotHasChartLines(fixtureSnapshot) && fixturePriced) return fixturePriced;
  if (snapshotHasChartLines(oddsSnapshot) && oddsPriced) return oddsPriced;
  return fixturePriced || oddsPriced;
}

function sameTennisTipoff(a?: string | null, b?: string | null): boolean {
  const left = Date.parse(String(a || ''));
  const right = Date.parse(String(b || ''));
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
  return Math.abs(left - right) <= 3 * 60 * 60 * 1000;
}

export async function findTennisNextGameFromOdds(opts: {
  playerName?: string | null;
  opponentName?: string | null;
  tour?: string | null;
  tipoff?: string | null;
}): Promise<TennisNextGame | null> {
  const playerName = String(opts.playerName || '').trim();
  if (!playerName) return null;
  const opponentName = String(opts.opponentName || '').trim();
  const tipoff = String(opts.tipoff || '').trim();
  const tourWant = String(opts.tour || '').trim().toUpperCase();
  const [index, catalog] = await Promise.all([listTennisOddsIndex(), readOddsApiTennisCatalog()]);
  type OddsSide = {
    homeName: string;
    awayName: string;
    commenceTime?: string | null;
    tournamentName?: string | null;
    sportKey?: string | null;
    matchId: string;
  };
  const rows: OddsSide[] = [
    ...index.map((row) => ({
      homeName: row.homeName,
      awayName: row.awayName,
      commenceTime: row.commenceTime || null,
      tournamentName: row.tournamentName || null,
      sportKey: row.sportKey || null,
      matchId: row.matchId,
    })),
    ...(catalog?.matches || []).map((match) => ({
      homeName: match.homeTeam,
      awayName: match.awayTeam,
      commenceTime: match.commenceTime || null,
      tournamentName: match.sportTitle || null,
      sportKey: match.sportKey || null,
      matchId: `odds:${match.eventId}`,
    })),
  ];
  const involves = (home: string, away: string, name: string) =>
    tennisFixtureNamesMatch(home, name) || tennisFixtureNamesMatch(away, name);
  const seen = new Set<string>();
  const matched: OddsSide[] = [];
  const playerOnly: OddsSide[] = [];
  for (const row of rows) {
    const key = `${row.matchId}|${row.homeName}|${row.awayName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!involves(row.homeName, row.awayName, playerName)) continue;
    if (tourWant === 'ATP' || tourWant === 'WTA') {
      const blob = `${row.sportKey || ''} ${row.tournamentName || ''}`.toLowerCase();
      if (blob.includes('wta') || blob.includes('atp')) {
        const tour = tennisTourFromOdds(row.sportKey, row.tournamentName);
        if (tour !== tourWant) continue;
      }
    }
    if (!opponentName || involves(row.homeName, row.awayName, opponentName)) matched.push(row);
    else playerOnly.push(row);
  }
  const sameTime = tipoff ? playerOnly.filter((row) => sameTennisTipoff(row.commenceTime, tipoff)) : [];
  const hits = matched.length ? matched : tipoff ? sameTime : playerOnly;
  const picked = [...hits].sort((a, b) => {
    const ta = Date.parse(String(a.commenceTime || '')) || Number.POSITIVE_INFINITY;
    const tb = Date.parse(String(b.commenceTime || '')) || Number.POSITIVE_INFINITY;
    return ta - tb;
  })[0];
  if (!picked) return null;
  const playerIsHome = tennisFixtureNamesMatch(picked.homeName, playerName);
  const tournamentName = picked.tournamentName || null;
  return {
    opponent: playerIsHome ? picked.awayName : picked.homeName,
    opponentId: null,
    opponentIoc: null,
    opponentRank: null,
    opponentLogo: null,
    tipoff: picked.commenceTime || null,
    live: false,
    isGrandSlam: /_open$|_french_open|_wimbledon|_us_open|_australian_open/i.test(
      String(picked.sportKey || '')
    ),
    tour: tennisTourFromOdds(picked.sportKey, tournamentName),
    tournamentName,
    tournamentKey: null,
    surface: lookupTennisSurface(tournamentName),
    round: null,
    matchId: picked.matchId,
    status: null,
    playerIsHome,
    homeName: picked.homeName,
    awayName: picked.awayName,
    playerSeed: null,
    opponentSeed: null,
    topSeedName: null,
    topSeedId: null,
  };
}

