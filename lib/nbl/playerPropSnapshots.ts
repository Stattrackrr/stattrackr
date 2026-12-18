/**
 * Durable odds-api.net (Sportsbet / TAB / Bet365 / Unibet) NBL player-line snapshots.
 * Live board vanishes after tip — these files keep closing O/Us / milestones.
 */

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { decimalToAmerican } from '@/lib/currencyUtils';
import { recordNblLineMoves } from '@/lib/nbl/lineMovement';
import { appendNblPlayerPropHistory } from '@/lib/nbl/oddsHistory';
import {
  classifyPulseNblMarket,
  isPulsePlayerName,
  pulseMarketPlayerName,
  type PulseNblGame,
} from '@/lib/nbl/pulseScore';
import sharedCache from '@/lib/sharedCache';

export const NBL_PLAYER_PROP_SNAPSHOT_DIR = path.join(
  process.cwd(),
  'data',
  'nbl-model',
  'cache',
  'player-prop-lines'
);

const REDIS_PREFIX = 'nbl_ps_lines_v1:';
const REDIS_INDEX_KEY = 'nbl_ps_lines_index_v1';
const REDIS_TTL_SECONDS = 400 * 24 * 60 * 60;
const CLOSE_GRACE_MS = 5 * 60 * 1000;

export const NBL_SNAP_STATS = ['points', 'rebounds', 'assists', 'threeMade', 'pra', 'pr', 'pa', 'ra'] as const;
export type NblSnapStat = (typeof NBL_SNAP_STATS)[number];

export function isNblSnapStat(stat: string): stat is NblSnapStat {
  return (NBL_SNAP_STATS as readonly string[]).includes(stat);
}

export type NblSnapLine = {
  player: string;
  playerKey: string;
  book: string;
  stat: NblSnapStat;
  kind: 'ou' | 'milestone';
  line: number;
  label: string;
  over: string;
  under: string;
  overDecimal: number | null;
  underDecimal: number | null;
};

export type NblPlayerPropSnapshot = {
  gameId: string;
  gameKey: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  capturedAt: string;
  closing: boolean;
  source: 'odds-api-net' | 'pulsescore';
  books: string[];
  lineCount: number;
  lines: NblSnapLine[];
};

function slug(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function nblPlayerPropGameKey(home: string, away: string, commenceTime: string): string {
  const day = String(commenceTime || '').slice(0, 10);
  return `${day}_${slug(home)}_vs_${slug(away)}`;
}

function snapshotPath(gameKey: string): string {
  return path.join(NBL_PLAYER_PROP_SNAPSHOT_DIR, `${gameKey}.json`);
}

function stripPlayerLabel(raw: string): string {
  return String(raw || '')
    .replace(/\s*\([^)]*\)\s*$/g, '')
    .replace(/\s+(over|under)\b.*$/i, '')
    .trim();
}

export function playerKeyOf(s: string): string {
  return stripPlayerLabel(s)
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function americanFromDecimal(odds: number | undefined): string {
  if (odds == null || !Number.isFinite(odds) || odds <= 1) return 'N/A';
  return decimalToAmerican(odds);
}

function sideOf(sel: { canonicalOutcome?: string; rawName?: string; name?: string }): 'over' | 'under' | null {
  const blob = `${sel.canonicalOutcome || ''} ${sel.rawName || ''} ${sel.name || ''}`.toLowerCase();
  if (/\bunder\b/.test(blob)) return 'under';
  if (/\bover\b/.test(blob)) return 'over';
  return 'over';
}

export function flattenPulseNblGame(game: PulseNblGame): NblSnapLine[] {
  const grouped = new Map<string, NblSnapLine>();
  for (const book of game.bookmakers || []) {
    for (const market of book.markets || []) {
      if (market.isActive === false) continue;
      const parsed = classifyPulseNblMarket(market);
      if (!parsed) continue;
      const periodBlob = `${market.period || ''} ${market.rawName || ''} ${market.name || ''}`.toLowerCase();
      if (/\b(1st|first|2nd|second|3rd|third|4th|fourth)\s*(quarter|qtr|period)\b|\bq[1-4]\b|\bquarter\s*[1-4]\b|\b[1-4]q\b/.test(periodBlob)) {
        continue;
      }
      if (!isNblSnapStat(parsed.stat)) continue;
      const twoWay = parsed.kind === 'ou';
      for (const sel of market.selections || []) {
        if (sel.isActive === false) continue;
        if (
          !twoWay &&
          /\bno\b/i.test(`${sel.canonicalOutcome || ''} ${sel.rawName || ''} ${sel.name || ''}`)
        ) {
          continue;
        }
        const player = pulseMarketPlayerName(market, sel);
        if (!isPulsePlayerName(player)) continue;
        const odds = typeof sel.odds === 'number' && Number.isFinite(sel.odds) ? sel.odds : null;
        if (odds == null || odds <= 1) continue;

        let line =
          typeof sel.line === 'number' && Number.isFinite(sel.line)
            ? sel.line
            : typeof market.line === 'number' && Number.isFinite(market.line)
              ? market.line
              : null;
        let label: string;
        if (parsed.kind === 'milestone' && parsed.threshold != null) {
          line = parsed.threshold - 0.5;
          label = `${parsed.threshold}+`;
        } else if (line == null) {
          continue;
        } else {
          label = String(line);
        }
        if (parsed.stat === 'points' && line > 80) continue;

        const key = `${book.name}|${playerKeyOf(player)}|${parsed.stat}|${parsed.kind}|${line}`;
        const existing = grouped.get(key) ?? {
          player,
          playerKey: playerKeyOf(player),
          book: book.name,
          stat: parsed.stat,
          kind: parsed.kind,
          line,
          label,
          over: 'N/A',
          under: 'N/A',
          overDecimal: null,
          underDecimal: null,
        };
        const side = parsed.kind === 'milestone' ? 'over' : sideOf(sel);
        if (side === 'under') {
          existing.underDecimal = odds;
          existing.under = americanFromDecimal(odds);
        } else {
          existing.overDecimal = odds;
          existing.over = americanFromDecimal(odds);
        }
        grouped.set(key, existing);
      }
    }
  }
  return [...grouped.values()].sort((a, b) => {
    const p = a.player.localeCompare(b.player);
    if (p) return p;
    const s = a.stat.localeCompare(b.stat);
    if (s) return s;
    if (a.line !== b.line) return a.line - b.line;
    return a.book.localeCompare(b.book);
  });
}

function buildSnapshot(game: PulseNblGame, nowIso: string, closing: boolean): NblPlayerPropSnapshot | null {
  const lines = flattenPulseNblGame(game);
  if (!lines.length) return null;
  const gameKey = nblPlayerPropGameKey(game.homeTeam, game.awayTeam, game.commenceTime);
  return {
    gameId: game.gameId,
    gameKey,
    homeTeam: game.homeTeam,
    awayTeam: game.awayTeam,
    commenceTime: game.commenceTime,
    capturedAt: nowIso,
    closing,
    source: 'odds-api-net',
    books: [...new Set(lines.map((l) => l.book))],
    lineCount: lines.length,
    lines,
  };
}

function gameHasStarted(commenceTime: string, nowMs: number): boolean {
  const t = Date.parse(commenceTime);
  if (!Number.isFinite(t)) return false;
  return nowMs >= t + CLOSE_GRACE_MS;
}

function twoWayOuCount(snap: NblPlayerPropSnapshot): number {
  return snap.lines.filter(
    (line) => line.kind === 'ou' && line.under !== 'N/A' && line.over !== 'N/A' && isPulsePlayerName(line.player)
  ).length;
}

function lineMergeKey(line: NblSnapLine): string {
  return `${line.book}|${line.playerKey}|${line.stat}|${line.kind}|${line.line}`;
}

function betterSnapshot(prev: NblPlayerPropSnapshot | null, next: NblPlayerPropSnapshot): NblPlayerPropSnapshot {
  if (!prev) return next;
  if (prev.closing && !next.closing) return prev;
  const byKey = new Map<string, NblSnapLine>();
  for (const line of prev.lines) byKey.set(lineMergeKey(line), { ...line });
  for (const line of next.lines) {
    const key = lineMergeKey(line);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, { ...line });
      continue;
    }
    if (existing.over === 'N/A' && line.over !== 'N/A') {
      existing.over = line.over;
      existing.overDecimal = line.overDecimal;
    }
    if (existing.under === 'N/A' && line.under !== 'N/A') {
      existing.under = line.under;
      existing.underDecimal = line.underDecimal;
    }
    if (line.kind === 'ou') existing.kind = 'ou';
    if (isPulsePlayerName(line.player) && !isPulsePlayerName(existing.player)) {
      existing.player = line.player;
      existing.playerKey = line.playerKey;
    }
  }
  const mergedLines = [...byKey.values()];
  const merged: NblPlayerPropSnapshot = {
    ...next,
    homeTeam: prev.homeTeam || next.homeTeam,
    awayTeam: prev.awayTeam || next.awayTeam,
    closing: prev.closing || next.closing,
    books: [...new Set([...prev.books, ...next.books])],
    lines: mergedLines,
    lineCount: mergedLines.length,
  };
  if (prev.closing && twoWayOuCount(prev) >= twoWayOuCount(merged)) return prev;
  return merged;
}

function readDiskSnapshot(gameKey: string): NblPlayerPropSnapshot | null {
  try {
    const file = snapshotPath(gameKey);
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as NblPlayerPropSnapshot;
    if (!raw || !Array.isArray(raw.lines)) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeDiskSnapshot(snap: NblPlayerPropSnapshot): void {
  fs.mkdirSync(NBL_PLAYER_PROP_SNAPSHOT_DIR, { recursive: true });
  fs.writeFileSync(snapshotPath(snap.gameKey), `${JSON.stringify(snap, null, 2)}\n`, 'utf8');
}

async function readRedisSnapshot(gameKey: string): Promise<NblPlayerPropSnapshot | null> {
  try {
    const raw = await sharedCache.getJSON<NblPlayerPropSnapshot>(`${REDIS_PREFIX}${gameKey}`);
    if (!raw || !Array.isArray(raw.lines)) return null;
    return raw;
  } catch {
    return null;
  }
}

/** Write when lines change; skip identical rewrites so */5 odds cron stays fast without bandwidth spam. */
async function writeRedisSnapshot(snap: NblPlayerPropSnapshot): Promise<void> {
  const key = `${REDIS_PREFIX}${snap.gameKey}`;
  const fpKey = `${REDIS_PREFIX}fp:${snap.gameKey}`;
  const fp = createHash('sha1')
    .update(JSON.stringify({ lines: snap.lines, closing: snap.closing, lineCount: snap.lineCount }))
    .digest('hex');
  try {
    const prevFp = await sharedCache.getJSON<string>(fpKey);
    if (prevFp === fp) return;
  } catch {
    /* write anyway */
  }
  await sharedCache.setJSON(key, snap, REDIS_TTL_SECONDS);
  await sharedCache.setJSON(fpKey, fp, REDIS_TTL_SECONDS);
  const index = (await sharedCache.getJSON<string[]>(REDIS_INDEX_KEY)) ?? [];
  if (!index.includes(snap.gameKey)) {
    index.push(snap.gameKey);
    await sharedCache.setJSON(REDIS_INDEX_KEY, index, REDIS_TTL_SECONDS);
  }
}

export async function listNblPlayerPropSnapshotsFromRedis(): Promise<NblPlayerPropSnapshot[]> {
  try {
    const keys = (await sharedCache.getJSON<string[]>(REDIS_INDEX_KEY)) ?? [];
    if (!keys.length) return [];
    // Cap MGET — full-season index fan-out was burning command quota.
    const limited = keys.slice(-40);
    const rows = await sharedCache.getJSONMany<NblPlayerPropSnapshot>(
      limited.map((key) => `${REDIS_PREFIX}${key}`)
    );
    return rows.filter((row): row is NblPlayerPropSnapshot => Boolean(row && Array.isArray(row.lines)));
  } catch {
    return [];
  }
}

type SnapshotListCache = { at: number; snaps: NblPlayerPropSnapshot[] };
const SNAPSHOT_LIST_TTL_MS = 10 * 60 * 1000;
const snapshotListGlobals: { cache: SnapshotListCache | null; inflight: Promise<NblPlayerPropSnapshot[]> | null } =
  ((globalThis as { __nblPropSnapList?: { cache: SnapshotListCache | null; inflight: Promise<NblPlayerPropSnapshot[]> | null } })
    .__nblPropSnapList ??= { cache: null, inflight: null });

/** Prefer one complete snapshot over a deep line-merge when listing (merge is for ingest writes). */
function preferSnapshot(prev: NblPlayerPropSnapshot, next: NblPlayerPropSnapshot): NblPlayerPropSnapshot {
  if (prev.closing !== next.closing) return prev.closing ? prev : next;
  if ((next.lineCount || 0) !== (prev.lineCount || 0)) {
    return (next.lineCount || 0) > (prev.lineCount || 0) ? next : prev;
  }
  return String(next.capturedAt || '').localeCompare(String(prev.capturedAt || '')) >= 0 ? next : prev;
}

async function loadNblPlayerPropSnapshotsUncached(): Promise<NblPlayerPropSnapshot[]> {
  const byKey = new Map<string, NblPlayerPropSnapshot>();
  for (const snap of [...listNblPlayerPropSnapshotsFromDisk(), ...(await listNblPlayerPropSnapshotsFromRedis())]) {
    const prev = byKey.get(snap.gameKey);
    byKey.set(snap.gameKey, prev ? preferSnapshot(prev, snap) : snap);
  }
  return [...byKey.values()];
}

/** Disk + Redis merge, process-memory cached (~10m) so similar-players / props list stay fast. */
export async function listNblPlayerPropSnapshots(): Promise<NblPlayerPropSnapshot[]> {
  const hit = snapshotListGlobals.cache;
  if (hit && Date.now() - hit.at < SNAPSHOT_LIST_TTL_MS) return hit.snaps;
  if (snapshotListGlobals.inflight) return snapshotListGlobals.inflight;
  const promise = loadNblPlayerPropSnapshotsUncached()
    .then((snaps) => {
      snapshotListGlobals.cache = { at: Date.now(), snaps };
      return snaps;
    })
    .finally(() => {
      snapshotListGlobals.inflight = null;
    });
  snapshotListGlobals.inflight = promise;
  return promise;
}

/** Drop the in-process snapshot list cache (after ingest writes). */
export function invalidateNblPlayerPropSnapshotListCache(): void {
  snapshotListGlobals.cache = null;
}

export async function persistNblPlayerPropSnapshots(
  games: PulseNblGame[],
  options?: { disk?: boolean }
): Promise<{ saved: number; frozen: number; skipped: number; historyWrites: number }> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const writeDisk = options?.disk !== false;
  let saved = 0;
  let frozen = 0;
  let skipped = 0;
  let historyWrites = 0;

  for (const game of games) {
    const started = gameHasStarted(game.commenceTime, nowMs);
    const incoming = buildSnapshot(game, nowIso, started);
    const gameKey = nblPlayerPropGameKey(game.homeTeam, game.awayTeam, game.commenceTime);
    const prev = (writeDisk ? readDiskSnapshot(gameKey) : null) ?? (await readRedisSnapshot(gameKey));

    // Timestamped O/U history: the live board as seen right now (pre-merge),
    // appended only when it differs from the previous capture.
    if (writeDisk && incoming && !started) {
      try {
        if (appendNblPlayerPropHistory(incoming, nowIso)) historyWrites += 1;
      } catch {
        /* Vercel FS is read-only */
      }
    }
    if (incoming && !started) {
      try {
        await recordNblLineMoves(incoming, nowIso, { seedFromDisk: writeDisk });
      } catch {
        /* line movement is best-effort; never block the snapshot write */
      }
    }

    if (!incoming) {
      if (prev && !prev.closing && started) {
        const closed = { ...prev, closing: true };
        if (writeDisk) {
          try {
            writeDiskSnapshot(closed);
          } catch {
            /* Vercel FS is read-only */
          }
        }
        await writeRedisSnapshot(closed);
        frozen += 1;
      } else {
        skipped += 1;
      }
      continue;
    }

    const merged = betterSnapshot(prev, incoming);
    const becameClosing = !prev?.closing && merged.closing;
    if (prev?.closing && prev.gameKey === merged.gameKey) {
      skipped += 1;
      continue;
    }
    if (writeDisk) {
      try {
        writeDiskSnapshot(merged);
      } catch {
        /* Vercel FS is read-only */
      }
    }
    await writeRedisSnapshot(merged);
    saved += 1;
    if (becameClosing) frozen += 1;
  }

  if (saved || frozen) invalidateNblPlayerPropSnapshotListCache();
  return { saved, frozen, skipped, historyWrites };
}

export function listNblPlayerPropSnapshotsFromDisk(): NblPlayerPropSnapshot[] {
  try {
    if (!fs.existsSync(NBL_PLAYER_PROP_SNAPSHOT_DIR)) return [];
    return fs
      .readdirSync(NBL_PLAYER_PROP_SNAPSHOT_DIR)
      .filter((name) => name.endsWith('.json'))
      .map((name) => readDiskSnapshot(name.replace(/\.json$/i, '')))
      .filter((row): row is NblPlayerPropSnapshot => Boolean(row));
  } catch {
    return [];
  }
}

export function readNblPlayerPropSnapshotByGameKey(gameKey: string): NblPlayerPropSnapshot | null {
  return readDiskSnapshot(gameKey);
}

export async function readNblPlayerPropSnapshotByKeyAsync(gameKey: string): Promise<NblPlayerPropSnapshot | null> {
  return readDiskSnapshot(gameKey) ?? (await readRedisSnapshot(gameKey));
}

export function readNblPlayerPropSnapshotFile(
  home: string,
  away: string,
  commenceTime: string
): NblPlayerPropSnapshot | null {
  return readDiskSnapshot(nblPlayerPropGameKey(home, away, commenceTime));
}

export async function readNblPlayerPropSnapshot(
  home: string,
  away: string,
  commenceTime: string
): Promise<NblPlayerPropSnapshot | null> {
  const gameKey = nblPlayerPropGameKey(home, away, commenceTime);
  return readDiskSnapshot(gameKey) ?? (await readRedisSnapshot(gameKey));
}
