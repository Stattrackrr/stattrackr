import { NextResponse } from 'next/server';
import {
  aflEnrichedPayloadHasUsableStats,
  aflEnrichedPayloadIsDegraded,
  aflListRowHasTwoWayOdds,
  getAflStaleEnrichedPayload,
  listAflPlayerPropsFromCache,
  listAflPlayerPropsFromCacheWithGames,
  markAflEnrichedPayloadStale,
  persistAflStaleEnrichedPayload,
  refreshAflPlayerPropsCache,
  type AflListPropRow,
} from '@/lib/aflPlayerPropsCache';
import { filterAflEnrichedListPayload, AFL_USER_NO_ODDS, aflEnrichedPayloadHasEligibleLiveRows } from '@/lib/combinedPropsSnapshotTypes';
import {
  AFL_LIST_ENRICHED_RESPONSE_CACHE_KEY,
  AFL_LIST_ENRICHED_SUPABASE_CACHE_KEY,
  clearAflEnrichedListCaches,
  enrichedPayloadMatchesCurrentOddsSlate,
  enrichedPayloadSlateChanged,
  registerAflEnrichedListMemoryInvalidate,
} from '@/lib/aflEnrichedListCache';
import { getAflPropStats, getAflPropStatsCacheKey, type AflPropStatsDebug } from '@/lib/aflPropStatsCache';
import { filterAflPropsEligibleGames, getAflOddsCache, refreshAflOddsData, setAflOddsCache, type AflGameOdds } from '@/lib/refreshAflOdds';
import sharedCache, { getSharedCacheBackend } from '@/lib/sharedCache';
import { getAflPlayerTeamMapFromFiles, lookupAflPlayerTeamFromMaps } from '@/lib/aflPlayerTeamResolver';
import { getAflPlayerPositionMap, getAflPlayerTeamMapFromFantasy } from '@/lib/aflFantasyPositions';
import {
  loadDvpMapsFromFiles,
  loadDepthDvpTeamTotalsFromFiles,
  getDvpLookupTeamTotal,
  getDepthDvpTeamTotal,
  DVP_MATCHUP_SEASON,
  type DvpMaps,
} from '@/lib/aflDvpLookup';
import { normalizeAflPlayerNameForMatch } from '@/lib/aflPlayerNameUtils';
import { toOfficialAflTeamDisplayName, opponentToFootywireTeam } from '@/lib/aflTeamMapping';
import { setNBACache } from '@/lib/nbaCache';
import { getAflDisposalsProjection, getAflDisposalsProjectionPayloadMeta } from '@/lib/aflDisposalsModel';
import {
  findDfsRoleGroup,
  findDfsRolePlayer,
  loadDfsRolePlayers,
  normalizeFantasyPositionToDvp,
  resolveDfsRoleDisplayLabel,
  preferredDepthRoleForPlayer,
  depthRoleFromFantasyPosition,
  depthRoleApiPosition,
  type AflDepthRole,
} from '@/lib/aflDfsRoleMap';
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;
/** List is always dynamic/no-store; user path is strict cache-read for low latency. */
const AFL_LIST_CACHE_CONTROL = 'private, no-store';
// User-facing list endpoint: attach cached stats on cache miss so props cards
// are not stuck on N/A when the enriched snapshot is cold. Full FootyInfo
// compute and depth DvP HTTP stay on the cron path.
const MISS_COMPUTE_SYNC_LIMIT_NO_CRON = 80;
const MISS_COMPUTE_BG_LIMIT_NO_CRON = 250;
const MISS_COMPUTE_CONCURRENCY = 3;
const AFL_ENRICH_CONTEXT_TTL_MS = 5 * 60 * 1000;
// Keep the pre-enriched list warm across cron intervals so user page loads stay instant.
// AFL odds refresh runs about every 3 hours, so this gives overlap instead of dropping cold.
const AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS = 4 * 60 * 60;
const AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_MINUTES = Math.max(
  1,
  Math.ceil(AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS / 60)
);

type AflEnrichContext = {
  playerTeamMap: Map<string, string>;
  fantasyTeamMap: Map<string, string>;
  positionMap: Map<string, string>;
  dvpMaps: DvpMaps;
};

let aflEnrichContextCache: { expiresAt: number; value: AflEnrichContext } | null = null;
let aflEnrichContextInFlight: Promise<AflEnrichContext> | null = null;
let aflEnrichedPayloadMemoryCache: { expiresAt: number; payload: Record<string, unknown> } | null = null;

registerAflEnrichedListMemoryInvalidate(() => {
  aflEnrichedPayloadMemoryCache = null;
});
const FANTASY_POSITIONS_API_CACHE_TTL_MS = 5 * 60 * 1000;
let fantasyPositionsApiCache:
  | {
      expiresAt: number;
      byName: Map<string, string>;
      byInitialSurnameTeam: Map<string, string>;
    }
  | null = null;
let fantasyPositionsApiInFlight:
  | Promise<{ byName: Map<string, string>; byInitialSurnameTeam: Map<string, string> }>
  | null = null;

function normalizeTeamKeyForPosition(team: string | null | undefined): string {
  if (!team) return '';
  return toOfficialAflTeamDisplayName(team).trim().toLowerCase();
}

async function loadAflEnrichContext(): Promise<AflEnrichContext> {
  const seasonForTeam = new Date().getFullYear();
  const seasonForPos = new Date().getFullYear();
  const [
    playerTeamMap,
    fantasyTeamMap,
    dvpMaps,
    positionMapCurrent,
    positionMapPrev,
  ] = await Promise.all([
    getAflPlayerTeamMapFromFiles(),
    getAflPlayerTeamMapFromFantasy(seasonForTeam),
    loadDvpMapsFromFiles(DVP_MATCHUP_SEASON),
    getAflPlayerPositionMap(seasonForPos),
    getAflPlayerPositionMap(seasonForPos - 1),
  ]);
  return {
    playerTeamMap,
    fantasyTeamMap,
    positionMap: positionMapCurrent.size > 0 ? positionMapCurrent : positionMapPrev,
    dvpMaps,
  };
}

async function getAflEnrichContext(): Promise<AflEnrichContext> {
  const now = Date.now();
  if (aflEnrichContextCache && aflEnrichContextCache.expiresAt > now) {
    return aflEnrichContextCache.value;
  }
  if (!aflEnrichContextInFlight) {
    aflEnrichContextInFlight = loadAflEnrichContext()
      .then((value) => {
        aflEnrichContextCache = { value, expiresAt: Date.now() + AFL_ENRICH_CONTEXT_TTL_MS };
        return value;
      })
      .finally(() => {
        aflEnrichContextInFlight = null;
      });
  }
  return aflEnrichContextInFlight;
}

async function getFantasyPositionsFromApi(
  baseUrl: string,
  season: number,
  cronSecret?: string
): Promise<{ byName: Map<string, string>; byInitialSurnameTeam: Map<string, string> }> {
  const now = Date.now();
  if (fantasyPositionsApiCache && fantasyPositionsApiCache.expiresAt > now) {
    return {
      byName: fantasyPositionsApiCache.byName,
      byInitialSurnameTeam: fantasyPositionsApiCache.byInitialSurnameTeam,
    };
  }
  if (!fantasyPositionsApiInFlight) {
    fantasyPositionsApiInFlight = (async () => {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (cronSecret) {
        headers.Authorization = `Bearer ${cronSecret}`;
        headers['X-Cron-Secret'] = cronSecret;
      }
      const res = await fetch(`${baseUrl}/api/afl/fantasy-positions?season=${season}`, {
        headers,
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`fantasy-positions HTTP ${res.status}`);
      const json = (await res.json().catch(() => null)) as
        | { players?: Array<{ name?: string; team?: string; position?: string }> }
        | null;
      const players = Array.isArray(json?.players) ? json.players : [];
      const byName = new Map<string, string>();
      const byInitialSurnameTeam = new Map<string, string>();
      for (const p of players) {
        const nameKey = normalizeAflPlayerNameForMatch(String(p?.name ?? ''));
        const pos = String(p?.position ?? '').trim().toUpperCase();
        const teamNorm = normalizeTeamKeyForPosition(String(p?.team ?? ''));
        if (!nameKey || !pos) continue;
        if (!byName.has(nameKey)) byName.set(nameKey, pos);
        const parts = nameKey.split(' ').filter(Boolean);
        if (parts.length >= 2 && teamNorm) {
          const idx = `${parts[0].charAt(0)}|${parts[parts.length - 1]}|${teamNorm}`;
          if (!byInitialSurnameTeam.has(idx)) byInitialSurnameTeam.set(idx, pos);
        }
      }
      fantasyPositionsApiCache = {
        expiresAt: Date.now() + FANTASY_POSITIONS_API_CACHE_TTL_MS,
        byName,
        byInitialSurnameTeam,
      };
      return { byName, byInitialSurnameTeam };
    })().finally(() => {
      fantasyPositionsApiInFlight = null;
    });
  }
  return fantasyPositionsApiInFlight;
}

async function pickBestEnrichedPayload(
  primary: Record<string, unknown> | null | undefined
): Promise<Record<string, unknown> | null> {
  if (primary && !aflEnrichedPayloadIsDegraded(primary)) return primary;
  const stale = await getAflStaleEnrichedPayload();
  if (stale && aflEnrichedPayloadHasUsableStats(stale)) {
    return markAflEnrichedPayloadStale(
      stale,
      primary ? 'live_stats_degraded' : 'enriched_cache_miss'
    );
  }
  return primary ?? null;
}

/** User fast-path cache must include stats, not just odds rows with live kickoffs. */
function enrichedPayloadReadyForUsers(
  payload: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): boolean {
  return (
    aflEnrichedPayloadHasEligibleLiveRows(payload, nowMs) &&
    aflEnrichedPayloadHasUsableStats(payload)
  );
}

function enrichedPayloadRowCount(payload: Record<string, unknown> | null | undefined): number {
  return Array.isArray(payload?.data) ? payload.data.length : 0;
}

/** Apply live kickoff cutoff without blanking a good cached snapshot during cron rebuilds. */
function buildUserEnrichedListPayload(
  payload: Record<string, unknown>,
  applyLiveCutoff = true,
  nowMs = Date.now()
): Record<string, unknown> {
  const originalRows = enrichedPayloadRowCount(payload);
  const taggedPayload = Array.isArray(payload.data)
    ? {
        ...payload,
        data: payload.data
          .filter((row) => {
            const tag = row && typeof row === 'object' ? (row as { sportSource?: string }).sportSource : undefined;
            return !tag || tag === 'afl';
          })
          .map((row) =>
            row && typeof row === 'object'
              ? { ...(row as Record<string, unknown>), sportSource: 'afl' }
              : row
          ),
      }
    : payload;
  payload = taggedPayload;
  if (!applyLiveCutoff || originalRows === 0) return payload;

  const filtered = filterAflEnrichedListPayload(payload, nowMs);
  if (!filtered) return payload;

  const filteredRows = enrichedPayloadRowCount(filtered);
  if (filteredRows === 0 && originalRows > 0 && aflEnrichedPayloadHasUsableStats(payload)) {
    const preserved = markAflEnrichedPayloadStale(payload, 'live_cutoff_preserved');
    return {
      ...preserved,
      noAflOdds: undefined,
      message: undefined,
    };
  }
  return filtered;
}

function jsonEnrichedPayload(
  payload: Record<string, unknown>,
  memoryTtlSeconds = AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS,
  applyLiveCutoff = true
) {
  const outgoing = buildUserEnrichedListPayload(payload, applyLiveCutoff);
  aflEnrichedPayloadMemoryCache = {
    payload,
    expiresAt: Date.now() + memoryTtlSeconds * 1000,
  };
  return NextResponse.json(outgoing, {
    headers: {
      'Cache-Control': AFL_LIST_CACHE_CONTROL,
    },
  });
}

async function shouldPersistEnrichedCache(payload: Record<string, unknown>): Promise<boolean> {
  if (!aflEnrichedPayloadHasUsableStats(payload) || aflEnrichedPayloadIsDegraded(payload)) {
    return false;
  }
  const newCount = enrichedPayloadRowCount(payload);
  if (newCount === 0) return false;

  const existing = await sharedCache.getJSON<Record<string, unknown>>(AFL_LIST_ENRICHED_RESPONSE_CACHE_KEY);
  if (enrichedPayloadSlateChanged(existing, payload)) {
    return true;
  }
  const existingCount = enrichedPayloadRowCount(existing);
  if (existingCount > 0 && newCount < Math.max(5, Math.floor(existingCount * 0.4))) {
    return false;
  }
  return true;
}

async function enrichedListCacheIsCurrent(
  payload: Record<string, unknown> | null | undefined,
  nowMs = Date.now()
): Promise<boolean> {
  if (!payload || typeof payload !== 'object') return false;
  const odds = await getAflOddsCache();
  return enrichedPayloadMatchesCurrentOddsSlate(payload, odds?.games ?? [], nowMs);
}

async function tryServeCachedEnrichedForUsers(nowMs = Date.now()): Promise<NextResponse | null> {
  const odds = await getAflOddsCache();
  const oddsGames = odds?.games ?? [];

  const serve = async (raw: Record<string, unknown> | null | undefined): Promise<NextResponse | null> => {
    if (!raw || !(await enrichedListCacheIsCurrent(raw, nowMs))) return null;
    const best = await pickBestEnrichedPayload(raw);
    if (!best || !aflEnrichedPayloadHasUsableStats(best) || enrichedPayloadRowCount(best) === 0) return null;
    if (!(await enrichedListCacheIsCurrent(best, nowMs))) return null;
    if (enrichedPayloadReadyForUsers(best, nowMs)) {
      return jsonEnrichedPayload(best);
    }
    const staleMarked = markAflEnrichedPayloadStale(best, 'serving_cached_until_refresh');
    const applyLiveCutoff = aflEnrichedPayloadHasEligibleLiveRows(staleMarked, nowMs);
    return jsonEnrichedPayload(staleMarked, AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS, applyLiveCutoff);
  };

  if (aflEnrichedPayloadMemoryCache && aflEnrichedPayloadMemoryCache.expiresAt > nowMs) {
    const hit = await serve(aflEnrichedPayloadMemoryCache.payload);
    if (hit) return hit;
  }

  const cachedPayload = await sharedCache.getJSON<Record<string, unknown>>(AFL_LIST_ENRICHED_RESPONSE_CACHE_KEY);
  const redisHit = await serve(cachedPayload && typeof cachedPayload === 'object' ? cachedPayload : null);
  if (redisHit) return redisHit;

  const stale = await getAflStaleEnrichedPayload();
  if (
    stale &&
    aflEnrichedPayloadHasUsableStats(stale) &&
    enrichedPayloadRowCount(stale) > 0 &&
    enrichedPayloadMatchesCurrentOddsSlate(stale, oddsGames, nowMs)
  ) {
    const staleMarked = markAflEnrichedPayloadStale(stale, 'stale_backup');
    const applyLiveCutoff = aflEnrichedPayloadHasEligibleLiveRows(staleMarked, nowMs);
    return jsonEnrichedPayload(staleMarked, AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS, applyLiveCutoff);
  }

  return null;
}

/**
 * GET /api/afl/player-props/list
 * Reads from AFL props cache and attaches stats from stats cache. On cache miss, computes stats
 * so we never show 0 stats (L5/L10/Season/DvP etc). Stats cache is filled by the single AFL cron
 * (odds/refresh then props-stats warm). ?enrich=false returns raw rows without stats (for warm to use).
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const enrich = searchParams.get('enrich') !== 'false';
    const debugStats = searchParams.get('debugStats') === '1';
    const forceRefresh = searchParams.get('refresh') === '1' || searchParams.get('refresh') === 'true';

    // When list is called with valid cron auth, we compute on cache miss (and pass secret to player-game-logs) so N/A report can populate stats.
    const normalizeSecret = (s: string) => (s ?? '').replace(/\r\n|\r|\n/g, '').trim();
    const envSecret = normalizeSecret(process.env.CRON_SECRET ?? '');
    const authHeader = request.headers.get('authorization');
    const bearerSecret = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : authHeader ?? '';
    const xCron = request.headers.get('x-cron-secret') ?? '';
    const providedSecret = normalizeSecret(bearerSecret || xCron);
    const hasCronAuth = !!envSecret && envSecret === providedSecret;
    const listCronSecret = hasCronAuth ? envSecret : undefined;
    const cacheOnly = !hasCronAuth;

    if (!hasCronAuth && enrich && !debugStats && !forceRefresh) {
      const cachedResponse = await tryServeCachedEnrichedForUsers();
      if (cachedResponse) return cachedResponse;
    }

    // User requests: attach cached L5/L10/H2H/Season/DvP without FootyInfo compute or dvp/batch HTTP.
    // Odds-only short-circuit used to paint every column as N/A whenever the enriched snapshot was cold.
    const fastUserEnrich = cacheOnly && enrich && !debugStats;

    // Single source of truth for cron/debug: get games from the Odds API.
    // Normal user requests are fast cache reads only.
    let result: { props: AflListPropRow[]; games: AflGameOdds[] } | null = null;
    let canonicalError: string | undefined;
    let usedCanonicalGames = false;
    if (!hasCronAuth) {
      usedCanonicalGames = false;
      result = await listAflPlayerPropsFromCache();
      if (result?.games?.length) {
        const eligibleGames = filterAflPropsEligibleGames(result.games);
        result = await listAflPlayerPropsFromCacheWithGames(eligibleGames);
      }
      // User path is strictly cache-read only to protect latency.
      // Odds/props refresh is handled by cron and authenticated warm paths.
    } else {
      const canonical = await refreshAflOddsData({ skipWrite: true });
      if (canonical.success) {
        usedCanonicalGames = true;
        canonicalError = undefined;
        const apiGames = canonical.games ?? [];
        if (!apiGames.length) {
          const fromCache = await listAflPlayerPropsFromCache();
          result = fromCache?.games?.length
            ? await listAflPlayerPropsFromCacheWithGames(filterAflPropsEligibleGames(fromCache.games))
            : { props: [], games: [] };
        } else {
          const eligibleGames = filterAflPropsEligibleGames(apiGames);
          result = await listAflPlayerPropsFromCacheWithGames(eligibleGames);
          if (result.props.length === 0 && result.games.length > 0) {
            void (async () => {
              try {
                const pp = await refreshAflPlayerPropsCache(eligibleGames);
                if (pp.eventsRefreshed > 0 && canonical.cachePayload) await setAflOddsCache(canonical.cachePayload);
              } catch (e) {
                console.warn('[AFL list] background props refresh failed:', e instanceof Error ? e.message : e);
              }
            })();
          }
        }
      } else {
        usedCanonicalGames = false;
        canonicalError = canonical.error ?? 'Odds API request failed';
        result = await listAflPlayerPropsFromCache();
        if (result?.games?.length) {
          const eligibleGames = filterAflPropsEligibleGames(result.games);
          result = await listAflPlayerPropsFromCacheWithGames(eligibleGames);
        }
      }
    }

    if (!result || !result.games.length) {
      if (hasCronAuth) {
        void (async () => {
          try {
            const r = await refreshAflOddsData({ skipWrite: true });
            if (!r.success || !r.games?.length) return;
            const eligibleGames = filterAflPropsEligibleGames(r.games);
            const pp = await refreshAflPlayerPropsCache(eligibleGames);
            if (pp.eventsRefreshed > 0 && r.cachePayload) await setAflOddsCache(r.cachePayload);
          } catch (e) {
            console.warn('[AFL list] background refresh failed:', e instanceof Error ? e.message : e);
          }
        })();
      }
      if (!hasCronAuth && enrich && !debugStats) {
        const stalePayload = await getAflStaleEnrichedPayload();
        if (stalePayload) {
          const staleMarked = markAflEnrichedPayloadStale(stalePayload, 'no_live_games_or_props');
          return jsonEnrichedPayload(
            staleMarked,
            AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS,
            aflEnrichedPayloadHasEligibleLiveRows(staleMarked)
          );
        }
      }
      const emptyCache = await getAflOddsCache();
      const noAflOdds = usedCanonicalGames === true;
      const noOddsCopy = AFL_USER_NO_ODDS;
      const staleOrErrorCopy =
        'No AFL games from Odds API right now. If odds should be live, wait for the next cron refresh or run /api/afl/odds/refresh.';
      const lastUpdated = emptyCache?.lastUpdated;
      const nextUpdate = emptyCache?.nextUpdate;
      return NextResponse.json({
        success: true,
        data: [],
        games: [],
        lastUpdated,
        nextUpdate,
        gamesCount: 0,
        propsCount: 0,
        season: new Date().getFullYear(),
        ingestMessage: noAflOdds ? noOddsCopy : undefined,
        message: noAflOdds ? noOddsCopy : staleOrErrorCopy,
        noAflOdds,
        _meta: { canonicalError },
      }, {
        headers: {
          'Cache-Control': AFL_LIST_CACHE_CONTROL,
        },
      });
    }

    const rows = result.props.filter(aflListRowHasTwoWayOdds);
    const gamesPayload = result.games.map((g) => ({
      gameId: g.gameId,
      homeTeam: g.homeTeam,
      awayTeam: g.awayTeam,
      commenceTime: g.commenceTime,
    }));
    const rowsWithCanonical = rows;

    if (!enrich) {
      const oddsCacheEnrich = await getAflOddsCache();
      const seasonEnrich = new Date().getFullYear();
      const gamesCountEnrich = gamesPayload.length;
      const propsCountEnrich = rowsWithCanonical.length;
      return NextResponse.json({
        success: true,
        data: rowsWithCanonical,
        games: gamesPayload,
        lastUpdated: oddsCacheEnrich?.lastUpdated ?? undefined,
        nextUpdate: oddsCacheEnrich?.nextUpdate ?? undefined,
        gamesCount: gamesCountEnrich,
        propsCount: propsCountEnrich,
        season: seasonEnrich,
        ingestMessage:
          propsCountEnrich === 0
            ? AFL_USER_NO_ODDS
            : `Fetched ${propsCountEnrich} stats for ${seasonEnrich} season, ${gamesCountEnrich} games`,
        ...(propsCountEnrich === 0 ? { noAflOdds: true, message: AFL_USER_NO_ODDS } : {}),
        _meta: {
          rowsFromList: rowsWithCanonical.length,
          enrich: false,
          canonicalUsed: usedCanonicalGames,
          canonicalError: canonicalError ?? undefined,
        },
      }, {
        headers: {
          'Cache-Control': AFL_LIST_CACHE_CONTROL,
        },
      });
    }

    const baseUrl =
      typeof request.url === 'string'
        ? new URL(request.url).origin
        : process.env.VERCEL_URL
          ? `https://${process.env.VERCEL_URL}`
          : 'http://localhost:3000';
    const enrichContext = await getAflEnrichContext();
    const playerTeamMap = enrichContext.playerTeamMap;
    const fantasyTeamMap = enrichContext.fantasyTeamMap;
    const seasonForPositions = new Date().getFullYear();
    let fantasyPositionApiByName = new Map<string, string>();
    let fantasyPositionApiByInitialSurnameTeam = new Map<string, string>();
    if (!fastUserEnrich) {
      try {
        const fromApi = await getFantasyPositionsFromApi(baseUrl, seasonForPositions, listCronSecret);
        fantasyPositionApiByName = fromApi.byName;
        fantasyPositionApiByInitialSurnameTeam = fromApi.byInitialSurnameTeam;
      } catch {
        // Ignore API fallback failure; we'll use local enrich context map below.
      }
    }
    const normalizeForCompare = (v: string | null | undefined) =>
      String(v ?? '').toLowerCase().trim().replace(/\s+/g, ' ');
    const normalizeNameLoose = (v: string) =>
      normalizeAflPlayerNameForMatch(v).replace(/[^a-z0-9]/g, '');
    const normalizeTeamForCompare = (team: string | null | undefined) =>
      (team ? toOfficialAflTeamDisplayName(team).trim().toLowerCase() : '');
    const teamByLooseName = new Map<string, string>();
    const teamCandidatesByInitialSurname = new Map<string, string[]>();
    const addTeamCandidate = (nameKey: string, team: string | null | undefined) => {
      const t = String(team ?? '').trim();
      if (!nameKey || !t) return;
      const loose = nameKey.replace(/[^a-z0-9]/g, '');
      if (loose && !teamByLooseName.has(loose)) teamByLooseName.set(loose, t);
      const parts = nameKey.split(' ').filter(Boolean);
      if (parts.length < 2) return;
      const idx = `${parts[0].charAt(0)}|${parts[parts.length - 1]}`;
      const arr = teamCandidatesByInitialSurname.get(idx) ?? [];
      if (!arr.includes(t)) arr.push(t);
      teamCandidatesByInitialSurname.set(idx, arr);
    };
    for (const [nameKey, t] of playerTeamMap.entries()) addTeamCandidate(nameKey, t);
    for (const [nameKey, t] of fantasyTeamMap.entries()) addTeamCandidate(nameKey, t);
    const resolvePlayerTeam = (name: string, homeTeam?: string, awayTeam?: string) => {
      const fromMaps = lookupAflPlayerTeamFromMaps(name, playerTeamMap, fantasyTeamMap);
      if (fromMaps) return fromMaps;
      const normalized = normalizeAflPlayerNameForMatch(name);
      const loose = normalizeNameLoose(name);
      const fromLoose = teamByLooseName.get(loose);
      if (fromLoose) return fromLoose;
      const parts = normalized.split(' ').filter(Boolean);
      if (parts.length >= 2) {
        const idx = `${parts[0].charAt(0)}|${parts[parts.length - 1]}`;
        const candidates = teamCandidatesByInitialSurname.get(idx) ?? [];
        if (candidates.length === 1) return candidates[0];
        if (candidates.length > 1 && homeTeam && awayTeam) {
          const homeNorm = normalizeTeamForCompare(homeTeam);
          const awayNorm = normalizeTeamForCompare(awayTeam);
          const matched = candidates.find((c) => {
            const n = normalizeTeamForCompare(c);
            return n === homeNorm || n === awayNorm;
          });
          if (matched) return matched;
        }
      }
      return null;
    };
    const teamMatchesOverride = (a: string, b: string) => {
      const officialA = (a ?? '').trim() ? toOfficialAflTeamDisplayName((a ?? '').trim()) : '';
      const officialB = (b ?? '').trim() ? toOfficialAflTeamDisplayName((b ?? '').trim()) : '';
      return (officialA && officialB) && officialA === officialB;
    };
    const resolveMatchupForProp = (playerName: string, homeTeam: string, awayTeam: string) => {
      const playerTeam = resolvePlayerTeam(playerName, homeTeam, awayTeam);
      const opponent =
        playerTeam && teamMatchesOverride(playerTeam, homeTeam)
          ? awayTeam
          : playerTeam && teamMatchesOverride(playerTeam, awayTeam)
            ? homeTeam
            : awayTeam;
      return { playerTeam, opponent };
    };
    const positionMapForOverride = enrichContext.positionMap;
    const positionCandidatesByInitialSurname = new Map<string, Array<{ nameKey: string; position: string }>>();
    for (const [nameKey, pos] of positionMapForOverride.entries()) {
      if (!nameKey || !pos) continue;
      const parts = nameKey.split(' ').filter(Boolean);
      if (parts.length < 2) continue;
      const first = parts[0];
      const last = parts[parts.length - 1];
      if (!first || !last) continue;
      const idxKey = `${first.charAt(0)}|${last}`;
      const arr = positionCandidatesByInitialSurname.get(idxKey) ?? [];
      arr.push({ nameKey, position: pos });
      positionCandidatesByInitialSurname.set(idxKey, arr);
    }
    const resolvePositionForPlayer = (rawName: string, resolvedTeam: string | null | undefined): string | undefined => {
      const normalized = normalizeAflPlayerNameForMatch(rawName);
      const teamNorm = normalizeForCompare(String(resolvedTeam ?? ''));
      const exact = fantasyPositionApiByName.get(normalized) ?? positionMapForOverride.get(normalized);
      if (exact) return exact;
      const parts = normalized.split(' ').filter(Boolean);
      if (parts.length < 2) return undefined;
      const first = parts[0];
      const last = parts[parts.length - 1];
      if (!first || !last) return undefined;
      if (teamNorm) {
        const idxWithTeam = `${first.charAt(0)}|${last}|${teamNorm}`;
        const apiTeamPos = fantasyPositionApiByInitialSurnameTeam.get(idxWithTeam);
        if (apiTeamPos) return apiTeamPos;
      }
      const idxKey = `${first.charAt(0)}|${last}`;
      const candidates = positionCandidatesByInitialSurname.get(idxKey) ?? [];
      if (candidates.length === 0) return undefined;
      if (candidates.length === 1) return candidates[0].position;
      const wantedTeam = normalizeTeamForCompare(resolvedTeam);
      if (wantedTeam) {
        for (const candidate of candidates) {
          const teamFromFiles = playerTeamMap.get(candidate.nameKey);
          const teamFromFantasy = fantasyTeamMap.get(candidate.nameKey);
          const candidateTeam = normalizeTeamForCompare(teamFromFiles || teamFromFantasy || '');
          if (candidateTeam && candidateTeam === wantedTeam) return candidate.position;
        }
      }
      return candidates[0].position;
    };
    const uniqueCacheKeys = new Set<string>();
    const paramsByCacheKey = new Map<string, { playerName: string; homeTeam: string; awayTeam: string; statType: string; line: number }>();
    for (const r of rows) {
      const ck = getAflPropStatsCacheKey(r.playerName, r.homeTeam, r.awayTeam, r.statType, r.line);
      uniqueCacheKeys.add(ck);
      if (!paramsByCacheKey.has(ck)) {
        paramsByCacheKey.set(ck, { playerName: r.playerName, homeTeam: r.homeTeam, awayTeam: r.awayTeam, statType: r.statType, line: r.line });
      }
    }
    const statsByKey = new Map<string, Awaited<ReturnType<typeof getAflPropStats>>>();
    const debugByKey = debugStats ? new Map<string, AflPropStatsDebug>() : null;
    // 1) Try cache (and compute on miss when request has cron auth so player-game-logs can hit FootyWire)
    await Promise.all(
      Array.from(uniqueCacheKeys).map(async (cacheKey) => {
        const p = paramsByCacheKey.get(cacheKey);
        if (!p) return;
        const debug = debugByKey ? ({ fromCache: false, gamesCount: 0 } as AflPropStatsDebug) : undefined;
        if (debugByKey) debugByKey.set(cacheKey, debug!);
        const { playerTeam: resolvedTeam, opponent: matchupOpponent } = resolveMatchupForProp(
          p.playerName,
          p.homeTeam,
          p.awayTeam
        );
        let stats = await getAflPropStats(
          p.playerName,
          resolvedTeam ?? p.homeTeam,
          matchupOpponent,
          p.statType,
          p.line,
          baseUrl,
          null,
          cacheOnly,
          listCronSecret,
          resolvedTeam ?? undefined,
          debug
        );
        if (!stats) {
          stats = await getAflPropStats(
            p.playerName,
            matchupOpponent,
            resolvedTeam ?? p.homeTeam,
            p.statType,
            p.line,
            baseUrl,
            null,
            cacheOnly,
            listCronSecret,
            resolvedTeam ?? undefined,
            debug
          );
        }
        if (stats) {
          statsByKey.set(cacheKey, stats);
          const keyReverse = getAflPropStatsCacheKey(p.playerName, p.awayTeam, p.homeTeam, p.statType, p.line);
          if (keyReverse !== cacheKey) statsByKey.set(keyReverse, stats);
        }
      })
    );
    // Self-heal path: if non-cron request has cache misses (e.g. line moved since last warm),
    // compute only a tiny synchronous subset to protect latency, then continue in background.
    let missComputedSync = 0;
    let missComputeAttempted = 0;
    let missComputeBgScheduled = 0;
    if (!hasCronAuth && (MISS_COMPUTE_SYNC_LIMIT_NO_CRON > 0 || MISS_COMPUTE_BG_LIMIT_NO_CRON > 0)) {
      const missingParams = Array.from(uniqueCacheKeys)
        .filter((k) => !statsByKey.has(k))
        .map((k) => paramsByCacheKey.get(k))
        .filter(
          (v): v is { playerName: string; homeTeam: string; awayTeam: string; statType: string; line: number } =>
            Boolean(v)
        );
      missComputeAttempted = missingParams.length;
      const syncParams = missingParams.slice(0, MISS_COMPUTE_SYNC_LIMIT_NO_CRON);
      const bgParams = missingParams
        .slice(MISS_COMPUTE_SYNC_LIMIT_NO_CRON, MISS_COMPUTE_SYNC_LIMIT_NO_CRON + MISS_COMPUTE_BG_LIMIT_NO_CRON);
      missComputeBgScheduled = bgParams.length;
      const computeOne = async (p: {
        playerName: string;
        homeTeam: string;
        awayTeam: string;
        statType: string;
        line: number;
      }) => {
        const { playerTeam: resolvedTeam, opponent: matchupOpponent } = resolveMatchupForProp(
          p.playerName,
          p.homeTeam,
          p.awayTeam
        );
        let stats = await getAflPropStats(
          p.playerName,
          resolvedTeam ?? p.homeTeam,
          matchupOpponent,
          p.statType,
          p.line,
          baseUrl,
          null,
          false,
          undefined,
          resolvedTeam ?? undefined
        );
        if (!stats) {
          stats = await getAflPropStats(
            p.playerName,
            matchupOpponent,
            resolvedTeam ?? p.homeTeam,
            p.statType,
            p.line,
            baseUrl,
            null,
            false,
            undefined,
            resolvedTeam ?? undefined
          );
        }
        return stats;
      };

      for (let i = 0; i < syncParams.length; i += MISS_COMPUTE_CONCURRENCY) {
        const batch = syncParams.slice(i, i + MISS_COMPUTE_CONCURRENCY);
        await Promise.all(
          batch.map(async (p) => {
            const stats = await computeOne(p);
            if (!stats) return;
            missComputedSync++;
            const key = getAflPropStatsCacheKey(p.playerName, p.homeTeam, p.awayTeam, p.statType, p.line);
            const keyReverse = getAflPropStatsCacheKey(p.playerName, p.awayTeam, p.homeTeam, p.statType, p.line);
            statsByKey.set(key, stats);
            if (keyReverse !== key) statsByKey.set(keyReverse, stats);
          })
        );
      }

      if (bgParams.length > 0) {
        void (async () => {
          for (let i = 0; i < bgParams.length; i += MISS_COMPUTE_CONCURRENCY) {
            const batch = bgParams.slice(i, i + MISS_COMPUTE_CONCURRENCY);
            await Promise.all(batch.map(async (p) => computeOne(p)));
          }
        })();
      }

      if (missComputeAttempted > 0) {
        console.log('[AFL list] miss-compute fallback', {
          attempted: missComputeAttempted,
          computedSync: missComputedSync,
          bgScheduled: missComputeBgScheduled,
        });
      }
    }
    // Without cron auth, list is cache-only; rows without cached stats show N/A. With cron auth we compute on miss (e.g. workflow N/A report).
    // Always override DvP from position-aware lookup so matchup rank matches dashboard.
    const dvpMapsForOverride = enrichContext.dvpMaps;
    const depthDvpMaps = await loadDepthDvpTeamTotalsFromFiles(DVP_MATCHUP_SEASON);
    type DvpBatchPayload = {
      metrics?: Record<
        string,
        {
          teamTotalRanks?: Record<string, number>;
          teamTotalValues?: Record<string, number>;
        }
      >;
    };
    const dvpBatchByDepthRole = new Map<string, DvpBatchPayload>();
    const loadDvpBatchForDepthRole = async (depthRole: AflDepthRole): Promise<DvpBatchPayload | null> => {
      if (dvpBatchByDepthRole.has(depthRole)) return dvpBatchByDepthRole.get(depthRole) ?? null;
      const apiPos = depthRoleApiPosition(depthRole);
      try {
        const res = await fetch(
          `${baseUrl}/api/afl/dvp/batch?season=${DVP_MATCHUP_SEASON}&mode=depth&position=${encodeURIComponent(apiPos)}&depthRole=${encodeURIComponent(depthRole)}&stats=disposals,goals`,
          { cache: 'no-store' }
        );
        if (!res.ok) return null;
        const json = (await res.json().catch(() => null)) as DvpBatchPayload | null;
        if (!json || typeof json !== 'object') return null;
        dvpBatchByDepthRole.set(depthRole, json);
        return json;
      } catch {
        return null;
      }
    };
    const getDvpOverride = (opponent: string, statType: string, position?: string | null) => {
      // Basic-file fallback only (used when depth batch miss). Prefer depth batch ranks.
      return getDvpLookupTeamTotal(opponent, statType, dvpMapsForOverride, position);
    };
    const findTeamValue = (
      values: Record<string, number> | undefined,
      opponent: string
    ): number | null => {
      if (!values) return null;
      const normalize = (v: string) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
      const candidates = Array.from(
        new Set(
          [
            opponent,
            toOfficialAflTeamDisplayName(opponent),
            opponentToFootywireTeam(opponent),
          ]
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .flatMap((v) => [v, normalize(v)])
        )
      );
      for (const c of candidates) {
        const raw = values[c];
        if (raw != null && Number.isFinite(Number(raw))) return Number(raw);
      }
      const wantedOfficial = normalize(toOfficialAflTeamDisplayName(opponent));
      for (const [k, v] of Object.entries(values)) {
        if (!Number.isFinite(Number(v))) continue;
        if (normalize(toOfficialAflTeamDisplayName(k)) === wantedOfficial) return Number(v);
      }
      return null;
    };
    const dfsPlayers = await loadDfsRolePlayers();
    const rowContexts = rows.map((r) => {
      const { playerTeam, opponent } = resolveMatchupForProp(r.playerName, r.homeTeam, r.awayTeam);
      const filePos = normalizeFantasyPositionToDvp(
        resolvePositionForPlayer(r.playerName, playerTeam) ?? 'MID'
      );
      const dfsP = findDfsRolePlayer(dfsPlayers, r.playerName);
      const position = dfsP?.roleBucket != null ? dfsP.roleBucket : filePos;
      const fantasyDepthRole = depthRoleFromFantasyPosition(filePos);
      const preferredDepthRole = preferredDepthRoleForPlayer(
        dfsP?.roleGroup,
        dfsP?.roleBucket ?? null,
        filePos
      );
      return {
        r,
        playerTeam,
        opponent,
        position,
        fantasyPosition: filePos,
        dfsResolved: Boolean(dfsP?.roleGroup || dfsP?.roleBucket),
        depthRole: preferredDepthRole,
        fantasyDepthRole,
      };
    });
    const dfsShortByNormalizedName = new Map<string, string | null>();
    const fantasyDvpByPlayerKey = new Map<string, 'DEF' | 'MID' | 'FWD' | 'RUC'>();
    for (const ctx of rowContexts) {
      const nk = normalizeAflPlayerNameForMatch(ctx.r.playerName);
      if (!fantasyDvpByPlayerKey.has(nk)) {
        fantasyDvpByPlayerKey.set(nk, ctx.position);
      }
    }
    for (const [nk, fantasyDvp] of fantasyDvpByPlayerKey) {
      const sampleName =
        rowContexts.find((c) => normalizeAflPlayerNameForMatch(c.r.playerName) === nk)?.r.playerName ?? '';
      const group = sampleName ? findDfsRoleGroup(dfsPlayers, sampleName) : null;
      dfsShortByNormalizedName.set(nk, resolveDfsRoleDisplayLabel(group, fantasyDvp));
    }
    const neededDepthRoles = Array.from(
      new Set(rowContexts.flatMap((ctx) => [ctx.depthRole, ctx.fantasyDepthRole]).filter(Boolean))
    ) as AflDepthRole[];
    if (!fastUserEnrich) {
      await Promise.all(neededDepthRoles.map((role) => loadDvpBatchForDepthRole(role)));
    }

    const resolveDvpLookup = (
      opponent: string,
      statType: string,
      preferredDepthRole: AflDepthRole,
      fantasyDepthRole: AflDepthRole,
      fantasyPosition: string,
      dfsResolved: boolean
    ): { rank: number; value: number; usedDepthRole: AflDepthRole | null; usedPosition: string } | null => {
      const metric = statType === 'goals_over' ? 'goals' : 'disposals';
      const tryDepthRole = (
        role: AflDepthRole
      ): { rank: number; value: number; usedDepthRole: AflDepthRole; usedPosition: string } | null => {
        const batch = dvpBatchByDepthRole.get(role);
        const rankFromBatch = findTeamValue(batch?.metrics?.[metric]?.teamTotalRanks, opponent);
        const valueFromBatch = findTeamValue(batch?.metrics?.[metric]?.teamTotalValues, opponent);
        if (rankFromBatch != null && valueFromBatch != null) {
          return {
            rank: rankFromBatch,
            value: valueFromBatch,
            usedDepthRole: role,
            usedPosition: depthRoleApiPosition(role),
          };
        }
        const fromFile = getDepthDvpTeamTotal(depthDvpMaps, opponent, role, statType);
        if (fromFile) {
          return {
            ...fromFile,
            usedDepthRole: role,
            usedPosition: depthRoleApiPosition(role),
          };
        }
        return null;
      };

      const preferred = tryDepthRole(preferredDepthRole);
      if (preferred) return preferred;
      // Dual-role players: if preferred depth role is missing for this opponent, fall back to
      // fantasy depth role only when DFS did not already pin the role (never MID ranks for a ruck).
      if (!dfsResolved && fantasyDepthRole && fantasyDepthRole !== preferredDepthRole) {
        const fantasyHit = tryDepthRole(fantasyDepthRole);
        if (fantasyHit) return fantasyHit;
      }
      // Last resort: basic file map for the DFS/depth bucket, not the fantasy first-slot.
      const filePosition = depthRoleApiPosition(preferredDepthRole) || fantasyPosition;
      const fileHit = getDvpOverride(opponent, statType, filePosition);
      if (fileHit) {
        return {
          ...fileHit,
          usedDepthRole: null,
          usedPosition: filePosition,
        };
      }
      return null;
    };

    const enrichedRows: (AflListPropRow & Record<string, unknown>)[] = rowContexts.map(
      ({ r, playerTeam, opponent, position, fantasyPosition, dfsResolved, depthRole, fantasyDepthRole }) => {
      const fantasyDvp = position;
      const dfsShort =
        dfsShortByNormalizedName.get(normalizeAflPlayerNameForMatch(r.playerName)) ?? null;
      const key = getAflPropStatsCacheKey(r.playerName, r.homeTeam, r.awayTeam, r.statType, r.line);
      const keyAlt = getAflPropStatsCacheKey(r.playerName, r.awayTeam, r.homeTeam, r.statType, r.line);
      const stats = statsByKey.get(key) ?? statsByKey.get(keyAlt);
      // Always use the live depth-role team-total DvP lookup (dashboard depth source of truth).
      // Never fall back to cached prop-level DvP values, which can be stale after mapping changes.
      const dvpLookupResult = resolveDvpLookup(
        opponent,
        r.statType,
        depthRole,
        fantasyDepthRole,
        fantasyPosition,
        dfsResolved
      );
      const dvpRating = dvpLookupResult?.rank ?? null;
      const dvpStatValue = dvpLookupResult?.value ?? null;
      const disposalsModel =
        r.statType === 'disposals' && typeof r.line === 'number'
          ? getAflDisposalsProjection({
              playerName: r.playerName,
              homeTeam: r.homeTeam,
              awayTeam: r.awayTeam,
              line: r.line,
            })
          : null;
      const baseRow = {
        ...r,
        playerTeam: playerTeam ?? undefined,
        last5Avg: stats?.last5Avg,
        last10Avg: stats?.last10Avg,
        h2hAvg: stats?.h2hAvg,
        seasonAvg: stats?.seasonAvg,
        streak: stats?.streak,
        last5HitRate: stats?.last5HitRate,
        last10HitRate: stats?.last10HitRate,
        h2hHitRate: stats?.h2hHitRate,
        seasonHitRate: stats?.seasonHitRate,
        dvpRating,
        dvpStatValue,
        expectedDisposals: disposalsModel?.expectedDisposals ?? null,
        modelSigma: disposalsModel?.sigma ?? null,
        modelPOver: disposalsModel?.pOver ?? null,
        modelPUnder: disposalsModel?.pUnder ?? null,
        modelMarketPOver: disposalsModel?.marketPOver ?? null,
        modelEdgeVsMarket: disposalsModel?.edgeVsMarket ?? null,
        modelLine: disposalsModel?.modelLine ?? null,
        modelVersion: disposalsModel?.modelVersion ?? null,
        modelScoredAt: disposalsModel?.scoredAt ?? null,
        aflFantasyPosition: fantasyDvp,
        aflDfsRole: dfsShort,
        ...(debugStats
          ? {
              _dvpPosition: position,
              _dvpFantasyPosition: fantasyPosition,
              _dvpDepthRole: depthRole,
              _dvpFantasyDepthRole: fantasyDepthRole,
              _dvpUsedDepthRole: dvpLookupResult?.usedDepthRole ?? null,
              _dvpUsedPosition: dvpLookupResult?.usedPosition ?? null,
              _dvpOpponent: opponent,
            }
          : {}),
      };
      return baseRow;
    });
    const rowsWithStats = enrichedRows.filter((r) => r.last5Avg != null || r.seasonAvg != null);
    const rowsNa = enrichedRows.filter((r) => r.last5Avg == null && r.seasonAvg == null);
    const oddsCache = await getAflOddsCache();
    const season = new Date().getFullYear();
    const gamesCount = gamesPayload.length;
    const propsCount = enrichedRows.length;
    const disposalsModelMeta = getAflDisposalsProjectionPayloadMeta();

    const naSummary = {
      totalProps: enrichedRows.length,
      withStats: rowsWithStats.length,
      naCount: rowsNa.length,
      naPct: enrichedRows.length > 0 ? Math.round((rowsNa.length / enrichedRows.length) * 100) : 0,
    };

    const payload: Record<string, unknown> = {
      success: true,
      data: enrichedRows,
      games: gamesPayload,
      lastUpdated: oddsCache?.lastUpdated ?? undefined,
      nextUpdate: oddsCache?.nextUpdate ?? undefined,
      gamesCount,
      propsCount,
      season,
      naSummary,
      ingestMessage:
        propsCount === 0 ? AFL_USER_NO_ODDS : `Fetched ${propsCount} stats for ${season} season, ${gamesCount} games`,
      ...(propsCount === 0 ? { noAflOdds: true, message: AFL_USER_NO_ODDS } : {}),
      _meta: {
        canonicalUsed: usedCanonicalGames,
        canonicalError: canonicalError ?? undefined,
        fastUserEnrich: fastUserEnrich || undefined,
        rowsWithStats: rowsWithStats.length,
        rowsNa: rowsNa.length,
        disposalsModelVersion: disposalsModelMeta.modelVersion,
        disposalsModelGeneratedAt: disposalsModelMeta.generatedAt,
        disposalsModelRows: disposalsModelMeta.count,
      },
    };
    if (debugStats) {
      const missedKeys = Array.from(uniqueCacheKeys).filter((k) => !statsByKey.has(k));
      const cacheHits = uniqueCacheKeys.size - missedKeys.length;
      const cacheMisses = missedKeys.length;
      console.log('[AFL list debugStats]', {
        uniqueCacheKeys: uniqueCacheKeys.size,
        cacheHits,
        cacheMisses,
        rowsWithStats: rowsWithStats.length,
        rowsNa: rowsNa.length,
        totalRows: rows.length,
        cacheBackend: getSharedCacheBackend(),
      });
      const debugNa = debugByKey
        ? rowsNa.slice(0, 80).map((r) => {
            const key = getAflPropStatsCacheKey(r.playerName, r.homeTeam, r.awayTeam, r.statType, r.line);
            const d = debugByKey.get(key);
            const reason =
              !d
                ? 'no_debug'
                : d.fromCache && d.gamesCount === -1
                  ? 'cached_but_empty (cache had entry with null stats)'
                  : !d.fromCache && d.gamesCount === 0
                    ? 'computed_0_games (player-game-logs returned empty for both seasons)'
                    : !d.fromCache && d.gamesCount > 0
                      ? 'computed_has_games_but_nulls (bug?)'
                      : `fromCache=${d.fromCache} gamesCount=${d.gamesCount}`;
            return {
              playerName: r.playerName,
              statType: r.statType,
              line: r.line,
              homeTeam: r.homeTeam,
              awayTeam: r.awayTeam,
              fromCache: d?.fromCache ?? null,
              gamesCount: d?.gamesCount ?? null,
              reason,
            };
          })
        : [];
      const naReasons: Record<string, number> = {};
      if (debugByKey) {
        for (const r of rowsNa) {
          const key = getAflPropStatsCacheKey(r.playerName, r.homeTeam, r.awayTeam, r.statType, r.line);
          const d = debugByKey.get(key);
          const reason =
            !d
              ? 'no_debug'
              : d.fromCache && d.gamesCount === -1
                ? 'cached_but_empty'
                : !d.fromCache && d.gamesCount === 0
                  ? 'no_game_logs'
                  : !d.fromCache && d.gamesCount > 0
                    ? 'computed_has_games_but_nulls'
                    : `fromCache=${d.fromCache}_games=${d.gamesCount}`;
          naReasons[reason] = (naReasons[reason] ?? 0) + 1;
        }
      }
      payload._meta = {
        uniqueCacheKeys: uniqueCacheKeys.size,
        cacheHits,
        cacheMisses,
        missComputeAttempted: !hasCronAuth ? missComputeAttempted : undefined,
        missComputedSync: !hasCronAuth ? missComputedSync : undefined,
        missComputeBgScheduled: !hasCronAuth ? missComputeBgScheduled : undefined,
        rowsWithStats: rowsWithStats.length,
        rowsNa: rowsNa.length,
        totalRows: rows.length,
        cacheBackend: getSharedCacheBackend(),
        naSummary,
        naReasons: Object.keys(naReasons).length ? naReasons : undefined,
        debugNaSample: debugNa.slice(0, 50),
        hint:
          getSharedCacheBackend() === 'memory' && cacheMisses > 0
            ? 'Stats cache is in-memory (per process). Warm and list may run in different processes, so only some keys are found. Set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN in .env.local to use Redis and share cache across all requests.'
            : !hasCronAuth && rowsNa.length > 0
              ? '"no_game_logs" = no cached stats and list did not compute (cache-only). Call list with Authorization: Bearer CRON_SECRET to compute on miss and fetch from FootyWire; workflow N/A report does this.'
              : undefined,
      };
    }

    if (enrich && !debugStats) {
      if (aflEnrichedPayloadIsDegraded(payload)) {
        const stalePayload = await getAflStaleEnrichedPayload();
        const oddsGames = (await getAflOddsCache())?.games ?? [];
        if (
          stalePayload &&
          aflEnrichedPayloadHasUsableStats(stalePayload) &&
          enrichedPayloadMatchesCurrentOddsSlate(stalePayload, oddsGames)
        ) {
          const staleMarked = markAflEnrichedPayloadStale(stalePayload, 'live_assembly_degraded');
          return jsonEnrichedPayload(
            staleMarked,
            AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS,
            aflEnrichedPayloadHasEligibleLiveRows(staleMarked)
          );
        }
      }

      if (await shouldPersistEnrichedCache(payload)) {
        aflEnrichedPayloadMemoryCache = {
          payload,
          expiresAt: Date.now() + AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS * 1000,
        };
        await Promise.allSettled([
          sharedCache.setJSON(
            AFL_LIST_ENRICHED_RESPONSE_CACHE_KEY,
            payload,
            AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_SECONDS
          ),
          hasCronAuth
            ? setNBACache(
                AFL_LIST_ENRICHED_SUPABASE_CACHE_KEY,
                'afl-player-props-list-enriched',
                payload,
                AFL_LIST_ENRICHED_RESPONSE_CACHE_TTL_MINUTES,
                true
              )
            : Promise.resolve(true),
        ]);
        await persistAflStaleEnrichedPayload(payload, { persistSupabase: hasCronAuth });
      }
    }

    return NextResponse.json(buildUserEnrichedListPayload(payload), {
      headers: {
        'Cache-Control': AFL_LIST_CACHE_CONTROL,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message, data: [], games: [] }, { status: 500 });
  }
}
