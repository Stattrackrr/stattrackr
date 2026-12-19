/*
 * Shared cache wrapper with optional Upstash Redis.
 * If UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set, uses Upstash REST API
 * (same backend in local and production).
 * Otherwise falls back to an in-memory process cache (empty on server start, lost on restart).
 *
 * Local dev – to use the same AFL (and other) cache as production, add to .env.local:
 *   UPSTASH_REDIS_REST_URL=<your Upstash REST URL>
 *   UPSTASH_REDIS_REST_TOKEN=<your Upstash REST token>
 *
 * Upstash Pay As You Go max request size is 10MB. We gzip larger values and skip Redis
 * (memory-only) when the HTTP body would still exceed that cap.
 */

import { createHash } from 'crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { gunzipSync, gzipSync } from 'zlib';

function upstashRestUrl(): string {
  return String(process.env.UPSTASH_REDIS_REST_URL || '').trim();
}
function upstashRestToken(): string {
  return String(process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
}
/** Lazy — Turbopack/dev can evaluate this module before env is fully injected. */
function hasUpstash(): boolean {
  return Boolean(upstashRestUrl() && upstashRestToken());
}
const fallbackWarnings = new Set<string>();
/** Stay under Upstash PAYG 10MB request limit after JSON wrapping of the SET body. */
const UPSTASH_MAX_REQUEST_BYTES = 8 * 1024 * 1024;
const GZIP_MIN_BYTES = 32 * 1024;
const GET_MANY_CHUNK = 20;
const UPSTASH_TIMEOUT_MS = 2000;
/** Strict ops guard data that must never be overwritten from a failed read, so they wait longer and retry. */
const STRICT_TIMEOUT_MS = 10_000;
const STRICT_ATTEMPTS = 3;
const STRICT_CHUNK = 10;
/** Replace KEYS[1] only if it still holds the exact value the caller read (sha1 ARGV[1], '' = absent). */
const CAS_SET_SCRIPT = `local cur = redis.call('GET', KEYS[1])
if cur then
  if redis.sha1hex(cur) ~= ARGV[1] then return 0 end
elseif ARGV[1] ~= '' then
  return 0
end
redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
return 1`;

type GzipPacked = { v: 1; encoding: 'gzip-json'; payload: string };

function isGzipPacked(value: unknown): value is GzipPacked {
  return (
    !!value &&
    typeof value === 'object' &&
    (value as GzipPacked).encoding === 'gzip-json' &&
    typeof (value as GzipPacked).payload === 'string'
  );
}

function unpackGzipJson<T>(value: unknown): T | null {
  if (!isGzipPacked(value)) return value as T;
  try {
    const json = gunzipSync(Buffer.from(value.payload, 'base64')).toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function encodeUpstashValue(value: unknown): { body: string; skipped: boolean } {
  if (isGzipPacked(value)) {
    const body = JSON.stringify(value);
    return { body, skipped: body.length > UPSTASH_MAX_REQUEST_BYTES };
  }
  const json = JSON.stringify(value);
  let body = json;
  if (json.length >= GZIP_MIN_BYTES) {
    const packed: GzipPacked = {
      v: 1,
      encoding: 'gzip-json',
      payload: gzipSync(Buffer.from(json), { level: 6 }).toString('base64'),
    };
    const packedJson = JSON.stringify(packed);
    if (packedJson.length < json.length) body = packedJson;
  }
  return { body, skipped: body.length > UPSTASH_MAX_REQUEST_BYTES };
}

function isUpstashTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'TimeoutError' ||
      error.name === 'AbortError' ||
      /aborted due to timeout/i.test(error.message))
  );
}

function sharedCacheErrorMessage(error: unknown): string {
  if (isUpstashTimeout(error)) return `Redis timed out after ${UPSTASH_TIMEOUT_MS}ms`;
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

function warnSharedCacheFallback(operation: string, error: unknown): void {
  const detail = sharedCacheErrorMessage(error);
  const key = `${operation}:${detail}`;
  if (fallbackWarnings.has(key)) return;
  fallbackWarnings.add(key);
  console.warn(`[sharedCache] ${operation} failed (${detail}); using in-memory cache`);
}

// One-time dev hint when using in-memory fallback (AFL props etc. will be empty until populated)
if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'development' && !hasUpstash()) {
  if (!(typeof globalThis !== 'undefined' && (globalThis as any).__sharedCacheDevHintShown)) {
    console.info(
      '[sharedCache] Using in-memory fallback. For same AFL cache as production, set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in .env.local'
    );
    try {
      (globalThis as any).__sharedCacheDevHintShown = true;
    } catch {}
  }
}

// Simple per-process fallback
const memory = new Map<string, { v: any; exp: number }>();

// A single aggregate per instrumented background job, never Redis keys or values.
// Counts submitted reads (including retries), not provider billing or HTTP overhead.
const readMetrics = new AsyncLocalStorage<{ get: number; mget: number; keys: number; valueBytes: number }>();

export function withRedisReadMetrics<Args extends unknown[], T>(job: string, handler: (...args: Args) => Promise<T>) {
  return async (...args: Args): Promise<T> => {
    const counters = { get: 0, mget: 0, keys: 0, valueBytes: 0 };
    try {
      return await readMetrics.run(counters, handler, ...args);
    } finally {
      if (counters.keys) console.info('[redis-reads]', { job, ...counters });
    }
  };
}

function countReads(commands: unknown[][]) {
  const counters = readMetrics.getStore();
  if (!counters) return;
  for (const cmd of commands) {
    if (cmd[0] === 'GET') counters.get++;
    else if (cmd[0] === 'MGET') counters.mget++;
    else continue;
    counters.keys += cmd.length - 1;
  }
}

function countReadBytes(commands: unknown[][], rows: unknown[]) {
  const counters = readMetrics.getStore();
  if (!counters) return;
  rows.forEach((row, i) => {
    const op = commands[i]?.[0];
    if (op !== 'GET' && op !== 'MGET') return;
    const result = row && typeof row === 'object' && 'result' in row ? row.result : row;
    for (const value of Array.isArray(result) ? result : [result]) {
      if (typeof value === 'string') counters.valueBytes += Buffer.byteLength(value);
    }
  });
}

async function upstashPipeline(commands: unknown[][]): Promise<unknown[]> {
  const run = () => {
    countReads(commands);
    return fetch(`${upstashRestUrl()}/pipeline`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${upstashRestToken()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(commands),
      signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
    });
  };
  let res: Response;
  try {
    res = await run();
  } catch (error) {
    if (!isUpstashTimeout(error)) throw error;
    res = await run();
  }
  // PAYG also limits the size of a single command's reply. Fall through to
  // readJsonChunk's original per-key pipeline if the combined reply is too big.
  if (res.status === 413 && commands.length === 1 && commands[0][0] === 'MGET') return [];
  if (!res.ok) throw new Error(`Upstash error ${res.status}`);
  const json = (await res.json()) as unknown[];
  if (!Array.isArray(json)) return [];
  countReadBytes(commands, json);
  return json;
}

async function upstash(command: unknown[]): Promise<unknown> {
  const json = await upstashPipeline([command]);
  return json[0];
}

// Upstash bills a pipeline of N GETs as N commands, but a single MGET as one.
// Only use this for ordinary JSON string caches: MGET treats a wrong-type key
// as absent, which is unsafe for strict reads guarding compare-and-set writes.
async function readJsonChunk(keys: string[]): Promise<Array<string | null>> {
  const unique = [...new Set(keys)];
  const response = await upstash(['MGET', ...unique]);
  const values = response && typeof response === 'object' && 'result' in response
    ? response.result
    : response;
  if (
    !Array.isArray(values) ||
    values.length !== unique.length ||
    !values.every((v) => v === null || typeof v === 'string')
  ) {
    // Keep a denied/unsupported MGET or an invalid response from turning a
    // whole batch into misses. Don't fan out on a transport failure/outage.
    const rows = await upstashPipeline(keys.map((key) => ['GET', key]));
    if (rows.length !== keys.length) throw new Error('Invalid Redis GET pipeline response');
    return rows.map((row) => {
      const value = row && typeof row === 'object' && 'result' in row ? row.result : row;
      return typeof value === 'string' ? value : null;
    });
  }
  if (unique.length === keys.length) return values;
  const byKey = new Map(unique.map((key, i) => [key, values[i]]));
  return keys.map((key) => byKey.get(key) ?? null);
}

/** Every command must succeed; any transport, HTTP, or per-command error throws. */
async function upstashPipelineStrict(commands: unknown[][]): Promise<unknown[]> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < STRICT_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    try {
      countReads(commands);
      const res = await fetch(`${upstashRestUrl()}/pipeline`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstashRestToken()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(STRICT_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Upstash error ${res.status}`);
      const json = (await res.json()) as unknown;
      if (!Array.isArray(json) || json.length !== commands.length) {
        throw new Error('Upstash pipeline returned a malformed response');
      }
      countReadBytes(commands, json);
      return json.map((item) => {
        if (item && typeof item === 'object' && 'error' in item && (item as { error?: unknown }).error) {
          throw new Error(`Upstash command error: ${String((item as { error: unknown }).error)}`);
        }
        return item && typeof item === 'object' && 'result' in item ? (item as { result: unknown }).result : item;
      });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function sha1(value: string): string {
  return createHash('sha1').update(value).digest('hex');
}

/** Decode a raw stored string. Returns undefined when the value exists but cannot be decoded. */
export function decodeSharedCacheRaw<T>(raw: string | null): T | null | undefined {
  if (raw == null || raw === '') return null;
  try {
    const value = unpackGzipJson<T>(JSON.parse(raw));
    return value == null ? undefined : value;
  } catch {
    return undefined;
  }
}

export type SharedCacheCasEntry = {
  key: string;
  /** The raw string returned by getRawManyStrict, or null when the key was absent. */
  expectedRaw: string | null;
  value: unknown;
  ttlSeconds: number;
};

/** 'redis' when UPSTASH_* are set (shared across processes); 'memory' otherwise (per-process). */
export function getSharedCacheBackend(): 'redis' | 'memory' {
  return hasUpstash() ? 'redis' : 'memory';
}

export const sharedCache = {
  async getJSON<T = any>(key: string): Promise<T | null> {
    if (hasUpstash()) {
      try {
        const r = await upstash(['GET', key]);
        // Upstash REST returns { result: value }; pipeline may also return raw value or [_, value]
        const val =
          r != null && typeof r === 'object' && 'result' in r
            ? (r as { result: string | null }).result
            : Array.isArray(r)
              ? r[1]
              : typeof r === 'string'
                ? r
                : null;
        if (val == null || val === '') return null;
        try {
          return unpackGzipJson<T>(JSON.parse(val as string));
        } catch {
          return null;
        }
      } catch (error) {
        warnSharedCacheFallback('redis GET', error);
      }
    }
    // memory fallback
    const hit = memory.get(key);
    if (!hit) return null;
    if (hit.exp && Date.now() > hit.exp) { memory.delete(key); return null; }
    return hit.v as T;
  },
  /** Bounded MGETs, preserving input order and nulls for missing keys. */
  async getJSONMany<T = any>(keys: string[]): Promise<Array<T | null>> {
    if (!keys.length) return [];
    if (hasUpstash() && keys.length > GET_MANY_CHUNK) {
      const out: Array<T | null> = [];
      // Keep two requests in flight for the common 40-player batches.
      for (let i = 0; i < keys.length; i += 2 * GET_MANY_CHUNK) {
        const mid = i + GET_MANY_CHUNK;
        const [first, second] = await Promise.all([
          sharedCache.getJSONMany<T>(keys.slice(i, mid)),
          sharedCache.getJSONMany<T>(keys.slice(mid, mid + GET_MANY_CHUNK)),
        ]);
        out.push(...first, ...second);
      }
      return out;
    }
    if (hasUpstash()) {
      try {
        const values = await readJsonChunk(keys);
        return values.map((raw) => decodeSharedCacheRaw<T>(raw) ?? null);
      } catch (error) {
        warnSharedCacheFallback('redis MGET', error);
      }
    }
    return keys.map((key) => {
      const hit = memory.get(key);
      if (!hit) return null;
      if (hit.exp && Date.now() > hit.exp) {
        memory.delete(key);
        return null;
      }
      return hit.v as T;
    });
  },
  /**
   * Raw stored strings for keys (null = absent). Never falls back to memory on a Redis failure:
   * throws instead, so callers cannot mistake "could not read" for "nothing stored".
   */
  async getRawManyStrict(keys: string[]): Promise<Array<string | null>> {
    if (!keys.length) return [];
    if (!hasUpstash()) {
      return keys.map((key) => {
        const hit = memory.get(key);
        if (!hit || (hit.exp && Date.now() > hit.exp)) return null;
        return JSON.stringify(hit.v);
      });
    }
    const out: Array<string | null> = [];
    for (let i = 0; i < keys.length; i += STRICT_CHUNK) {
      const chunk = keys.slice(i, i + STRICT_CHUNK);
      const results = await upstashPipelineStrict(chunk.map((key) => ['GET', key]));
      for (const result of results) {
        if (result == null) out.push(null);
        else if (typeof result === 'string') out.push(result);
        else throw new Error('Upstash GET returned a non-string value');
      }
    }
    return out;
  },
  /**
   * Atomic compare-and-set per key: writes only if the key still holds expectedRaw.
   * Returns per-entry true (written) / false (changed since read, or too large). Throws on Redis failure.
   */
  async casSetMany(entries: SharedCacheCasEntry[]): Promise<boolean[]> {
    if (!entries.length) return [];
    if (!hasUpstash()) {
      return entries.map(({ key, expectedRaw, value, ttlSeconds }) => {
        const hit = memory.get(key);
        const live = hit && !(hit.exp && Date.now() > hit.exp) ? JSON.stringify(hit.v) : null;
        if (live !== expectedRaw) return false;
        memory.set(key, { v: value, exp: ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0 });
        return true;
      });
    }
    const out: boolean[] = new Array(entries.length).fill(false);
    for (let i = 0; i < entries.length; i += STRICT_CHUNK) {
      const chunk = entries.slice(i, i + STRICT_CHUNK);
      const commands: unknown[][] = [];
      const slots: number[] = [];
      chunk.forEach(({ key, expectedRaw, value, ttlSeconds }, j) => {
        const { body, skipped } = encodeUpstashValue(value);
        if (skipped) {
          console.warn(`[sharedCache] skip Redis CAS ${key} (${body.length} bytes > ${UPSTASH_MAX_REQUEST_BYTES})`);
          return;
        }
        const expected = expectedRaw == null ? '' : sha1(expectedRaw);
        commands.push(['EVAL', CAS_SET_SCRIPT, 1, key, expected, body, String(ttlSeconds)]);
        slots.push(i + j);
      });
      if (!commands.length) continue;
      const results = await upstashPipelineStrict(commands);
      results.forEach((result, j) => {
        const applied = Number(result) === 1;
        out[slots[j]] = applied;
        if (applied) {
          const entry = entries[slots[j]];
          memory.set(entry.key, {
            v: entry.value,
            exp: entry.ttlSeconds > 0 ? Date.now() + entry.ttlSeconds * 1000 : 0,
          });
        }
      });
    }
    return out;
  },
  async deleteJSON(key: string): Promise<void> {
    if (hasUpstash()) {
      try {
        await upstash(['DEL', key]);
      } catch (error) {
        warnSharedCacheFallback('redis DEL', error);
      }
    }
    memory.delete(key);
  },
  /** `skipMemory`: with Redis configured, don't also keep the value in this process (caller caches it). */
  async setJSON(key: string, value: any, ttlSeconds: number, opts?: { skipMemory?: boolean }): Promise<void> {
    const exp = ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0;
    if (!(opts?.skipMemory && hasUpstash())) memory.set(key, { v: value, exp });
    if (!hasUpstash()) return;
    try {
      const { body, skipped } = encodeUpstashValue(value);
      if (skipped) {
        console.warn(
          `[sharedCache] skip Redis SET ${key} (${body.length} bytes > ${UPSTASH_MAX_REQUEST_BYTES}); memory-only`
        );
        return;
      }
      await upstash(['SET', key, body, 'EX', ttlSeconds]);
    } catch (error) {
      warnSharedCacheFallback('redis SET', error);
    }
  },
  /** Batch SET via chunked Upstash pipeline round-trips. */
  async setJSONMany(
    entries: Array<{ key: string; value: unknown; ttlSeconds: number }>
  ): Promise<void> {
    const SET_CHUNK = 15;
    for (const { key, value, ttlSeconds } of entries) {
      const exp = ttlSeconds > 0 ? Date.now() + ttlSeconds * 1000 : 0;
      memory.set(key, { v: value, exp });
    }
    if (!hasUpstash() || !entries.length) return;
    for (let i = 0; i < entries.length; i += SET_CHUNK) {
      const chunk = entries.slice(i, i + SET_CHUNK);
      try {
        const commands: unknown[][] = [];
        for (const { key, value, ttlSeconds } of chunk) {
          const { body, skipped } = encodeUpstashValue(value);
          if (skipped) {
            console.warn(
              `[sharedCache] skip Redis SET ${key} (${body.length} bytes > ${UPSTASH_MAX_REQUEST_BYTES}); memory-only`
            );
            continue;
          }
          commands.push(['SET', key, body, 'EX', ttlSeconds]);
        }
        if (!commands.length) continue;
        await upstashPipeline(commands);
      } catch (error) {
        warnSharedCacheFallback('redis SET pipeline', error);
      }
    }
  },
  /** Delete all keys whose string key starts with prefix (e.g. "afl_prop_stats_v1"). */
  async clearKeysByPrefix(prefix: string): Promise<number> {
    const match = prefix.endsWith('*') ? prefix : `${prefix}*`;
    if (hasUpstash()) {
      try {
        let cursor: number | string = 0;
        const keys: string[] = [];
        const maxScans = 200;
        let scans = 0;
        do {
          const raw = await upstash(['SCAN', String(cursor), 'MATCH', match, 'COUNT', 500]);
          const res = raw != null && typeof raw === 'object' && 'result' in raw ? (raw as { result: unknown }).result : raw;
          const arr = Array.isArray(res) ? res : [];
          const next = arr[0];
          const keyList = arr[1];
          cursor = typeof next === 'string' ? next : next;
          const nextNum = typeof cursor === 'string' ? parseInt(cursor, 10) : Number(cursor);
          cursor = Number.isFinite(nextNum) ? nextNum : 0;
          if (Array.isArray(keyList)) keys.push(...keyList.filter((k): k is string => typeof k === 'string'));
          if (++scans >= maxScans) break;
        } while (cursor !== 0);
        let deleted = 0;
        for (let i = 0; i < keys.length; i += 100) {
          const batch = keys.slice(i, i + 100);
          if (batch.length === 0) continue;
          await upstash(['DEL', ...batch]);
          deleted += batch.length;
        }
        return deleted;
      } catch (error) {
        warnSharedCacheFallback('redis prefix clear', error);
      }
    }
    let deleted = 0;
    for (const key of memory.keys()) {
      if (key.startsWith(prefix)) {
        memory.delete(key);
        deleted++;
      }
    }
    return deleted;
  },
};

export default sharedCache;
