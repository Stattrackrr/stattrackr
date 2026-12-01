/**
 * Wide live odds pull for Bonus Flipper + expanded Tools sports.
 * NBA / NBL / tennis already have dedicated Redis writers — this warm board
 * skips those leagues so credits go to sports that have no other writer.
 * Cadence: every 1 minute (see vercel.json warm-tools-bonus).
 * Each tick only re-fetches events whose cached snapshots are stale; coverage
 * catalog is reused so we do not burn a credit on /coverage every minute.
 */

import sharedCache from '@/lib/sharedCache';
import { canonBook } from './books';
import type { OddsNetItem } from './markets';
import type { ToolsEvent, ToolsSnapshot } from './fetch';

const BASE = 'https://api.odds-api.net/v1';

/** 1-minute cadence — small per-tick fetch; board grows via merge of still-fresh cache. */
export const BONUS_LIVE_MAX_LEAGUES = 12;
/**
 * Over-fetch coverage candidates so empty in-window leagues (off-season A-League/AFL/…)
 * don't burn seats — we keep walking until we fill sports that actually tip in 24h.
 */
export const BONUS_LIVE_LEAGUE_CANDIDATES = 48;
/** Max OddsNet snapshot fetches this tick (not max board size). */
export const BONUS_LIVE_MAX_EVENTS = 12;
/** Hard cap on events kept on the merged board. */
export const BONUS_BOARD_MAX_EVENTS = 36;
export const BONUS_LIVE_EVENT_PAGES = 1;
/** Only tipoffs inside the next day — no credit spend on farther cards. */
export const BONUS_LIVE_HORIZON_MS = 24 * 3600_000;
export const BONUS_LIVE_MIN_START_MS = 8 * 60_000;
/** Reuse a cached event snapshot until this age — OddsNet rarely moves faster. */
export const BONUS_SNAP_REUSE_MS = 90_000;
const COVERAGE_CACHE_KEY = 'tools:bonus-coverage:v1';
const COVERAGE_TTL_SEC = 30 * 60;

/** Guarantee these leagues get snapshot seats before round-robin fill (no NBA/NBL/tennis — core boards cover them). */
const RESERVED_LEAGUE =
  /^(NFL|NCAAF|NHL|MLB|EPL|Premier League|La Liga|Bundesliga|Serie A|UFC|AFL(?:W)?|NRL|WNBA)\b/i;
const RESERVED_PER_LEAGUE = 4;

/** Sports we always try to cover on the warm board (NBA/NBL/tennis come from core Redis writers). */
const PRIORITY_SPORTS = [
  'american football',
  'soccer',
  'mma/ufc',
  'ice hockey',
  'baseball',
  'rugby league',
  'aussie rules',
  'cricket',
  'basketball', // WNBA / other — not NBA/NBL (filtered below)
  'rugby union',
] as const;

/**
 * Named leagues we prefer — ordered, not alphabetical.
 * Old pick sorted A-League before EPL and filled every seat with empty AU comps.
 */
const PRIORITY_LEAGUES_ORDERED = [
  'NFL',
  'NCAAF',
  'NHL',
  'MLB',
  'EPL',
  'Premier League',
  'La Liga',
  'Bundesliga',
  'Serie A',
  'Ligue 1',
  'UEFA',
  'UFC',
  'NRL',
  'AFL',
  'AFLW',
  'A-League',
  'A-League Women',
  'Big Bash',
  'WNBA',
] as const;

function leaguePriorityRank(league: string): number {
  const name = String(league || '').trim().toLowerCase();
  if (!name) return 1000;
  const exact = PRIORITY_LEAGUES_ORDERED.findIndex((l) => l.toLowerCase() === name);
  if (exact >= 0) return exact;
  // "Big Bash League", "UEFA Champions League", etc.
  const prefix = PRIORITY_LEAGUES_ORDERED.findIndex((l) => name.startsWith(l.toLowerCase()));
  return prefix >= 0 ? prefix : 1000;
}

function isPriorityLeague(league: string): boolean {
  return leaguePriorityRank(league) < 1000;
}

/** Dedicated crons already write these into Redis — spending warm credits here is pure waste. */
export function isCoreBoardLeague(apiSport: string, league: string): boolean {
  const s = String(apiSport || '').toLowerCase();
  const l = String(league || '');
  if (s === 'tennis') return true;
  if (s === 'basketball' && /^(NBA|NBL)\b/i.test(l)) return true;
  return false;
}

/** Bonus Flipper needs player props too — Redis size is handled in bonusWarm slim/trim only. */
const SNAPSHOT_TYPES = 'moneyline,handicap,total,team total,player prop';

function apiKey(): string {
  return String(process.env.ODDS_API_NET_KEY || process.env.ODDS_API_NET || '').trim();
}

async function getJson(path: string): Promise<any | null> {
  const key = apiKey();
  if (!key) return null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(`${BASE}${path}`, {
        headers: { 'X-API-Key': key, Accept: 'application/json' },
        cache: 'no-store',
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 429 || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }
      if (!res.ok) return null;
      return await res.json();
    } catch {
      if (attempt < 3) await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
  return null;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    })
  );
  return out;
}

/** odds-api.net catalog key → source keys that appear on event.bookmakers / snapshot rows. */
function bookSourceKeys(bonusBook: string): string[] {
  const b = canonBook(bonusBook);
  if (b === 'allbets') return ['allbets', 'goldbet'];
  return b ? [b] : [];
}

function eventHasBonusBook(bookmakers: string[] | undefined, sources: Set<string>): boolean {
  if (!bookmakers?.length) return true; // unknown — still try
  return bookmakers.some((b) => sources.has(String(b || '').toLowerCase()));
}

function sportSlug(apiSport: string, league = ''): string {
  const s = apiSport.toLowerCase();
  const lg = String(league || '');
  if (s === 'basketball') {
    if (/^NBA\b/i.test(lg)) return 'nba';
    if (/^NBL\b/i.test(lg)) return 'nbl';
    if (/^WNBA\b/i.test(lg)) return 'wnba';
    return 'basketball';
  }
  if (s === 'tennis') return 'tennis';
  if (s === 'american football') {
    if (/NCAAF|college/i.test(lg)) return 'ncaaf';
    if (/^NFL\b/i.test(lg)) return 'nfl';
    return 'football';
  }
  if (s === 'soccer') return 'soccer';
  if (s === 'mma/ufc') return 'ufc';
  if (s === 'ice hockey') return 'nhl';
  if (s === 'baseball') return 'mlb';
  if (s === 'aussie rules') return 'afl';
  if (s === 'rugby league') return 'nrl';
  if (s === 'cricket') return 'cricket';
  return s.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sport';
}

function pickLeagues(
  rows: Array<{ sport: string; league: string }>,
  limit = BONUS_LIVE_MAX_LEAGUES
): Array<{ sport: string; league: string }> {
  const sportRank = new Map(PRIORITY_SPORTS.map((s, i) => [s, i]));
  const filtered = rows.filter((r) => {
    if (!r.sport || !r.league) return false;
    if (/doubles/i.test(r.league)) return false;
    if (isCoreBoardLeague(r.sport, r.league)) return false;
    return (
      sportRank.has(r.sport.toLowerCase() as (typeof PRIORITY_SPORTS)[number]) || isPriorityLeague(r.league)
    );
  });

  // One queue per listed sport; leagues inside a sport ordered by PRIORITY_LEAGUES_ORDERED (not A→Z).
  const bySport = new Map<string, Array<{ sport: string; league: string }>>();
  const seen = new Set<string>();
  for (const row of filtered) {
    const k = `${row.sport}|${row.league}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const sport = row.sport.toLowerCase();
    const list = bySport.get(sport) ?? [];
    list.push(row);
    bySport.set(sport, list);
  }
  for (const list of bySport.values()) {
    list.sort(
      (a, b) =>
        leaguePriorityRank(a.league) - leaguePriorityRank(b.league) || a.league.localeCompare(b.league)
    );
  }

  // Walk PRIORITY_SPORTS in order so every listed sport gets a seat before any sport doubles up.
  const sports = [
    ...PRIORITY_SPORTS.filter((s) => bySport.has(s)),
    ...[...bySport.keys()].filter((s) => !sportRank.has(s as (typeof PRIORITY_SPORTS)[number])).sort(),
  ];

  const out: Array<{ sport: string; league: string }> = [];
  let progressed = true;
  while (out.length < limit && progressed) {
    progressed = false;
    for (const sport of sports) {
      if (out.length >= limit) break;
      const list = bySport.get(sport);
      if (!list?.length) continue;
      out.push(list.shift()!);
      progressed = true;
    }
  }
  return out;
}

async function loadCoverageLeagues(bonusBook: string): Promise<{ rows: Array<{ sport: string; league: string }>; requests: number }> {
  type CovStored = { at: number; book: string; rows: Array<{ sport: string; league: string }> };
  try {
    const cached = await sharedCache.getJSON<CovStored>(COVERAGE_CACHE_KEY);
    if (
      cached?.rows?.length &&
      cached.book === bonusBook &&
      Date.now() - cached.at < COVERAGE_TTL_SEC * 1000
    ) {
      return { rows: cached.rows, requests: 0 };
    }
  } catch {
    /* fall through */
  }

  const cov = await getJson(`/coverage?bookmaker=${encodeURIComponent(bonusBook)}&view=summary`);
  const rows = ((cov?.leagues ?? []) as Array<{ sport?: string; league?: string }>).map((l) => ({
    sport: String(l.sport || '').trim(),
    league: String(l.league || '').trim(),
  }));
  if (rows.length) {
    try {
      await sharedCache.setJSON(
        COVERAGE_CACHE_KEY,
        { at: Date.now(), book: bonusBook, rows } satisfies CovStored,
        COVERAGE_TTL_SEC
      );
    } catch {
      /* non-fatal */
    }
  }
  return { rows, requests: 1 };
}

const EVENTS_LIST_TTL_SEC = 2 * 60;

function eventInWindow(startMs: number, now: number): boolean {
  return startMs > now + BONUS_LIVE_MIN_START_MS && startMs < now + BONUS_LIVE_HORIZON_MS;
}

async function listLeagueEvents(
  apiSport: string,
  league: string,
  now: number,
  sources: Set<string>
): Promise<{ events: ToolsEvent[]; requests: number }> {
  const cacheKey = `tools:bonus-events:v1:${apiSport}|${league}`;
  type Listed = { at: number; events: ToolsEvent[] };
  try {
    const cached = await sharedCache.getJSON<Listed>(cacheKey);
    if (cached?.events && Date.now() - cached.at < EVENTS_LIST_TTL_SEC * 1000) {
      const events = cached.events.filter((e) => eventInWindow(e.startMs, now));
      return { events, requests: 0 };
    }
  } catch {
    /* fall through */
  }

  const out: ToolsEvent[] = [];
  let cursor = '';
  let requests = 0;
  for (let page = 0; page < BONUS_LIVE_EVENT_PAGES; page += 1) {
    const qs = new URLSearchParams({ sport: apiSport, league, limit: '40' });
    if (cursor) qs.set('cursor', cursor);
    const res = await getJson(`/events?${qs}`);
    requests += 1;
    for (const ev of (res?.items ?? res?.events ?? []) as any[]) {
      const startMs = Number(ev.start_time) * 1000;
      if (!Number.isFinite(startMs)) continue;
      const state = String(ev.event_state || '').toLowerCase();
      if (state && state !== 'scheduled' && state !== 'pre-match') continue;
      if (!(startMs > now + BONUS_LIVE_MIN_START_MS && startMs < now + BONUS_LIVE_HORIZON_MS)) continue;
      if (!eventHasBonusBook(ev.bookmakers, sources)) continue;
      const eventId = String(ev.event_id ?? ev.id ?? '');
      if (!eventId) continue;
      out.push({
        sport: sportSlug(apiSport, league),
        apiSport,
        league,
        eventId,
        home: String(ev.home_team || ev.home || 'Home'),
        away: String(ev.away_team || ev.away || 'Away'),
        startMs,
      });
    }
    cursor = String(res?.next_cursor || '');
    if (!cursor) break;
  }
  try {
    await sharedCache.setJSON(cacheKey, { at: Date.now(), events: out } satisfies Listed, EVENTS_LIST_TTL_SEC);
  } catch {
    /* non-fatal */
  }
  return { events: out, requests };
}

async function fetchSnapshot(event: ToolsEvent, bookmakers: string[]): Promise<ToolsSnapshot | null> {
  const items: OddsNetItem[] = [];
  const asOf: Record<string, number> = {};
  let cursor = '';
  const books = bookmakers.filter(Boolean).join(',');
  if (!books) return null;
  for (let page = 0; page < 4; page += 1) {
    const qs = new URLSearchParams({
      types: SNAPSHOT_TYPES,
      limit: '500',
      bookmakers: books,
    });
    if (cursor) qs.set('cursor', cursor);
    const snap = await getJson(`/events/${encodeURIComponent(event.eventId)}/odds/snapshot?${qs}`);
    if (!snap) return items.length ? { event, items, asOf } : null;
    items.push(...((snap.items ?? []) as OddsNetItem[]));
    Object.assign(asOf, snap.bookmaker_as_of_ts_ms ?? {});
    if (!snap.next_cursor || snap.complete === true) break;
    cursor = String(snap.next_cursor || '');
    if (!cursor) break;
  }
  if (!items.length) return null;
  return { event, items, asOf, pulledAtMs: Date.now() };
}

export type BonusLiveResult = {
  snapshots: ToolsSnapshot[];
  /** Approximate odds-api.net requests used for this pull. */
  requests: number;
  leaguesTried: number;
  eventsListed: number;
  eventsSnapshotted: number;
  /** Events whose OddsNet snapshot was skipped because cache was still fresh. */
  eventsReused: number;
  sports: string[];
};

function snapAgeMs(snap: ToolsSnapshot, now: number): number {
  // Prefer our pull time — bookmaker asOf is often hours old even on a fresh fetch.
  if (typeof snap.pulledAtMs === 'number' && snap.pulledAtMs > 0) {
    return Math.max(0, now - snap.pulledAtMs);
  }
  let max = 0;
  for (const t of Object.values(snap.asOf || {})) {
    if (typeof t === 'number' && t > max) max = t;
  }
  if (!max) return Number.POSITIVE_INFINITY;
  return Math.max(0, now - max);
}

/**
 * Live pull of upcoming events where the bonus book is priced, vs held hedge books.
 * One credit ≈ one HTTP request to odds-api.net.
 * Pass `reuse` from the previous warm board to skip re-fetching fresh event snapshots.
 */
export async function fetchBonusLiveSnapshots(opts: {
  bonusBook: string;
  heldBooks: string[];
  reuse?: ToolsSnapshot[];
}): Promise<BonusLiveResult> {
  const bonusBook = canonBook(opts.bonusBook);
  const held = [...new Set(opts.heldBooks.map(canonBook).filter((b) => b && b !== bonusBook))];
  if (!bonusBook || !held.length || !apiKey()) {
    return {
      snapshots: [],
      requests: 0,
      leaguesTried: 0,
      eventsListed: 0,
      eventsSnapshotted: 0,
      eventsReused: 0,
      sports: [],
    };
  }

  const sources = new Set(bookSourceKeys(bonusBook));
  let requests = 0;
  const now = Date.now();

  const reuseById = new Map<string, ToolsSnapshot>();
  for (const snap of opts.reuse ?? []) {
    if (!snap?.event?.eventId) continue;
    if (isCoreBoardLeague(snap.event.apiSport || '', snap.event.league || '')) continue;
    if (!eventInWindow(snap.event.startMs, now)) continue;
    reuseById.set(snap.event.eventId, snap);
  }

  const { rows: leagueRows, requests: covReq } = await loadCoverageLeagues(bonusBook);
  requests += covReq;
  // Over-fetch league candidates, then keep listing until we fill in-window events or run out.
  const leagueCandidates = pickLeagues(leagueRows, BONUS_LIVE_LEAGUE_CANDIDATES);
  const listed: ToolsEvent[] = [];
  const leaguesTried: Array<{ sport: string; league: string }> = [];
  for (let i = 0; i < leagueCandidates.length && leaguesTried.length < BONUS_LIVE_MAX_LEAGUES; ) {
    const batchRows = leagueCandidates.slice(i, i + 4);
    i += batchRows.length;
    if (!batchRows.length) break;
    const listedBatches = await mapLimit(batchRows, 4, async (row) => {
      return listLeagueEvents(row.sport, row.league, now, sources);
    });
    for (let j = 0; j < batchRows.length; j += 1) {
      const row = batchRows[j]!;
      const batch = listedBatches[j]!;
      requests += batch.requests;
      // Only burn a league seat when it actually contributes upcoming events.
      if (!batch.events.length) continue;
      leaguesTried.push(row);
      for (const ev of batch.events) listed.push(ev);
      if (leaguesTried.length >= BONUS_LIVE_MAX_LEAGUES) break;
    }
    if (listed.length >= BONUS_BOARD_MAX_EVENTS) break;
  }

  const dedupedListed = [...new Map(listed.map((e) => [e.eventId, e])).values()];
  const slice = balanceEventsBySport(
    dedupedListed,
    Math.max(BONUS_LIVE_MAX_EVENTS * 2, BONUS_BOARD_MAX_EVENTS)
  );
  // Also consider refreshing reuse rows that fell out of this tick's league list (by age).
  const listedIds = new Set(slice.map((e) => e.eventId));
  for (const [id, snap] of reuseById) {
    if (listedIds.has(id)) continue;
    if (snapAgeMs(snap, now) < BONUS_SNAP_REUSE_MS) continue;
    slice.push(snap.event);
    listedIds.add(id);
  }

  const due: ToolsEvent[] = [];
  let reused = 0;
  for (const ev of slice) {
    const prev = reuseById.get(ev.eventId);
    if (prev && snapAgeMs(prev, now) < BONUS_SNAP_REUSE_MS) {
      reused += 1;
      continue;
    }
    due.push(ev);
  }

  // Prefer nearer tips among due fetches; hard-cap API spend this tick.
  due.sort((a, b) => a.startMs - b.startMs);
  const toFetch = due.slice(0, BONUS_LIVE_MAX_EVENTS);

  const bookmakers = [...new Set([bonusBook, ...sources, ...held])];
  const snaps = toFetch.length
    ? await mapLimit(toFetch, 4, (ev) => fetchSnapshot(ev, bookmakers))
    : [];
  requests += toFetch.length;
  const fresh = snaps.filter((s): s is ToolsSnapshot => s != null);

  const byId = new Map<string, ToolsSnapshot>();
  for (const [id, snap] of reuseById) {
    if (eventInWindow(snap.event.startMs, now)) byId.set(id, snap);
  }
  for (const snap of fresh) byId.set(snap.event.eventId, snap);

  const merged = [...byId.values()]
    .filter((s) => eventInWindow(s.event.startMs, now))
    .sort((a, b) => a.event.startMs - b.event.startMs || snapAgeMs(a, now) - snapAgeMs(b, now))
    .slice(0, BONUS_BOARD_MAX_EVENTS);

  // If OddsNet listed nothing this tick, still serve the prior cache (no wipe).
  if (!merged.length && reuseById.size) {
    const fallback = [...reuseById.values()]
      .filter((s) => eventInWindow(s.event.startMs, now))
      .sort((a, b) => a.event.startMs - b.event.startMs)
      .slice(0, BONUS_BOARD_MAX_EVENTS);
    const sports = [...new Set(fallback.map((s) => String(s.event.apiSport || s.event.sport)))].sort();
    return {
      snapshots: fallback,
      requests,
      leaguesTried: leaguesTried.length || leagueCandidates.length,
      eventsListed: dedupedListed.length,
      eventsSnapshotted: 0,
      eventsReused: fallback.length,
      sports,
    };
  }

  const sports = [...new Set(merged.map((s) => String(s.event.apiSport || s.event.sport)))].sort();
  // When listing is empty we still serve reuse via byId — count those as reused.
  const reusedCount =
    fresh.length === 0 && reused === 0
      ? merged.filter((s) => reuseById.has(s.event.eventId)).length
      : reused;

  return {
    snapshots: merged,
    requests,
    leaguesTried: leaguesTried.length || leagueCandidates.length,
    eventsListed: dedupedListed.length,
    eventsSnapshotted: fresh.length,
    eventsReused: reusedCount,
    sports,
  };
}

/** Priority-league seats first, then fair round-robin across apiSport. */
function balanceEventsBySport(events: ToolsEvent[], max: number): ToolsEvent[] {
  const sorted = [...events].sort((a, b) => a.startMs - b.startMs);
  const out: ToolsEvent[] = [];
  const seen = new Set<string>();

  const reserveCounts = new Map<string, number>();
  for (const ev of sorted) {
    if (out.length >= max) break;
    if (!RESERVED_LEAGUE.test(ev.league)) continue;
    const n = reserveCounts.get(ev.league) ?? 0;
    if (n >= RESERVED_PER_LEAGUE) continue;
    if (seen.has(ev.eventId)) continue;
    seen.add(ev.eventId);
    reserveCounts.set(ev.league, n + 1);
    out.push(ev);
  }

  const bySport = new Map<string, ToolsEvent[]>();
  for (const e of sorted) {
    if (seen.has(e.eventId)) continue;
    const key = String(e.apiSport || e.sport || 'other').toLowerCase();
    const list = bySport.get(key) ?? [];
    list.push(e);
    bySport.set(key, list);
  }

  const sports = [...bySport.keys()].sort((a, b) => {
    const ra = PRIORITY_SPORTS.indexOf(a as (typeof PRIORITY_SPORTS)[number]);
    const rb = PRIORITY_SPORTS.indexOf(b as (typeof PRIORITY_SPORTS)[number]);
    return (ra === -1 ? 99 : ra) - (rb === -1 ? 99 : rb);
  });

  let progressed = true;
  while (out.length < max && progressed) {
    progressed = false;
    for (const sport of sports) {
      if (out.length >= max) break;
      const list = bySport.get(sport);
      if (!list?.length) continue;
      while (list.length) {
        const ev = list.shift()!;
        if (seen.has(ev.eventId)) continue;
        seen.add(ev.eventId);
        out.push(ev);
        progressed = true;
        break;
      }
    }
  }
  return out;
}
