/**
 * Soccer player props from odds-api.net (AU books).
 * Warm covers the 11 club domestics for the next 48h; ~1 credit per fixture snapshot.
 */

import { parseNblOddsApiNetSideLine, type OddsApiItem } from '@/lib/nbl/oddsApiNet';
import type { NbaBookRow, NbaPlayerPropsByBook, NbaPropEntry, NbaPropLine } from '@/lib/nba/dash/oddsTypes';
import { getBookmakerRegion } from '@/lib/bookmakers';
import {
  SOCCER_CLUB_LEAGUES,
  SOCCER_CUP_COMPETITIONS,
  soccerCupByKey,
} from '@/lib/soccer/clubLeagues';

const BASE = 'https://api.odds-api.net/v1';

export const SOCCER_ODDS_NET_BOOKS: readonly string[] = [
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
  'pinnacle',
];

/** Display / Redis book key when bare slug would collide with non-AU. */
const STORED_BOOK: Record<string, string> = { bet365: 'bet365_au' };
const BOOKS = new Set(SOCCER_ODDS_NET_BOOKS);

/** odds-api.net league query names for each club-league / cup key. */
export const SOCCER_ODDS_NET_LEAGUE_NAMES: Record<string, string> = {
  epl: 'EPL',
  'la-liga': 'La Liga',
  'serie-a': 'Serie A',
  bundesliga: 'Bundesliga',
  'ligue-1': 'Ligue 1',
  championship: 'English Championship',
  'liga-portugal': 'Portuguese Primeira Liga',
  'belgian-pro-league': 'Belgian Pro League',
  'super-lig': 'Turkish Super Lig',
  mls: 'MLS',
  'a-league': 'A-League',
  'scottish-prem': 'Scotland Premiership',
  // Cups / UEFA — only entries with a live odds-api.net league name.
  'champions-league': 'UEFA Champions League',
  'europa-league': 'UEFA Europa League',
  'conference-league': 'UEFA Conference League',
  'fa-cup': 'English FA Cup',
  'efl-cup': 'EFL Cup',
  'copa-del-rey': 'Copa del Rey',
  'coppa-italia': 'Coppa Italia',
  'dfb-pokal': 'DFB Pokal',
  'scotland-league-cup': 'Scotland League Cup',
  'scottish-league-cup': 'Scotland League Cup',
  'australia-cup': 'Australia Cup',
};

/** odds-api.net metric → soccer chart canonical stat key. */
export const SOCCER_METRIC_TO_STAT: Record<string, string> = {
  'player shots': 'total_shots',
  'player shots on target': 'shots_on_target',
  'player goals': 'goals',
  'player assists': 'assists',
  'player tackles': 'tackles_won',
  'player fouls committed': 'fouls_committed',
  'player fouls won': 'fouls_suffered',
  'player saves': 'goalkeeper_saves',
  'player cards': 'yellow_cards',
};

/** Include tonight + tomorrow + midweek UEFA (UEL/UECL often sit ~48–72h out). */
export const SOCCER_ODDS_NET_WINDOW_MS = 72 * 60 * 60 * 1000;
/** Skip re-fetch inside this window — pair with Vercel every-20m soccer odds cron. */
export const SOCCER_ODDS_NET_MIN_FRESH_MS = 18 * 60 * 1000;

type OddsNetEvent = {
  event_id?: string | number;
  id?: string | number;
  home_team?: string;
  away_team?: string;
  home?: string;
  away?: string;
  start_time?: number | string;
  commence_time?: number | string;
  league?: string;
  sport?: string;
};

export type SoccerOddsNetEvent = {
  eventId: string;
  leagueKey: string;
  leagueName: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  tipMs: number;
};

export type SoccerOddsNetGame = SoccerOddsNetEvent & {
  fetchedAt: string;
  playerProps: NbaPlayerPropsByBook;
  bookTimes: Record<string, string>;
};

function apiKey(): string {
  return String(process.env.ODDS_API_NET_KEY || process.env.ODDS_API_NET || '').trim();
}

function tipMsOf(raw: number | string | undefined): number {
  if (typeof raw === 'number' && raw > 0) return raw > 1e12 ? raw : raw * 1000;
  if (typeof raw === 'string' && raw.trim()) return Date.parse(raw);
  return NaN;
}

function american(decimal: number): string {
  if (!(decimal > 1)) return 'N/A';
  if (decimal >= 2) return `+${Math.round((decimal - 1) * 100)}`;
  return String(-Math.round(100 / (decimal - 1)));
}

function milestoneThreshold(value: number): number {
  return Number.isInteger(value) ? value : Math.round(value + 0.5);
}

function prettyPlayer(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function normalizeSoccerOddsPlayerName(s: string): string {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSoccerOddsTeamKey(raw: string | null | undefined): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(fc|cf|sc|afc|cfc|united|city|town|hotspur)\b/g, (m) => m)
    .replace(/\s+/g, ' ')
    .trim();
}

async function getJson(path: string): Promise<unknown | null> {
  const key = apiKey();
  if (!key) return null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(`${BASE}${path}`, {
        headers: { 'X-API-Key': key, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(25_000),
      });
      if (res.ok) return res.json();
      if (res.status !== 429 && res.status !== 503) {
        console.warn(`[odds-api.net soccer] ${res.status} ${path.split('?')[0]}`);
        return null;
      }
    } catch (err) {
      console.warn('[odds-api.net soccer] fetch fail', err instanceof Error ? err.message : err);
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 1500));
  }
  return null;
}

function eventsFrom(payload: unknown): OddsNetEvent[] {
  if (Array.isArray(payload)) return payload as OddsNetEvent[];
  if (payload && typeof payload === 'object') {
    const o = payload as { items?: OddsNetEvent[]; events?: OddsNetEvent[]; data?: OddsNetEvent[] };
    return o.items ?? o.events ?? o.data ?? [];
  }
  return [];
}

export function soccerOddsNetLeagueEntries(): Array<{
  key: string;
  oddsNetName: string;
  afName: string;
  kind: 'domestic' | 'cup';
}> {
  const domestics = SOCCER_CLUB_LEAGUES.filter((l) => l.domestic && !l.feeder).map((l) => ({
    key: l.key,
    oddsNetName: SOCCER_ODDS_NET_LEAGUE_NAMES[l.key] || l.name,
    afName: l.name,
    kind: 'domestic' as const,
  }));
  const cups = SOCCER_CUP_COMPETITIONS.filter((c) => {
    const name = c.oddsNetName || SOCCER_ODDS_NET_LEAGUE_NAMES[c.key];
    return Boolean(name);
  }).map((c) => ({
    key: c.key,
    oddsNetName: (c.oddsNetName || SOCCER_ODDS_NET_LEAGUE_NAMES[c.key]) as string,
    afName: c.name,
    kind: 'cup' as const,
  }));
  // De-dupe by oddsNetName (scottish-league-cup alias).
  const seen = new Set<string>();
  const out: Array<{ key: string; oddsNetName: string; afName: string; kind: 'domestic' | 'cup' }> = [];
  for (const row of [...domestics, ...cups]) {
    const k = row.oddsNetName.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(row);
  }
  return out;
}

export function isSoccerOddsNetCupLeagueKey(leagueKey: string | null | undefined): boolean {
  const key = String(leagueKey || '')
    .trim()
    .toLowerCase();
  if (!key) return false;
  if (soccerCupByKey(key)) return true;
  return SOCCER_CUP_COMPETITIONS.some(
    (c) => (c.oddsNetName || SOCCER_ODDS_NET_LEAGUE_NAMES[c.key] || '').toLowerCase() === key
  );
}

/** List upcoming events for one odds-api.net league within the 48h window. */
export async function listSoccerOddsNetEvents(
  leagueKey: string,
  nowMs = Date.now()
): Promise<{ events: SoccerOddsNetEvent[]; requests: number }> {
  const cup = soccerCupByKey(leagueKey);
  const oddsNetName =
    SOCCER_ODDS_NET_LEAGUE_NAMES[leagueKey] || cup?.oddsNetName || null;
  if (!oddsNetName || !apiKey()) return { events: [], requests: 0 };
  const payload = await getJson(`/events?sport=soccer&league=${encodeURIComponent(oddsNetName)}`);
  const requests = 1;
  const end = nowMs + SOCCER_ODDS_NET_WINDOW_MS;
  const start = nowMs - 60 * 60 * 1000;
  const events: SoccerOddsNetEvent[] = [];
  for (const ev of eventsFrom(payload)) {
    const eventId = ev.event_id ?? ev.id;
    const home = String(ev.home_team || ev.home || '').trim();
    const away = String(ev.away_team || ev.away || '').trim();
    const tipMs = tipMsOf(ev.start_time ?? ev.commence_time);
    if (eventId == null || !home || !away || !Number.isFinite(tipMs)) continue;
    if (tipMs < start || tipMs > end) continue;
    events.push({
      eventId: String(eventId),
      leagueKey,
      leagueName: String(ev.league || oddsNetName),
      homeTeam: home,
      awayTeam: away,
      commenceTime: new Date(tipMs).toISOString(),
      tipMs,
    });
  }
  events.sort((a, b) => a.tipMs - b.tipMs);
  return { events, requests };
}

export function soccerOddsNetEventProps(items: OddsApiItem[]): NbaPlayerPropsByBook {
  type Row = { book: string; player: string; key: string; value: number; over?: number; under?: number };
  const rows = new Map<string, Row>();
  for (const item of items) {
    if (item.is_available === false) continue;
    const bookRaw = String(item.bookmaker || '').trim().toLowerCase();
    if (!BOOKS.has(bookRaw)) continue;
    const metric = String(item.metric || '').trim().toLowerCase();
    const stat = SOCCER_METRIC_TO_STAT[metric];
    const period = String(item.period || '').trim().toLowerCase();
    if (!stat || (period && period !== 'full time')) continue;
    const player = prettyPlayer(item.player_name);
    const parsed = parseNblOddsApiNetSideLine(item);
    if (!/[a-z]/i.test(player) || !parsed || typeof item.odds !== 'number' || item.odds <= 1) continue;
    const stored = STORED_BOOK[bookRaw] ?? bookRaw;
    const id = `${stored}|${player.toLowerCase()}|${stat}|${parsed.value}`;
    const row = rows.get(id) ?? { book: stored, player, key: stat, value: parsed.value };
    row[parsed.side] = item.odds;
    rows.set(id, row);
  }

  const out: NbaPlayerPropsByBook = {};
  for (const row of rows.values()) {
    let entry: NbaPropEntry | null = null;
    if (row.over && row.under) {
      entry = { line: String(row.value), over: american(row.over), under: american(row.under) };
    } else if (row.over) {
      entry = {
        line: String(milestoneThreshold(row.value)),
        over: american(row.over),
        under: 'N/A',
        milestone: true,
      };
    }
    if (!entry) continue;
    const list = (((out[row.book] ??= {})[row.player] ??= {})[row.key] ??= []);
    if (!list.some((e) => e.line === entry!.line && Boolean(e.milestone) === Boolean(entry!.milestone))) {
      list.push(entry);
    }
  }
  for (const players of Object.values(out)) {
    for (const stats of Object.values(players)) {
      for (const lines of Object.values(stats)) lines.sort((a, b) => Number(a.line) - Number(b.line));
    }
  }
  return out;
}

function toPropLines(entries: NbaPropEntry[] | undefined): NbaPropLine[] {
  const out: NbaPropLine[] = [];
  const seen = new Set<string>();
  for (const e of entries ?? []) {
    const value = Number(e?.line);
    if (!e || !Number.isFinite(value)) continue;
    const kind: NbaPropLine['kind'] = e.milestone ? 'milestone' : 'ou';
    const key = `${kind}|${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      line: String(e.milestone ? value - 0.5 : value),
      over: e.over || 'N/A',
      under: e.milestone ? 'N/A' : e.under || 'N/A',
      kind,
      label: e.milestone ? `${value}+` : String(value),
    });
  }
  return out.sort((a, b) => Number(a.line) - Number(b.line));
}

function propBook(name: string, lines: NbaPropLine[]): NbaBookRow {
  const twoWay = lines.filter((l) => l.kind === 'ou' && l.over !== 'N/A' && l.under !== 'N/A');
  const main = (twoWay.length ? twoWay : lines)[0];
  return {
    name,
    H2H: { home: 'N/A', away: 'N/A' },
    Spread: { line: 'N/A', over: 'N/A', under: 'N/A' },
    Total: main
      ? { line: main.line, over: main.over, under: main.under }
      : { line: 'N/A', over: 'N/A', under: 'N/A' },
    lines,
  };
}

function resolvePropPlayerName(
  players: Record<string, unknown> | undefined,
  want: string
): string | null {
  if (!players || !want) return null;
  const keys = Object.keys(players);
  const exact = keys.find((p) => normalizeSoccerOddsPlayerName(p) === want);
  if (exact) return exact;
  // Last-token match (e.g. "Anderson" / "Elliot Anderson")
  const wantParts = want.split(' ').filter(Boolean);
  const wantLast = wantParts[wantParts.length - 1] || '';
  const wantFirst = wantParts.length >= 2 ? wantParts[0]! : '';
  if (wantLast.length >= 4) {
    const lastHits = keys.filter((p) => {
      const n = normalizeSoccerOddsPlayerName(p);
      const parts = n.split(' ').filter(Boolean);
      return parts[parts.length - 1] === wantLast;
    });
    if (wantFirst) {
      // Full name supplied — require first-token agreement (avoid wrong Anderson).
      const withFirst = lastHits.find((p) => {
        const n = normalizeSoccerOddsPlayerName(p);
        const parts = n.split(' ').filter(Boolean);
        return parts[0] === wantFirst || parts.some((part) => part.startsWith(wantFirst));
      });
      return withFirst ?? null;
    }
    if (lastHits.length === 1) return lastHits[0]!;
  }
  // Contains full want string
  const contains = keys.find((p) => {
    const n = normalizeSoccerOddsPlayerName(p);
    return n === want || n.includes(want) || want.includes(n);
  });
  return contains ?? null;
}

/** book → player → stat → lines → NbaBookRow[] keyed by chart stat. */
export function soccerPlayerPropsByStat(
  playerProps: NbaPlayerPropsByBook,
  player: string
): Record<string, NbaBookRow[]> {
  const want = normalizeSoccerOddsPlayerName(player);
  const byStat: Record<string, NbaBookRow[]> = {};
  for (const [book, players] of Object.entries(playerProps || {})) {
    const name = resolvePropPlayerName(players, want);
    if (!name) continue;
    const props = players[name] || {};
    for (const [stat, entries] of Object.entries(props)) {
      const lines = toPropLines(entries);
      if (!lines.length) continue;
      (byStat[stat] ??= []).push(propBook(book, lines));
    }
  }
  const auFirst = (b: NbaBookRow) => (getBookmakerRegion(b.name) === 'au' ? 0 : 1);
  for (const books of Object.values(byStat)) books.sort((a, b) => auFirst(a) - auFirst(b));
  return byStat;
}

function gameHasPlayer(game: SoccerOddsNetGame, player: string): boolean {
  const want = normalizeSoccerOddsPlayerName(player);
  if (!want) return false;
  for (const players of Object.values(game.playerProps || {})) {
    if (resolvePropPlayerName(players, want)) return true;
  }
  return false;
}

function teamsLooselyMatch(a: string, b: string): boolean {
  const x = normalizeSoccerOddsTeamKey(a);
  const y = normalizeSoccerOddsTeamKey(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

export async function fetchSoccerOddsNetSnapshot(
  event: SoccerOddsNetEvent
): Promise<{ game: SoccerOddsNetGame | null; requests: number }> {
  if (!apiKey()) return { game: null, requests: 0 };
  const books = SOCCER_ODDS_NET_BOOKS.join(',');
  const items: OddsApiItem[] = [];
  const times: Record<string, number> = {};
  let cursor = '';
  let requests = 0;
  for (let page = 0; page < 4; page += 1) {
    const qs = new URLSearchParams({ types: 'player prop', limit: '500', bookmakers: books });
    if (cursor) qs.set('cursor', cursor);
    const snap = (await getJson(
      `/events/${encodeURIComponent(event.eventId)}/odds/snapshot?${qs}`
    )) as {
      items?: OddsApiItem[];
      next_cursor?: string;
      complete?: boolean;
      bookmaker_as_of_ts_ms?: Record<string, number>;
    } | null;
    requests += 1;
    if (!snap) break;
    items.push(...(snap.items ?? []));
    for (const [book, ms] of Object.entries(snap.bookmaker_as_of_ts_ms ?? {})) {
      const stored = STORED_BOOK[book] ?? book;
      if (Number.isFinite(ms) && ms > (times[stored] ?? 0)) times[stored] = ms;
    }
    if (!snap.next_cursor || snap.complete === true) break;
    cursor = String(snap.next_cursor || '');
    if (!cursor) break;
  }

  return {
    requests,
    game: {
      ...event,
      fetchedAt: new Date().toISOString(),
      playerProps: soccerOddsNetEventProps(items),
      bookTimes: Object.fromEntries(
        Object.entries(times).map(([b, ms]) => [b, new Date(ms).toISOString()])
      ),
    },
  };
}

export function findSoccerOddsNetGame(
  games: SoccerOddsNetGame[],
  team: string,
  opponent: string | null,
  player?: string | null
): SoccerOddsNetGame | null {
  const cutoff = Date.now() - 4 * 60 * 60 * 1000;
  const upcoming = games.filter((g) => g.tipMs >= cutoff).sort((a, b) => a.tipMs - b.tipMs);

  const teamHits = upcoming.filter((g) => {
    const homeOk = teamsLooselyMatch(g.homeTeam, team);
    const awayOk = teamsLooselyMatch(g.awayTeam, team);
    if (!homeOk && !awayOk) return false;
    if (!opponent) return true;
    return teamsLooselyMatch(g.homeTeam, opponent) || teamsLooselyMatch(g.awayTeam, opponent);
  });
  if (player) {
    const withPlayer = teamHits.find((g) => gameHasPlayer(g, player));
    if (withPlayer) return withPlayer;
    // Team matched a fixture but this player isn't priced there — search other cards.
    const byPlayer = upcoming.find((g) => gameHasPlayer(g, player));
    if (byPlayer) return byPlayer;
  }
  if (teamHits[0]) return teamHits[0];

  // Wrong roster team (or missing opponent): find any upcoming game that prices this player.
  if (player) {
    const byPlayer = upcoming.find((g) => gameHasPlayer(g, player));
    if (byPlayer) return byPlayer;
  }
  return null;
}
