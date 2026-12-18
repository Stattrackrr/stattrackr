/**
 * Shared Bonus Flipper + expanded-Tools odds board — cron warms every ~1m;
 * Find / tools only read Redis/memory (zero odds-api.net). Skips NBA/NBL/tennis
 * (those have dedicated writers). Reuses fresh event snapshots so each tick
 * only spends OddsNet credits on stale/missing events.
 *
 * Cost control (not slowdown): slim item fields, hard-cap under ~1.5MB, skip
 * Redis SET when the board fingerprint is unchanged, never round-trip GET after
 * SET. Other tools boards are untouched.
 */

import { createHash } from 'crypto';
import { gzipSync } from 'zlib';
import sharedCache from '@/lib/sharedCache';
import { TOOLS_SHARP_BOOKS, TOOLS_SOFT_BOOKS } from './books';
import { fetchBonusLiveSnapshots, type BonusLiveResult } from './bonusLive';
import type { ToolsSnapshot } from './fetch';
import type { OddsNetItem } from './markets';
import { toolsCacheGetEntry, toolsCacheSet } from './cache';

const MEM_KEY = 'bonus-live-board:v1';
const REDIS_KEY = 'tools:bonus-live-board:v1';
/** Tiny age/fingerprint key so quiet minutes refresh freshness without rewriting the board body. */
const REDIS_META_KEY = 'tools:bonus-live-board:meta:v1';
/** 1m cron + skew — Find serves this window only. */
export const BONUS_BOARD_MAX_AGE_MS = 16 * 60_000;
const REDIS_TTL_SEC = 20 * 60;
/** Body can outlive quiet ticks; meta TTL is what Find uses for freshness. */
const REDIS_BODY_TTL_SEC = 2 * 60 * 60;
/** Slim + cap — minute cadence stays; multi‑MB bodies were the bill spike. */
const REDIS_SAFE_MAX_BYTES = 1.5 * 1024 * 1024;

type Stored = { at: number; live: BonusLiveResult };
type BoardMeta = { at: number; fp: string };

/** Coverage seed book — sportsbet lists the widest AU slate. */
const WARM_SEED_BOOK = 'sportsbet';

function isPlayerProp(it: OddsNetItem): boolean {
  return String(it.bet_type || '').toLowerCase() === 'player prop';
}

/** Packed size as sharedCache would send to Upstash. */
export function bonusBoardRedisBytes(live: BonusLiveResult, at = Date.now()): number {
  const json = JSON.stringify({ at, live } satisfies Stored);
  const packed = JSON.stringify({
    v: 1,
    encoding: 'gzip-json',
    payload: gzipSync(Buffer.from(json), { level: 6 }).toString('base64'),
  });
  return Math.min(json.length, packed.length);
}

/** Strip unused item fields; keep player props (+ player_name) for Bonus Flipper. */
export function slimBonusLive(live: BonusLiveResult): BonusLiveResult {
  const snapshots: ToolsSnapshot[] = live.snapshots.map((s) => ({
    event: s.event,
    asOf: s.asOf,
    ...(typeof s.pulledAtMs === 'number' ? { pulledAtMs: s.pulledAtMs } : {}),
    items: s.items.map((it) => {
      const prop = isPlayerProp(it);
      const row: OddsNetItem = {
        bookmaker: it.bookmaker,
        bet_type: it.bet_type,
        metric: it.metric,
        period: it.period,
        side: it.side,
        line: it.line,
        odds: it.odds,
        is_available: it.is_available,
      };
      if (prop) {
        const name = String(it.player_name || '').trim();
        if (name) row.player_name = name;
        // Keep selection labels so markets.ts can drop bare Yes/No prop rows.
        const sel = String(it.selection_name || it.selection || '').trim();
        if (sel) row.selection_name = sel;
      }
      return row;
    }),
  }));
  return {
    ...live,
    snapshots,
  };
}

/** Keep player props only on the first `keepPropsOn` events (by start time). */
export function limitPlayerPropsByEvent(live: BonusLiveResult, keepPropsOn: number): BonusLiveResult {
  const order = live.snapshots
    .map((s, index) => ({ index, startMs: s.event.startMs }))
    .sort((a, b) => a.startMs - b.startMs || a.index - b.index);
  const keep = new Set(order.slice(0, Math.max(0, keepPropsOn)).map((o) => o.index));
  const snapshots = live.snapshots.map((s, i) =>
    keep.has(i)
      ? s
      : {
          ...s,
          items: s.items.filter((it) => !isPlayerProp(it)),
        }
  );
  return {
    ...live,
    snapshots,
  };
}

function trimToRedisLimit(live: BonusLiveResult): { live: BonusLiveResult; bytes: number } {
  const slimmed = slimBonusLive(live);
  let keepPropsOn = slimmed.snapshots.length;
  let next = slimmed;
  let bytes = bonusBoardRedisBytes(next);

  // Prefer nearer tipoffs for player props; drop farther events' props first (not game lines).
  while (bytes > REDIS_SAFE_MAX_BYTES && keepPropsOn > 0) {
    keepPropsOn = Math.max(0, Math.floor(keepPropsOn * 0.7));
    next = limitPlayerPropsByEvent(slimmed, keepPropsOn);
    bytes = bonusBoardRedisBytes(next);
  }

  while (bytes > REDIS_SAFE_MAX_BYTES && next.snapshots.length > 8) {
    const keep = Math.max(8, Math.floor(next.snapshots.length * 0.7));
    next = {
      ...next,
      snapshots: next.snapshots.slice(0, keep),
      eventsSnapshotted: keep,
    };
    bytes = bonusBoardRedisBytes(next);
  }
  return { live: next, bytes };
}

/** Redis/memory read — never calls odds-api.net. */
export async function readBonusLiveBoard(): Promise<{ live: BonusLiveResult; ageMs: number; at: number } | null> {
  const mem = toolsCacheGetEntry<Stored>(MEM_KEY);
  if (mem?.value?.live) {
    return { live: mem.value.live, ageMs: Date.now() - mem.at, at: mem.at };
  }
  try {
    const [remote, meta] = await Promise.all([
      sharedCache.getJSON<Stored>(REDIS_KEY),
      sharedCache.getJSON<BoardMeta>(REDIS_META_KEY).catch(() => null),
    ]);
    if (remote?.live) {
      const at = Number(meta?.at) > 0 ? Number(meta!.at) : Number(remote.at) > 0 ? Number(remote.at) : 0;
      if (at > 0) {
        const stored: Stored = { at, live: remote.live };
        toolsCacheSet(MEM_KEY, stored, at);
        return { live: remote.live, ageMs: Date.now() - at, at };
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

/** @deprecated Use readBonusLiveBoard — same cache-only read. */
export async function readWarmBonusLive(): Promise<{ live: BonusLiveResult; ageMs: number } | null> {
  const warm = await readBonusLiveBoard();
  return warm ? { live: warm.live, ageMs: warm.ageMs } : null;
}

export type BonusWarmWriteResult = {
  persisted: boolean;
  bytes: number;
  events: number;
  at: number;
  skippedUnchanged?: boolean;
};

function bonusBoardFingerprint(live: BonusLiveResult): string {
  // Omit `at` so quiet minutes do not rewrite multi‑hundred‑KB bodies.
  return createHash('sha1').update(JSON.stringify(live)).digest('hex');
}

export async function writeWarmBonusLive(live: BonusLiveResult): Promise<BonusWarmWriteResult> {
  const trimmed = trimToRedisLimit(live);
  const at = Date.now();
  const stored: Stored = { at, live: trimmed.live };
  toolsCacheSet(MEM_KEY, stored, at);
  if (trimmed.bytes > REDIS_SAFE_MAX_BYTES) {
    console.warn(`[bonusWarm] board ${trimmed.bytes} bytes still over Redis cap; Find may stay stale`);
  }
  try {
    const fp = bonusBoardFingerprint(trimmed.live);
    const meta: BoardMeta = { at, fp };
    const prevMeta = await sharedCache.getJSON<BoardMeta>(REDIS_META_KEY).catch(() => null);
    if (prevMeta?.fp === fp) {
      // Quiet minute: refresh freshness meta only (bytes ≪ board body).
      await sharedCache.setJSON(REDIS_META_KEY, meta, REDIS_TTL_SEC, { skipMemory: true });
      return {
        persisted: true,
        bytes: trimmed.bytes,
        events: trimmed.live.snapshots.length,
        at,
        skippedUnchanged: true,
      };
    }
    // skipMemory: Redis miss must not be masked by process memory.
    // Do not round-trip GET after SET — that doubled billed bandwidth on a multi‑MB key.
    await sharedCache.setJSON(REDIS_KEY, stored, REDIS_BODY_TTL_SEC, { skipMemory: true });
    await sharedCache.setJSON(REDIS_META_KEY, meta, REDIS_TTL_SEC, { skipMemory: true });
    return { persisted: true, bytes: trimmed.bytes, events: trimmed.live.snapshots.length, at };
  } catch (err) {
    console.warn('[bonusWarm] Redis write failed', err instanceof Error ? err.message : err);
    return { persisted: false, bytes: trimmed.bytes, events: trimmed.live.snapshots.length, at };
  }
}

export type BonusWarmResult = BonusLiveResult & { persisted: boolean; redisBytes: number };

/** Sole odds-api.net writer — cron only. Reuses the prior board when snapshots are still fresh. */
export async function warmBonusLiveBoard(): Promise<BonusWarmResult> {
  // Soft hedges + sharp (Pinnacle/Betfair) for EV fair prices on expanded sports.
  const held = [
    ...TOOLS_SOFT_BOOKS.filter((b) => b !== WARM_SEED_BOOK),
    ...TOOLS_SHARP_BOOKS,
  ];
  const prev = await readBonusLiveBoard().catch(() => null);
  const live = await fetchBonusLiveSnapshots({
    bonusBook: WARM_SEED_BOOK,
    heldBooks: [...held],
    reuse: prev?.live.snapshots,
  });
  if (!live.snapshots.length) {
    return { ...live, persisted: false, redisBytes: 0 };
  }
  const write = await writeWarmBonusLive(live);
  const stored = toolsCacheGetEntry<Stored>(MEM_KEY)?.value?.live;
  const out = stored ?? slimBonusLive(live);
  return { ...out, persisted: write.persisted, redisBytes: write.bytes };
}
