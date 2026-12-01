/**
 * Orchestrates tools scans from cron-backed Redis boards (ARB/EV/MID).
 * Bonus Flipper Find is cache-only — odds-api.net only via warm-tools-bonus cron.
 */

import {
  bonusCacheKey,
  OPPORTUNITIES_HOT_MS,
  OPPORTUNITIES_SOFT_MS,
  opportunitiesCacheKey,
  opportunitiesCacheRead,
  opportunitiesCacheWrite,
  toolsCacheGet,
  toolsCacheSet,
  type BonusPayload,
  type OpportunitiesPayload,
} from './cache';
import { BONUS_BOARD_MAX_AGE_MS, readBonusLiveBoard } from './bonusWarm';
import { canonBook } from './books';
import type { ToolsSnapshot } from './fetch';
import { loadToolsSnapshotsFromBoards } from './fromBoard';
import { interleaveBoardKinds, qualityScore, scanBonusFlips, scanOpportunities } from './scan';
import type { ToolsOpportunity, ToolsSport } from './types';

/** Keep each tool tab populated — a flat top-N by quality can wipe EV under ARB/MID. */
function takeBoardOpportunities(ops: ToolsOpportunity[], limit = 150): ToolsOpportunity[] {
  const minEach = 35;
  const byKind: Record<'arb' | 'middles' | 'ev', ToolsOpportunity[]> = {
    arb: [],
    middles: [],
    ev: [],
  };
  for (const op of ops) {
    if (op.kind === 'arb' || op.kind === 'middles' || op.kind === 'ev') byKind[op.kind].push(op);
  }
  const picked = new Set<string>();
  const out: ToolsOpportunity[] = [];
  for (const list of [byKind.arb, byKind.middles, byKind.ev]) {
    for (const op of list.slice(0, minEach)) {
      if (picked.has(op.id)) continue;
      picked.add(op.id);
      out.push(op);
    }
  }
  // Fill remaining slots by quality, but still keep kind quotas from starving All.
  const byQuality = [...ops].sort((a, b) => qualityScore(b) - qualityScore(a) || a.startMs - b.startMs);
  for (const op of byQuality) {
    if (out.length >= limit) break;
    if (picked.has(op.id)) continue;
    picked.add(op.id);
    out.push(op);
  }
  return interleaveBoardKinds(out);
}

const refreshInFlight = new Map<string, Promise<OpportunitiesPayload>>();

const CORE_BOARD_SPORTS: ToolsSport[] = ['tennis', 'nbl', 'nba'];
const EXPANDED_WARM_SPORTS: ToolsSport[] = [
  'nfl',
  'ncaaf',
  'soccer',
  'ufc',
  'nhl',
  'mlb',
  'afl',
  'nrl',
  'wnba',
  'cricket',
  'football',
  'basketball',
];
const ALL_SPORTS: ToolsSport[] = [...CORE_BOARD_SPORTS, ...EXPANDED_WARM_SPORTS];

function isToolsSport(value: string): value is ToolsSport {
  return (ALL_SPORTS as string[]).includes(value);
}

export function resolveSports(sport: string | null | undefined): ToolsSport[] {
  const s = String(sport || 'all').toLowerCase();
  if (isToolsSport(s)) return [s];
  return ALL_SPORTS;
}

/** Freshest book as-of across all board snapshots (ms). */
function boardAsOfMs(snapshots: ToolsSnapshot[]): number {
  let max = 0;
  for (const snap of snapshots) {
    for (const t of Object.values(snap.asOf || {})) {
      if (typeof t === 'number' && t > max) max = t;
    }
  }
  return max;
}

async function snapshotsForSports(sports: ToolsSport[]): Promise<{
  snapshots: ToolsSnapshot[];
  fromBoard: ToolsSport[];
  fromWarm: ToolsSport[];
  asOfMs: number;
}> {
  const boardSports = sports.filter((s) => CORE_BOARD_SPORTS.includes(s));
  const board = await loadToolsSnapshotsFromBoards(boardSports);

  // Expand ARB/EV/MID beyond NBA/NBL/tennis using the cached bonus warm board only.
  // This adds sport coverage without spending extra odds-api.net credits per request.
  const warm = await readBonusLiveBoard().catch(() => null);
  const warmOk = Boolean(warm?.live.snapshots.length) && (warm?.ageMs ?? Infinity) < BONUS_BOARD_MAX_AGE_MS;
  const warmSportsWanted = new Set(sports.filter((s) => !CORE_BOARD_SPORTS.includes(s)));
  const warmSportsHit = new Set<ToolsSport>();
  const warmSnaps: ToolsSnapshot[] = [];
  if (warmOk && warmSportsWanted.size > 0) {
    for (const snap of warm!.live.snapshots) {
      const sport = String(snap.event.sport || '').toLowerCase();
      if (!isToolsSport(sport)) continue;
      if (!warmSportsWanted.has(sport)) continue;
      warmSportsHit.add(sport);
      warmSnaps.push(snap);
    }
  }

  const snapshots = mergeSnapshots(board.snapshots, warmSnaps);
  const asOfMs = boardAsOfMs(snapshots);
  return {
    snapshots,
    fromBoard: board.sportsHit,
    fromWarm: [...warmSportsHit],
    asOfMs,
  };
}

async function buildOpportunitiesPayload(sports: ToolsSport[]): Promise<OpportunitiesPayload> {
  const { snapshots, fromBoard, fromWarm, asOfMs } = await snapshotsForSports(sports);
  const opportunities = takeBoardOpportunities(scanOpportunities(snapshots));
  return {
    opportunities,
    meta: {
      scannedEvents: snapshots.length,
      scannedAt: new Date(asOfMs || Date.now()).toISOString(),
      sports,
      truncated: false,
      oddsSource: { board: fromBoard, live: fromWarm },
    },
  };
}

async function refreshOpportunities(sports: ToolsSport[], key: string): Promise<OpportunitiesPayload> {
  const existing = refreshInFlight.get(key);
  if (existing) return existing;
  const run = (async () => {
    const payload = await buildOpportunitiesPayload(sports);
    await opportunitiesCacheWrite(key, payload);
    return payload;
  })().finally(() => {
    refreshInFlight.delete(key);
  });
  refreshInFlight.set(key, run);
  return run;
}

export async function runOpportunitiesScan(
  sports: ToolsSport[],
  opts?: { force?: boolean }
): Promise<OpportunitiesPayload> {
  const key = opportunitiesCacheKey(sports);
  if (opts?.force) {
    return refreshOpportunities(sports, key);
  }

  const cached = await opportunitiesCacheRead(key);

  // Instant: memory or Redis still hot — no board load.
  if (cached && cached.ageMs < OPPORTUNITIES_HOT_MS) {
    return cached.payload;
  }

  // Soft: serve immediately, refresh boards in the background.
  if (cached && cached.ageMs < OPPORTUNITIES_SOFT_MS) {
    void refreshOpportunities(sports, key).catch(() => {});
    return cached.payload;
  }

  return refreshOpportunities(sports, key);
}

function mergeSnapshots(board: ToolsSnapshot[], live: ToolsSnapshot[]): ToolsSnapshot[] {
  const snapKey = (s: ToolsSnapshot) => `${String(s.event.sport || '').toLowerCase()}|${s.event.eventId}`;
  const byId = new Map<string, ToolsSnapshot>();
  for (const snap of board) byId.set(snapKey(snap), snap);
  for (const snap of live) {
    const k = snapKey(snap);
    const prev = byId.get(k);
    if (!prev) {
      byId.set(k, snap);
      continue;
    }
    // Prefer live items when the bonus book is present there.
    byId.set(k, {
      ...snap,
      items: [...prev.items, ...snap.items],
      asOf: { ...prev.asOf, ...snap.asOf },
    });
  }
  return [...byId.values()];
}

export async function runBonusScan(
  sports: ToolsSport[],
  opts: { bonus: number; bonusBook: string; heldBooks: string[] }
): Promise<BonusPayload> {
  const { snapshots: boardSnaps, fromBoard } = await snapshotsForSports(sports);
  const bonusBook = canonBook(opts.bonusBook);
  const held = [...new Set(opts.heldBooks.map(canonBook).filter((b) => b && b !== bonusBook))];

  const warm = await readBonusLiveBoard();
  const warmHasSnaps = Boolean(warm?.live.snapshots.length);
  const warmFresh = warmHasSnaps && warm!.ageMs < BONUS_BOARD_MAX_AGE_MS;
  // Prefer a fresh warm board; still accept a stale one over blocking Find entirely.
  const warmSnaps = warmHasSnaps ? warm!.live.snapshots : [];

  let snapshots = boardSnaps;
  if (bonusBook && held.length && warmSnaps.length) {
    snapshots = mergeSnapshots(boardSnaps, warmSnaps);
  }

  // No odds anywhere (warm missing + core boards empty) — keep the updating note.
  if (!snapshots.length) {
    return {
      flips: [],
      meta: {
        scannedEvents: 0,
        scannedAt: new Date().toISOString(),
        sports,
        truncated: false,
        oddsSource: { board: fromBoard, live: [] },
        note: 'Odds board updating — try again in a minute.',
        bonusCoverage: {
          sports: warm?.live.sports ?? [],
          liveEvents: warm?.live.eventsSnapshotted ?? 0,
          listedEvents: warm?.live.eventsListed ?? 0,
          leagues: warm?.live.leaguesTried ?? 0,
          flips: 0,
          bestRetention: null,
          stale: true,
          ageMs: warm?.ageMs,
          warmAt: warm?.at,
        },
      },
    };
  }

  const warmAt = warmHasSnaps ? warm!.at : boardAsOfMs(boardSnaps) || Date.now();
  const key = bonusCacheKey(sports, opts.bonus, opts.bonusBook, held, warmAt);
  const cached = toolsCacheGet<BonusPayload>(key);
  if (cached) return cached;

  const coverage: NonNullable<BonusPayload['meta']['bonusCoverage']> = {
    sports: warm?.live.sports ?? fromBoard,
    liveEvents: warm?.live.eventsSnapshotted ?? 0,
    listedEvents: warm?.live.eventsListed ?? boardSnaps.length,
    leagues: warm?.live.leaguesTried ?? 0,
    flips: 0,
    bestRetention: null,
    stale: !warmFresh,
    ageMs: warmHasSnaps ? warm!.ageMs : undefined,
    warmAt: warmHasSnaps ? warm!.at : undefined,
  };

  const flips = scanBonusFlips(snapshots, opts);
  coverage.flips = flips.length;
  coverage.bestRetention = flips[0]?.retention ?? null;

  const payload: BonusPayload = {
    flips,
    meta: {
      scannedEvents: snapshots.length,
      scannedAt: new Date(warmAt).toISOString(),
      sports,
      truncated: coverage.listedEvents > coverage.liveEvents,
      // Warm board is cache — never report a user-facing live odds pull.
      oddsSource: { board: fromBoard, live: [] },
      bonusCoverage: coverage,
    },
  };
  toolsCacheSet(key, payload);
  return payload;
}
