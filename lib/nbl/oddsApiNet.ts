/**
 * NBL markets from odds-api.net: player lines (Sportsbet / TAB / Bet365 / Unibet) and the
 * Australian books' game head to head, line and total.
 */

import { officialNblClubName } from '@/lib/nblTeamCanonical';
import type { NblBookRow, NblGameOdds } from '@/lib/nbl/oddsTypes';

type OddsNetMarket = {
  canonicalMarket?: string;
  rawName?: string;
  name?: string;
  line?: number;
  period?: string;
  isActive?: boolean;
  moreInfo?: { player?: string };
  selections?: Array<{
    canonicalOutcome?: string;
    rawName?: string;
    name?: string;
    odds?: number;
    line?: number;
    isActive?: boolean;
    moreInfo?: { player?: string };
  }>;
};

type OddsNetGame = {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  bookmakers: Array<{ name: string; markets: OddsNetMarket[] }>;
};

const BASE = 'https://api.odds-api.net/v1';

/** Priority AU books for player props — keep the query short; coverage can still add. */
const PRIORITY_BOOKS = [
  'sportsbet',
  'tab',
  'unibet',
  'bet365',
  'betr',
  'betright',
  'playup',
  'picklebet',
  'pointsbet',
  'tabtouch',
  'palmerbet',
  'neds',
  'ladbrokes',
  'dabble',
  'betgoodwin',
] as const;

const BOOK_NAMES: Record<string, string> = {
  sportsbet: 'Sportsbet',
  tab: 'TAB',
  tabtouch: 'TABtouch',
  unibet: 'Unibet',
  unibetau: 'Unibet',
  bet365: 'Bet365',
  betr: 'Betr',
  betright: 'Bet Right',
  playup: 'PlayUp',
  picklebet: 'Picklebet',
  pointsbet: 'PointsBet',
  pointsbetau: 'PointsBet',
  palmerbet: 'Palmerbet',
  betgoodwin: 'BetGoodwin',
  neds: 'Neds',
  ladbrokes: 'Ladbrokes',
  dabble: 'Dabble',
  betmgm: 'BetMGM',
  caesars: 'Caesars',
  bwin: 'Bwin',
  cloudbet: 'Cloudbet',
  virginbet: 'Virgin Bet',
};

type MetricCanon = { stat: string; canon: string; noun: string };
const METRIC_TO_CANON: Record<string, MetricCanon> = {
  'player points': { stat: 'points', canon: 'PLAYER_POINTS', noun: 'points' },
  points: { stat: 'points', canon: 'PLAYER_POINTS', noun: 'points' },
  'player rebounds': { stat: 'rebounds', canon: 'PLAYER_REBOUNDS', noun: 'rebounds' },
  rebounds: { stat: 'rebounds', canon: 'PLAYER_REBOUNDS', noun: 'rebounds' },
  'player assists': { stat: 'assists', canon: 'PLAYER_ASSISTS', noun: 'assists' },
  assists: { stat: 'assists', canon: 'PLAYER_ASSISTS', noun: 'assists' },
  'player threes': { stat: 'threeMade', canon: 'PLAYER_THREES_MADE', noun: 'threes' },
  'player threes made': { stat: 'threeMade', canon: 'PLAYER_THREES_MADE', noun: 'threes' },
  threes: { stat: 'threeMade', canon: 'PLAYER_THREES_MADE', noun: 'threes' },
  'three pointers': { stat: 'threeMade', canon: 'PLAYER_THREES_MADE', noun: 'threes' },
  'player pra': { stat: 'pra', canon: 'PLAYER_PRA', noun: 'PRA' },
  'player pr': { stat: 'pr', canon: 'PLAYER_PR', noun: 'PR' },
  'player pa': { stat: 'pa', canon: 'PLAYER_PA', noun: 'PA' },
  'player ra': { stat: 'ra', canon: 'PLAYER_RA', noun: 'RA' },
};

type OddsApiEvent = {
  event_id?: string | number;
  id?: string | number;
  home_team?: string;
  away_team?: string;
  home?: string;
  away?: string;
  start_time?: number;
  commence_time?: string | number;
  event_state?: string;
};

export type OddsApiItem = {
  bookmaker?: string;
  bet_type?: string;
  player_name?: string;
  selection_name?: string;
  metric?: string;
  market_key?: string;
  /** Threshold only (e.g. "24.5" / "20+") — side is usually a separate field. */
  line?: string | number;
  side?: string;
  odds?: number;
  is_available?: boolean;
  main_line_eligible?: boolean;
  period?: string;
  period_str?: string;
};

/**
 * Game-line books, named as The Odds API titled them so stored history and line movement carry on.
 * TABtouch and PlayUp stay out, as they did on The Odds API.
 */
export const GAME_LINE_BOOKS: Record<string, string> = {
  sportsbet: 'SportsBet',
  tab: 'TAB',
  unibet: 'Unibet',
  bet365: 'Bet365 AU',
  pointsbet: 'PointsBet (AU)',
  ladbrokes: 'Ladbrokes',
  neds: 'Neds',
  betr: 'Betr',
  betright: 'Bet Right',
  dabble: 'Dabble AU',
  betfair: 'Betfair',
  palmerbet: 'Palmerbet',
  betgoodwin: 'BetGoodwin',
  betnation: 'BetNation',
  picklebet: 'Picklebet',
  betdeluxe: 'BetDeluxe',
};
/** Reference price for the dashboard's EV; same request, so no extra credit. */
const SHARP_LINE_BOOKS: Record<string, string> = { pinnacle: 'Pinnacle' };

function eventsFrom(payload: unknown): OddsApiEvent[] {
  if (Array.isArray(payload)) return payload as OddsApiEvent[];
  if (!payload || typeof payload !== 'object') return [];
  const p = payload as { items?: OddsApiEvent[]; events?: OddsApiEvent[]; data?: OddsApiEvent[] };
  if (Array.isArray(p.items)) return p.items;
  if (Array.isArray(p.events)) return p.events;
  if (Array.isArray(p.data)) return p.data;
  return [];
}

function commenceIso(ev: OddsApiEvent): string {
  if (typeof ev.start_time === 'number' && ev.start_time > 0) {
    return new Date(ev.start_time * 1000).toISOString();
  }
  if (typeof ev.commence_time === 'number' && ev.commence_time > 0) {
    return new Date(ev.commence_time * (ev.commence_time > 1e12 ? 1 : 1000)).toISOString();
  }
  if (typeof ev.commence_time === 'string' && ev.commence_time.trim()) {
    const t = Date.parse(ev.commence_time);
    if (Number.isFinite(t)) return new Date(t).toISOString();
  }
  return '';
}

function apiKey(): string {
  return String(process.env.ODDS_API_NET_KEY || process.env.ODDS_API_NET || '').trim();
}

async function playerPropBookmakers(): Promise<string> {
  const books = new Set<string>(PRIORITY_BOOKS);
  const coverage = await fetchJson(`${BASE}/coverage?sport=basketball&league=NBL&lookback_days=14`);
  const markets = Array.isArray((coverage as { markets?: Array<{ bet_type?: string; bookmaker?: string }> } | null)?.markets)
    ? (coverage as { markets: Array<{ bet_type?: string; bookmaker?: string }> }).markets
    : [];
  for (const row of markets) {
    const book = String(row.bookmaker || '').trim().toLowerCase();
    if (book && row.bet_type === 'player prop') books.add(book);
  }
  // Cap query size — oversized bookmakers lists have returned empty snapshots.
  const ordered = [...PRIORITY_BOOKS.filter((b) => books.has(b)), ...[...books].filter((b) => !(PRIORITY_BOOKS as readonly string[]).includes(b))];
  return ordered.slice(0, 24).join(',');
}

async function fetchEventPlayerPropItems(eventId: string | number, bookmakerParam: string): Promise<OddsApiItem[]> {
  const items: OddsApiItem[] = [];
  const tryFetch = async (withBooks: boolean) => {
    let cursor = '';
    for (let page = 0; page < 8; page += 1) {
      const qs = new URLSearchParams({
        types: 'player prop',
        limit: '500',
      });
      if (withBooks && bookmakerParam) qs.set('bookmakers', bookmakerParam);
      if (cursor) qs.set('cursor', cursor);
      const snap = await fetchJson(`${BASE}/events/${encodeURIComponent(String(eventId))}/odds/snapshot?${qs}`);
      const payload = snap as { items?: OddsApiItem[]; next_cursor?: string; complete?: boolean } | null;
      if (!payload) return;
      items.push(...(payload.items || []));
      if (!payload.next_cursor || payload.complete === true) break;
      cursor = payload.next_cursor;
    }
  };

  await tryFetch(true);
  if (!items.length) {
    // Fallback: no bookmakers filter (API pages by whole book).
    await tryFetch(false);
  }
  return items;
}

async function fetchJson(url: string): Promise<unknown> {
  const key = apiKey();
  if (!key) return null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { 'X-API-Key': key, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(25_000),
      });
      if (res.status === 429 || res.status === 503) {
        console.warn(`[odds-api.net NBL] ${res.status} retry ${attempt}/3`);
        if (attempt < 3) await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        console.warn(`[odds-api.net NBL] ${res.status} ${url}: ${body.slice(0, 180)}`);
        return null;
      }
      return res.json();
    } catch (err) {
      console.warn('[odds-api.net NBL] fetch fail', err instanceof Error ? err.message : err);
      if (attempt < 3) await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  return null;
}

function displayBook(raw: string | undefined): string | null {
  const key = String(raw || '').trim().toLowerCase();
  return BOOK_NAMES[key] || (key ? key.replace(/\b\w/g, (c) => c.toUpperCase()) : null);
}

function prettyPerson(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/^\|+|\|+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function isLikelyPlayerName(raw: string): boolean {
  const s = String(raw || '').trim();
  if (s.length < 3 || /\d/.test(s)) return false;
  if (/^(over|under|yes|no)$/i.test(s)) return false;
  if (/\b(points?|rebounds?|assists?|threes?|pts|reb|ast)\b/i.test(s)) return false;
  return /[a-z]/i.test(s);
}

function cleanSelectionPlayer(raw: string | undefined): string {
  let s = String(raw || '').trim();
  s = s.replace(/^\|+|\|+$/g, '').trim();
  s = s.replace(/^player\s+(points|rebounds|assists|threes|pra|pr|pa|ra)\s*[-–:]\s*/i, '');
  s = s.replace(/\s*\((?:match|game|1st half|2nd half|q\d)\)\s*$/i, '');
  s = s.replace(/\s*[-–]\s*\d+\+.*$/i, '');
  s = s.replace(/\s+\d+\+\s*.*$/i, '');
  s = s.replace(/\s+(over|under)\s+\d.*$/i, '');
  s = s.replace(/\s*\([^)]{1,6}\)\s*$/g, '');
  return prettyPerson(s);
}

function displayPlayer(item: OddsApiItem): string {
  const fromField = prettyPerson(item.player_name);
  if (isLikelyPlayerName(fromField)) return fromField;
  const fromSelection = cleanSelectionPlayer(item.selection_name);
  if (isLikelyPlayerName(fromSelection)) return fromSelection;
  return fromField;
}

function parseSideToken(raw: string | undefined): 'over' | 'under' | null {
  const s = String(raw || '')
    .trim()
    .toLowerCase();
  if (s === 'over' || s === 'o' || s === 'yes') return 'over';
  if (s === 'under' || s === 'u' || s === 'no') return 'under';
  return null;
}

/**
 * odds-api.net player props use `line` = threshold ("24.5" / "20+") and `side` = over|under.
 * Older payloads (and some books) still stuff "Over 24.5" into `line` or only into selection_name.
 * Milestones like 20+ arrive as over-only rows (often line "19.5" or "20" / "20+").
 */
export function parseNblOddsApiNetSideLine(
  item: Pick<OddsApiItem, 'line' | 'side' | 'selection_name'>
): { side: 'over' | 'under'; value: number } | null {
  const sideFromField = parseSideToken(item.side);
  const lineRaw = item.line;
  const lineStr = lineRaw == null ? '' : String(lineRaw).trim();

  if (lineStr) {
    const ouInline = lineStr.match(/^(over|under)\s+(\d+(?:\.\d+)?)\+?$/i);
    if (ouInline) {
      return {
        side: ouInline[1].toLowerCase() as 'over' | 'under',
        value: Number(ouInline[2]),
      };
    }
    const milestone = lineStr.match(/^(\d+(?:\.\d+)?)\+$/);
    if (milestone) {
      return { side: sideFromField || 'over', value: Number(milestone[1]) };
    }
    if (/^\d+(?:\.\d+)?$/.test(lineStr) && sideFromField) {
      return { side: sideFromField, value: Number(lineStr) };
    }
  }

  const selection = String(item.selection_name || '').trim();
  if (selection) {
    const ouSel = selection.match(/\b(over|under)\s+(\d+(?:\.\d+)?)\+?\b/i);
    if (ouSel) {
      return {
        side: ouSel[1].toLowerCase() as 'over' | 'under',
        value: Number(ouSel[2]),
      };
    }
    const msSel = selection.match(/\b(\d+(?:\.\d+)?)\+/);
    if (msSel) {
      return { side: sideFromField || parseSideToken(selection) || 'over', value: Number(msSel[1]) };
    }
  }

  if (lineStr && /^\d+(?:\.\d+)?$/.test(lineStr)) {
    // Last resort: numeric line with no side → treat as over (milestone-style).
    return { side: 'over', value: Number(lineStr) };
  }
  return null;
}

function parseSideLine(
  item: Pick<OddsApiItem, 'line' | 'side' | 'selection_name'>
): { side: 'over' | 'under'; value: number } | null {
  return parseNblOddsApiNetSideLine(item);
}

function itemMetricKey(item: OddsApiItem): string {
  return String(item.metric || item.market_key || '')
    .trim()
    .toLowerCase();
}

function itemPeriod(item: OddsApiItem): string {
  return String(item.period || item.period_str || '').trim();
}

function milestoneThreshold(value: number): number {
  return Math.abs(value - Math.round(value)) < 1e-6 ? value : Math.round(value + 0.5);
}

async function fetchNblEvents(): Promise<OddsApiEvent[]> {
  // Docs: without start_from the window starts at "now". Page with cursor until exhausted
  // and look back a few hours so same-day tips near the cutoff are not dropped.
  const startFrom = Math.floor(Date.now() / 1000) - 6 * 60 * 60;
  const startTo = Math.floor(Date.now() / 1000) + 14 * 24 * 60 * 60;
  const events: OddsApiEvent[] = [];
  let cursor = '';
  for (let page = 0; page < 20; page += 1) {
    const qs = new URLSearchParams({
      sport: 'basketball',
      league: 'NBL',
      limit: '100',
      start_from: String(startFrom),
      start_to: String(startTo),
    });
    if (cursor) qs.set('cursor', cursor);
    const pagePayload = await fetchJson(`${BASE}/events?${qs}`);
    const batch = eventsFrom(pagePayload);
    events.push(...batch);
    const next =
      pagePayload && typeof pagePayload === 'object'
        ? String((pagePayload as { next_cursor?: string | null }).next_cursor || '').trim()
        : '';
    if (!next || !batch.length) break;
    cursor = next;
  }
  return events;
}

export async function fetchOddsApiNetNblGames(): Promise<OddsNetGame[]> {
  if (!apiKey()) return [];
  const bookmakerParam = await playerPropBookmakers();
  const events = await fetchNblEvents();
  console.warn(`[odds-api.net NBL] events=${events.length} books=${bookmakerParam.split(',').filter(Boolean).length}`);
  const games: OddsNetGame[] = [];

  for (const ev of events) {
    const eventId = ev.event_id ?? ev.id;
    const homeRaw = ev.home_team || ev.home;
    const awayRaw = ev.away_team || ev.away;
    const home = officialNblClubName(homeRaw);
    const away = officialNblClubName(awayRaw);
    if (!home || !away || eventId == null) {
      if (eventId != null) {
        console.warn(
          `[odds-api.net NBL] skip event ${eventId}: teams "${homeRaw}" / "${awayRaw}" → ${home || 'NULL'} / ${away || 'NULL'}`
        );
      }
      continue;
    }
    const items = await fetchEventPlayerPropItems(eventId, bookmakerParam);

    const byBook = new Map<string, Map<string, { over?: OddsApiItem; under?: OddsApiItem; meta: MetricCanon; player: string; value: number; period: string }>>();
    let skippedNoMeta = 0;
    let skippedNoLine = 0;
    let skippedNoPlayer = 0;
    for (const item of items) {
      if (item.is_available === false) continue;
      const book = displayBook(item.bookmaker);
      const meta = METRIC_TO_CANON[itemMetricKey(item)];
      const parsed = parseSideLine(item);
      const player = displayPlayer(item);
      if (!book) continue;
      if (!meta) {
        skippedNoMeta += 1;
        continue;
      }
      if (!parsed) {
        skippedNoLine += 1;
        continue;
      }
      if (!player || !isLikelyPlayerName(player)) {
        skippedNoPlayer += 1;
        continue;
      }
      if (typeof item.odds !== 'number' || item.odds <= 1) continue;
      const period = itemPeriod(item);
      const bookMap = byBook.get(book) ?? new Map();
      const key = `${player.toLowerCase()}|${meta.stat}|${parsed.value}|${period.toLowerCase()}`;
      const row = bookMap.get(key) ?? { meta, player, value: parsed.value, period };
      if (parsed.side === 'under') row.under = item;
      else row.over = item;
      bookMap.set(key, row);
      byBook.set(book, bookMap);
    }
    if (items.length && !byBook.size) {
      console.warn(
        `[odds-api.net NBL] event ${eventId} ${home} vs ${away}: ${items.length} items → 0 markets ` +
          `(noMeta=${skippedNoMeta} noLine=${skippedNoLine} noPlayer=${skippedNoPlayer})`
      );
    }

    const bookmakers: OddsNetGame['bookmakers'] = [];
    for (const [name, rows] of byBook) {
      const markets: OddsNetMarket[] = [];
      for (const row of rows.values()) {
        const twoWay = Boolean(row.over && row.under);
        if (twoWay) {
          markets.push({
            canonicalMarket: row.meta.canon,
            rawName: `Player ${row.meta.noun.replace(/^./, (c) => c.toUpperCase())}`,
            name: `${row.player} ${row.value}`,
            line: row.value,
            period: row.period,
            isActive: true,
            moreInfo: { player: row.player },
            selections: [
              row.over
                ? {
                    canonicalOutcome: 'OVER',
                    rawName: `${row.player} Over ${row.value}`,
                    name: `${row.player} Over ${row.value}`,
                    odds: row.over.odds,
                    line: row.value,
                    isActive: true,
                    moreInfo: { player: row.player },
                  }
                : null,
              row.under
                ? {
                    canonicalOutcome: 'UNDER',
                    rawName: `${row.player} Under ${row.value}`,
                    name: `${row.player} Under ${row.value}`,
                    odds: row.under.odds,
                    line: row.value,
                    isActive: true,
                    moreInfo: { player: row.player },
                  }
                : null,
            ].filter((sel): sel is NonNullable<typeof sel> => sel != null),
          });
          continue;
        }
        if (!row.over) continue;
        const threshold = milestoneThreshold(row.value);
        markets.push({
          canonicalMarket: row.meta.canon,
          rawName: `${threshold}+ ${row.meta.noun}`,
          name: `${row.player} ${threshold}+ ${row.meta.noun}`,
          line: threshold,
          period: row.period,
          isActive: true,
          moreInfo: { player: row.player },
          selections: [
            {
              canonicalOutcome: 'OVER',
              rawName: row.player,
              name: row.player,
              odds: row.over.odds,
              line: threshold,
              isActive: true,
              moreInfo: { player: row.player },
            },
          ],
        });
      }
      if (markets.length) bookmakers.push({ name, markets });
    }

    if (!bookmakers.length) continue;
    games.push({
      gameId: String(eventId),
      homeTeam: home,
      awayTeam: away,
      commenceTime: commenceIso(ev),
      bookmakers,
    });
  }

  return games;
}

export function americanFromDecimal(decimal: number): string {
  if (decimal >= 2) return `+${Math.round((decimal - 1) * 100)}`;
  return String(-Math.round(100 / (decimal - 1)));
}

type GamePair = { a?: OddsApiItem; b?: OddsApiItem; main: boolean };

function numberIn(raw: string | number | undefined): number | null {
  const m = String(raw ?? '').match(/[+-]?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** The book's flagged main line, else the most even pair. */
function mainPair(pairs: Map<number, GamePair>): [number, Required<Pick<GamePair, 'a' | 'b'>>] | null {
  let best: { line: number; pair: GamePair; score: number } | null = null;
  for (const [line, pair] of pairs) {
    if (!pair.a?.odds || !pair.b?.odds) continue;
    const score = (pair.main ? 0 : 100) + Math.abs(pair.a.odds - pair.b.odds);
    if (!best || score < best.score) best = { line, pair, score };
  }
  return best ? [best.line, { a: best.pair.a!, b: best.pair.b! }] : null;
}

/** Full-game head to head, line and total per book, home team's side first (The Odds API row shape). */
export function nblGameBookRowsFromItems(items: OddsApiItem[], bookNames: Record<string, string> = GAME_LINE_BOOKS): NblBookRow[] {
  type Book = { home?: OddsApiItem; away?: OddsApiItem; spreads: Map<number, GamePair>; totals: Map<number, GamePair> };
  const books = new Map<string, Book>();
  for (const item of items) {
    const name = bookNames[String(item.bookmaker || '').trim().toLowerCase()];
    if (!name || item.is_available === false) continue;
    if (itemPeriod(item).toLowerCase() !== 'full time') continue;
    if (!(typeof item.odds === 'number' && item.odds > 1)) continue;
    const book: Book = books.get(name) ?? { spreads: new Map(), totals: new Map() };
    books.set(name, book);
    const side = String(item.side || '').trim().toLowerCase();
    if (item.bet_type === 'moneyline') {
      if (side === 'home') book.home = item;
      else if (side === 'away') book.away = item;
    } else if (item.bet_type === 'handicap') {
      const n = numberIn(item.line);
      if (n == null || (side !== 'home' && side !== 'away')) continue;
      const homeLine = side === 'home' ? n : -n;
      const pair = book.spreads.get(homeLine) ?? { main: false };
      if (side === 'home') pair.a = item;
      else pair.b = item;
      pair.main ||= item.main_line_eligible === true;
      book.spreads.set(homeLine, pair);
    } else if (item.bet_type === 'total') {
      const raw = String(item.line || '').toLowerCase();
      const ou = side === 'over' || side === 'under' ? side : raw.includes('under') ? 'under' : raw.includes('over') ? 'over' : null;
      const n = numberIn(item.line);
      if (!ou || n == null) continue;
      const pair = book.totals.get(n) ?? { main: false };
      if (ou === 'over') pair.a = item;
      else pair.b = item;
      pair.main ||= item.main_line_eligible === true;
      book.totals.set(n, pair);
    }
  }

  const allPairs = (pairs: Map<number, GamePair>) =>
    [...pairs]
      .filter(([, p]) => p.a?.odds && p.b?.odds)
      .sort(([x], [y]) => x - y)
      .map(([line, p]) => ({ line: String(line), over: americanFromDecimal(p.a!.odds!), under: americanFromDecimal(p.b!.odds!) }));
  const rows: NblBookRow[] = [];
  for (const [name, book] of books) {
    const spread = mainPair(book.spreads);
    const total = mainPair(book.totals);
    const row: NblBookRow = {
      SpreadLines: allPairs(book.spreads),
      TotalLines: allPairs(book.totals),
      name,
      H2H: {
        home: book.home?.odds ? americanFromDecimal(book.home.odds) : 'N/A',
        away: book.away?.odds ? americanFromDecimal(book.away.odds) : 'N/A',
      },
      Spread: spread
        ? { line: String(spread[0]), over: americanFromDecimal(spread[1].a.odds!), under: americanFromDecimal(spread[1].b.odds!) }
        : { line: 'N/A', over: 'N/A', under: 'N/A' },
      Total: total
        ? { line: String(total[0]), over: americanFromDecimal(total[1].a.odds!), under: americanFromDecimal(total[1].b.odds!) }
        : { line: 'N/A', over: 'N/A', under: 'N/A' },
    };
    if (row.H2H.home === 'N/A' && row.H2H.away === 'N/A' && !spread && !total) continue;
    rows.push(row);
  }
  return rows;
}

/** Upcoming NBL games with Australian game lines; null when odds-api.net could not be read. */
export async function fetchOddsApiNetNblGameLines(): Promise<NblGameOdds[] | null> {
  if (!apiKey()) return null;
  const eventsPage = await fetchJson(`${BASE}/events?sport=basketball&league=NBL&limit=50`);
  if (!eventsPage) return null;
  const books = Object.keys({ ...GAME_LINE_BOOKS, ...SHARP_LINE_BOOKS }).join(',');
  const games: NblGameOdds[] = [];
  for (const ev of eventsFrom(eventsPage)) {
    if (/final|closed|ended|cancel/i.test(String(ev.event_state || ''))) continue;
    const eventId = ev.event_id ?? ev.id;
    const home = officialNblClubName(ev.home_team || ev.home);
    const away = officialNblClubName(ev.away_team || ev.away);
    if (eventId == null || !home || !away) continue;
    const items: OddsApiItem[] = [];
    let cursor = '';
    for (let page = 0; page < 4; page += 1) {
      const qs = new URLSearchParams({ types: 'moneyline,handicap,total', bookmakers: books, limit: '500' });
      if (cursor) qs.set('cursor', cursor);
      const snap = (await fetchJson(`${BASE}/events/${encodeURIComponent(String(eventId))}/odds/snapshot?${qs}`)) as {
        items?: OddsApiItem[];
        next_cursor?: string;
        complete?: boolean;
      } | null;
      if (!snap) break;
      items.push(...(snap.items ?? []));
      if (!snap.next_cursor || snap.complete === true) break;
      cursor = snap.next_cursor;
    }
    games.push({
      gameId: String(eventId),
      homeTeam: home,
      awayTeam: away,
      commenceTime: commenceIso(ev),
      bookmakers: nblGameBookRowsFromItems(items),
      sharpBooks: nblGameBookRowsFromItems(items, SHARP_LINE_BOOKS),
    });
  }
  return games;
}
