/**
 * Average EV of the Australian over/unders on screen against the sharp price (Pinnacle / Betfair,
 * plus ProphetX on NBA props).
 * Sharp margin is removed the same way as the EV tool. Two-way prices only: a "20+" milestone has no
 * under, so its margin can't be measured.
 */
import { getBookmakerRegion } from '@/lib/bookmakers';
import { americanToDecimal } from '@/lib/currencyUtils';
import { canonBook, displayBook, isSharpBook, isSoftBook } from '@/lib/tools/books';
import { evFraction, saneTwoWay, sharpFairProbs } from '@/lib/tools/math';

export type SharpEvMarket = 'h2h' | 'spread' | 'total';

type OuRow = { line: string; over: string; under: string; kind?: string };
type GameRow = {
  name: string;
  H2H?: { home: string; away: string };
  Spread?: OuRow;
  Total?: OuRow;
  SpreadLines?: OuRow[];
  TotalLines?: OuRow[];
};

/** Decimal prices for both sides at one line: over/under, or home/away (line null for head to head). */
export type EvLine = { line: number | null; a: number; b: number };
export type EvBook = { name: string; lines: EvLine[] };

export type SharpEvSide = { ev: number; avgOdds: number; fairOdds: number };
export type SharpEv = {
  line: number | null;
  /** [over, under] or [home, away]. */
  sides: [SharpEvSide, SharpEvSide];
  books: number;
  sharp: string[];
};

/** An "average" needs more than one book. */
const MIN_BOOKS = 2;
/**
 * An exchange market wider than this is too thin to be a fair price (and Betfair's sportsbook has ~7%).
 * ProphetX props within 5% sat about one point from Pinnacle; past 10% they drifted several.
 */
const MAX_EXCHANGE_OVERROUND: Record<string, number> = { betfair: 1.04, prophetx: 1.05 };
/** Sharp and Australian books never disagree this much on a real market: sides swapped or a stale line. */
const MAX_PROB_GAP = 0.15;

function decimal(raw: string | undefined): number | null {
  const n = Number(String(raw ?? '').replace(/[^0-9.+-]/g, '') || NaN);
  return Number.isFinite(n) && n !== 0 ? americanToDecimal(n) : null;
}

function evLines(rows: Array<OuRow | undefined>): EvLine[] {
  const out = new Map<number, EvLine>();
  for (const row of rows) {
    if (!row || row.kind === 'milestone') continue;
    const line = Number.parseFloat(row.line);
    const a = decimal(row.over);
    const b = decimal(row.under);
    if (!Number.isFinite(line) || a == null || b == null || out.has(line)) continue;
    out.set(line, { line, a, b });
  }
  return [...out.values()];
}

export function evBooksFromLines<T extends { name: string }>(books: T[], linesOf: (book: T) => OuRow[]): EvBook[] {
  return books.map((book) => ({ name: book.name, lines: evLines(linesOf(book)) }));
}

/** Spread lines are the home team's; over is the home price. */
export function evBooksFromGame(books: GameRow[], market: SharpEvMarket): EvBook[] {
  return books.map((book) => {
    if (market === 'spread') return { name: book.name, lines: evLines([book.Spread, ...(book.SpreadLines ?? [])]) };
    if (market === 'total') return { name: book.name, lines: evLines([book.Total, ...(book.TotalLines ?? [])]) };
    const a = decimal(book.H2H?.home);
    const b = decimal(book.H2H?.away);
    return { name: book.name, lines: a != null && b != null ? [{ line: null, a, b }] : [] };
  });
}

/** Whether a sharp book's pair of decimal prices is tight enough to be a fair price. */
export function sharpUsable(book: string, a: number, b: number): boolean {
  return saneTwoWay(a, b) && 1 / a + 1 / b <= (MAX_EXCHANGE_OVERROUND[canonBook(book)] ?? Infinity);
}

/** ProphetX is a reference for this badge only, so it stays out of the tools' own sharp list. */
const isReference = (name: string) => isSharpBook(name) || canonBook(name) === 'prophetx';

const isUserBook = (name: string) => !isReference(name) && (isSoftBook(name) || getBookmakerRegion(name) === 'au');
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

function evAtLine(books: EvBook[], line: number | null): SharpEv | null {
  const sharp: Array<{ name: string; pair: [number, number] }> = [];
  const user: Array<[number, number]> = [];
  for (const book of books) {
    const row = book.lines.find((l) => l.line === line);
    if (!row) continue;
    if (isReference(book.name)) {
      if (sharpUsable(book.name, row.a, row.b)) sharp.push({ name: displayBook(book.name), pair: [row.a, row.b] });
    } else if (isUserBook(book.name)) {
      const overround = 1 / row.a + 1 / row.b;
      if (overround > 0.95 && overround < 1.3) user.push([row.a, row.b]);
    }
  }
  const fair = sharpFairProbs(sharp.map((s) => s.pair));
  if (!fair) return null;
  const agreeing = user.filter(([a, b]) => Math.abs(1 / a / (1 / a + 1 / b) - fair[0]) <= MAX_PROB_GAP);
  if (agreeing.length < MIN_BOOKS || agreeing.length * 2 <= user.length) return null;
  const side = (i: 0 | 1): SharpEvSide | null => {
    const avgOdds = mean(agreeing.map((pair) => pair[i]));
    const ev = evFraction(avgOdds, fair[i]);
    return ev == null ? null : { ev, avgOdds, fairOdds: 1 / fair[i] };
  };
  const a = side(0);
  const b = side(1);
  if (!a || !b) return null;
  return { line, sides: [a, b], books: agreeing.length, sharp: [...new Set(sharp.map((s) => s.name))] };
}

/**
 * EV at the line on the chart. When the sharp book doesn't price that line, the nearest line it does
 * price is used and returned as `line`, so the badge always names the line it is about.
 */
export function sharpEv(books: EvBook[], currentLine: number | null | undefined): SharpEv | null {
  const lines = new Set<number | null>();
  for (const book of books) if (isReference(book.name)) for (const l of book.lines) lines.add(l.line);
  const options = [...lines].map((line) => evAtLine(books, line)).filter((r): r is SharpEv => r != null);
  const distance = (r: SharpEv) => (currentLine == null || r.line == null ? 0 : Math.abs(r.line - currentLine));
  options.sort((x, y) => distance(x) - distance(y) || y.books - x.books);
  return options[0] ?? null;
}
