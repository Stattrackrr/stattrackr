import { createHash } from 'crypto';
import sharedCache from '@/lib/sharedCache';
import type { CombinedAflGame, CombinedPlayerProp, CombinedPropsSnapshot } from '@/lib/combinedPropsSnapshotTypes';
import {
  AFL_USER_NO_ODDS,
  filterAflPropRowsByCommenceTime,
  filterAflPropsEligibleGames,
} from '@/lib/combinedPropsSnapshotTypes';
import { applyLiveTennisPropsCutoff, tennisCommenceTimeStillOnBoard } from '@/lib/tennis/oddsBoard';
import {
  readTennisPlayerPropsListCache,
  stripJunkTennisPlayerGameRows,
} from '@/lib/tennis/playerPropsListCache';
import { finalizeTennisPropsForPaint } from '@/lib/tennis/finalizePropsForPaint';

/** Full combined snapshot (server). Keep in lockstep with the paint key below. */
export const COMBINED_PROPS_SNAPSHOT_CACHE_KEY = 'combined_props_snapshot_v9';

/** Browser paint payload — no per-row game logs or other dashboard-only fields. */
export const COMBINED_PROPS_PAINT_SNAPSHOT_CACHE_KEY = 'combined_props_snapshot_paint_v9';

const COMBINED_SNAPSHOT_LAST_GOOD_KEY = 'combined_props_snapshot_last_good_v2';
const COMBINED_PAINT_LAST_GOOD_KEY = 'combined_props_snapshot_paint_last_good_v2';
const COMBINED_SNAPSHOT_FP_KEY = 'combined_props_snapshot_fp_v9';
const COMBINED_PROPS_SNAPSHOT_TTL_SECONDS = 8 * 60 * 60;
const COMBINED_PROPS_LAST_GOOD_TTL_SECONDS = 7 * 24 * 60 * 60;

function combinedSnapshotFingerprint(snapshot: CombinedPropsSnapshot): string {
  // Ignore clock fields so identical sport payloads do not rewrite multi‑MB keys.
  return createHash('sha1')
    .update(
      JSON.stringify({
        nba: snapshot.nba,
        afl: snapshot.afl,
        tennis: snapshot.tennis,
        nbl: snapshot.nbl,
        soccer: snapshot.soccer,
      })
    )
    .digest('hex');
}

const COMBINED_SNAPSHOT_READ_KEYS = [
  COMBINED_PROPS_SNAPSHOT_CACHE_KEY,
  COMBINED_SNAPSHOT_LAST_GOOD_KEY,
] as const;

const COMBINED_PAINT_READ_KEYS = [
  COMBINED_PROPS_PAINT_SNAPSHOT_CACHE_KEY,
  COMBINED_PAINT_LAST_GOOD_KEY,
] as const;

export function combinedSnapshotPropCount(snapshot: CombinedPropsSnapshot | null | undefined): number {
  if (!snapshot) return 0;
  return (
    (snapshot.nba?.props?.length || 0) +
    (snapshot.afl?.props?.length || 0) +
    (snapshot.tennis?.props?.length || 0) +
    (snapshot.nbl?.props?.length || 0) +
    (snapshot.soccer?.props?.length || 0)
  );
}

/** Strip fields the props list never renders (saves parse/hydrate work in the browser). */
export function slimCombinedPlayerPropForPaint(prop: CombinedPlayerProp): CombinedPlayerProp {
  const {
    expectedValue: _expectedValue,
    overProb: _overProb,
    underProb: _underProb,
    impliedOverProb: _impliedOverProb,
    impliedUnderProb: _impliedUnderProb,
    ...rest
  } = prop;
  return {
    ...rest,
    overProb: 0,
    underProb: 0,
    impliedOverProb: 0,
    impliedUnderProb: 0,
  };
}

export function slimCombinedPropsSnapshotForClient(
  snapshot: CombinedPropsSnapshot
): CombinedPropsSnapshot {
  const mapProps = (props: CombinedPlayerProp[]) => props.map(slimCombinedPlayerPropForPaint);
  const tennisBase = snapshot.tennis
    ? withAggregatedTennisSlice({ ...snapshot, tennis: snapshot.tennis }).tennis
    : null;
  return {
    ...snapshot,
    nba: { ...snapshot.nba, props: mapProps(snapshot.nba.props) },
    afl: { ...snapshot.afl, props: mapProps(snapshot.afl.props) },
    tennis: tennisBase
      ? (() => {
          const cut = applyLiveTennisPropsCutoff(
            stripJunkTennisPlayerGameRows(tennisBase.props || []),
            tennisBase.games || []
          );
          return {
            ...tennisBase,
            props: mapProps(cut.props),
            games: cut.games,
            noTennisOdds: cut.props.length === 0 ? true : tennisBase.noTennisOdds,
          };
        })()
      : snapshot.tennis,
    nbl: snapshot.nbl ? { ...snapshot.nbl, props: mapProps(snapshot.nbl.props) } : snapshot.nbl,
    soccer: snapshot.soccer
      ? { ...snapshot.soccer, props: mapProps(snapshot.soccer.props) }
      : snapshot.soccer,
  };
}

async function firstCachedSnapshot(keys: readonly string[]): Promise<CombinedPropsSnapshot | null> {
  let empty: CombinedPropsSnapshot | null = null;
  for (const key of keys) {
    const snapshot = await sharedCache.getJSON<CombinedPropsSnapshot>(key);
    if (!snapshot || typeof snapshot !== 'object') continue;
    if (combinedSnapshotPropCount(snapshot) > 0) return snapshot;
    empty ??= snapshot;
  }
  return empty;
}

export async function getCombinedPropsSnapshot(): Promise<CombinedPropsSnapshot | null> {
  return firstCachedSnapshot(COMBINED_SNAPSHOT_READ_KEYS);
}

export async function getCombinedPropsPaintSnapshot(): Promise<CombinedPropsSnapshot | null> {
  const snapshot = await firstCachedSnapshot(COMBINED_PAINT_READ_KEYS);
  return snapshot ? withAggregatedTennisSlice(snapshot) : null;
}

function withAggregatedTennisSlice(snapshot: CombinedPropsSnapshot): CombinedPropsSnapshot {
  const tennis = snapshot.tennis;
  if (!tennis?.props?.length) return snapshot;
  const props = finalizeTennisPropsForPaint(stripJunkTennisPlayerGameRows(tennis.props));
  if (!props.length) {
    return {
      ...snapshot,
      tennis: { ...tennis, props, noTennisOdds: true },
    };
  }
  return {
    ...snapshot,
    tennis: {
      ...tennis,
      props,
    },
  };
}

export async function attachCachedTennisSlice(
  snapshot: CombinedPropsSnapshot
): Promise<CombinedPropsSnapshot> {
  const current = withAggregatedTennisSlice(snapshot);
  const tennisCurrent = (current.tennis?.props || []).some((prop) =>
    tennisCommenceTimeStillOnBoard(
      (prop as CombinedPlayerProp & { commenceTime?: string | null }).commenceTime || prop.gameDate
    )
  );
  if (tennisCurrent) return current;
  const payload = await readTennisPlayerPropsListCache();
  if (!payload?.data?.length) return current;
  return {
    ...current,
    tennis: {
      ok: true,
      status: 200,
      lastUpdated: payload.lastUpdated ?? null,
      nextUpdate: payload.nextUpdate ?? null,
      ingestMessage: payload.ingestMessage ?? null,
      noTennisOdds: Boolean(payload.noTennisOdds) && payload.data.length === 0,
      games: payload.games || [],
      props: finalizeTennisPropsForPaint(payload.data),
    },
  };
}

function tennisDvpRowKey(row: {
  playerName?: string | null;
  gameId?: string | null;
  statType?: string | null;
  line?: number | null;
  opponent?: string | null;
}): string {
  return `${row.playerName || ''}|${row.gameId || ''}|${row.statType || ''}|${row.line ?? ''}|${row.opponent || ''}`;
}

function preservePopulatedSportSlices(
  next: CombinedPropsSnapshot,
  previous: CombinedPropsSnapshot | null
): CombinedPropsSnapshot {
  if (!previous) return next;
  if (combinedSnapshotPropCount(next) === 0 && combinedSnapshotPropCount(previous) > 0) {
    return previous;
  }
  return {
    ...next,
    nba: next.nba?.props?.length ? next.nba : previous.nba,
    tennis: next.tennis?.props?.length
      ? next.tennis
      : next.tennis?.noTennisOdds
        ? next.tennis
        : previous.tennis,
    nbl: next.nbl?.props?.length ? next.nbl : previous.nbl,
    soccer: next.soccer?.props?.length
      ? next.soccer
      : next.soccer?.noSoccerOdds
        ? next.soccer
        : previous.soccer?.props?.length
          ? previous.soccer
          : next.soccer,
    afl: next.afl?.props?.length
      ? next.afl
      : next.afl?.noAflOdds
        ? next.afl
        : previous.afl?.props?.length
          ? previous.afl
          : next.afl,
  };
}

/**
 * Paint must stay small. Full soccer list is 2k+ rows and turns combined GET into a
 * multi‑MB serialize that stalls the Node event loop. Keep prior paint soccer props
 * when the merged slate grew a lot; always take canonical games for SportMark.
 */
export const PAINT_SOCCER_PROP_SOFT_CAP = 1200;

/** Combined paint must stay small even when the stored paint snapshot already holds the full soccer board. */
export function capCombinedPaintSoccer(snapshot: CombinedPropsSnapshot): CombinedPropsSnapshot {
  const props = Array.isArray(snapshot.soccer?.props) ? snapshot.soccer.props : [];
  if (!snapshot.soccer || props.length <= PAINT_SOCCER_PROP_SOFT_CAP) return snapshot;
  return {
    ...snapshot,
    soccer: {
      ...snapshot.soccer,
      props: props.slice(0, PAINT_SOCCER_PROP_SOFT_CAP),
    },
  };
}

function enrichSoccerPropsCompetitionFromGames(
  props: CombinedPlayerProp[],
  games: CombinedAflGame[]
): CombinedPlayerProp[] {
  if (!props.length || !games.length) return props;
  const byId = new Map<string, CombinedAflGame>();
  for (const game of games) {
    const id = String(game.gameId || '').trim();
    if (id) byId.set(id, game);
  }
  if (!byId.size) return props;
  let changed = false;
  const next = props.map((prop) => {
    if (
      prop.soccerCompetitionId ||
      prop.soccerCompetitionKey ||
      prop.soccerCompetitionName ||
      prop.soccerCompetitionLogo
    ) {
      return prop;
    }
    const game = prop.gameId ? byId.get(String(prop.gameId)) : undefined;
    if (
      !game ||
      !(
        game.soccerCompetitionId ||
        game.soccerCompetitionKey ||
        game.soccerCompetitionName ||
        game.soccerCompetitionLogo
      )
    ) {
      return prop;
    }
    changed = true;
    return {
      ...prop,
      soccerCompetitionKey: game.soccerCompetitionKey ?? null,
      soccerCompetitionId: game.soccerCompetitionId ?? null,
      soccerCompetitionName: game.soccerCompetitionName ?? null,
      soccerCompetitionLogo: game.soccerCompetitionLogo ?? null,
    };
  });
  return changed ? next : props;
}

function paintSoccerSlice(
  merged: CombinedPropsSnapshot,
  previousPaint: CombinedPropsSnapshot | null
): CombinedPropsSnapshot['soccer'] {
  const next = merged.soccer;
  if (!next) return previousPaint?.soccer;
  const nextProps = Array.isArray(next.props) ? next.props : [];
  const games = Array.isArray(next.games) ? next.games : [];
  const prevProps = Array.isArray(previousPaint?.soccer?.props)
    ? previousPaint!.soccer!.props
    : [];
  // Ballooning soccer onto paint freezes /props; client hydrates the full list after paint.
  // When capping, still merge in props for gameIds that only exist on the new slate
  // (otherwise today's UCL fixtures vanish from combined paint until full hydrate).
  let propsSource = nextProps;
  if (
    nextProps.length > PAINT_SOCCER_PROP_SOFT_CAP &&
    prevProps.length > 0 &&
    prevProps.length <= PAINT_SOCCER_PROP_SOFT_CAP
  ) {
    const prevGameIds = new Set(
      prevProps.map((p) => String(p.gameId || '').trim()).filter(Boolean)
    );
    const freshCupProps = nextProps.filter((p) => {
      const id = String(p.gameId || '').trim();
      return Boolean(id && !prevGameIds.has(id));
    });
    propsSource = freshCupProps.length ? [...prevProps, ...freshCupProps] : prevProps;
  }
  const props = enrichSoccerPropsCompetitionFromGames(propsSource, games);
  return {
    ...next,
    games,
    props,
    noSoccerOdds: props.length === 0 ? Boolean(next.noSoccerOdds) : false,
  };
}

/** Write live keys and a 7-day last-good copy. Never persist an empty slate over populated props. */
export async function persistCombinedPropsSnapshot(
  snapshot: CombinedPropsSnapshot
): Promise<CombinedPropsSnapshot> {
  const previousFull = await getCombinedPropsSnapshot();
  const previousPaint = await getCombinedPropsPaintSnapshot();
  const previous = previousFull || previousPaint;
  const merged = preservePopulatedSportSlices(snapshot, previous);
  if (combinedSnapshotPropCount(merged) === 0 && combinedSnapshotPropCount(previous) > 0) {
    return previous!;
  }
  const paintBase = slimCombinedPropsSnapshotForClient(merged);
  const paint: CombinedPropsSnapshot = {
    ...paintBase,
    soccer: paintSoccerSlice(paintBase, previousPaint) ?? paintBase.soccer,
  };
  // Live keys only — last_good doubled billed bandwidth on every sport upsert.
  // Reads still fall back to any existing last_good keys until they expire.
  const fp = combinedSnapshotFingerprint(merged);
  try {
    const prevFp = await sharedCache.getJSON<string>(COMBINED_SNAPSHOT_FP_KEY);
    if (prevFp === fp) return previousFull || merged;
  } catch {
    /* write anyway */
  }
  const entries: Array<{ key: string; value: unknown; ttlSeconds: number }> = [
    { key: COMBINED_PROPS_SNAPSHOT_CACHE_KEY, value: merged, ttlSeconds: COMBINED_PROPS_SNAPSHOT_TTL_SECONDS },
    { key: COMBINED_PROPS_PAINT_SNAPSHOT_CACHE_KEY, value: paint, ttlSeconds: COMBINED_PROPS_SNAPSHOT_TTL_SECONDS },
    { key: COMBINED_SNAPSHOT_FP_KEY, value: fp, ttlSeconds: COMBINED_PROPS_SNAPSHOT_TTL_SECONDS },
  ];
  await sharedCache.setJSONMany(entries);
  return merged;
}

export async function patchCombinedSnapshotTennisDvp(
  rows: Array<{
    playerName?: string | null;
    gameId?: string | null;
    statType?: string | null;
    line?: number | null;
    opponent?: string | null;
    dvpRating?: number | null;
    dvpStatValue?: number | null;
    dvpFieldSize?: number | null;
  }>
): Promise<number> {
  if (!rows.length) return 0;
  const byKey = new Map(rows.map((row) => [tennisDvpRowKey(row), row]));
  const patchSnapshot = (snapshot: CombinedPropsSnapshot | null) => {
    if (!snapshot?.tennis?.props?.length) return snapshot;
    const props = snapshot.tennis.props.map((prop) => {
      const hit =
        byKey.get(tennisDvpRowKey(prop)) ||
        byKey.get(`${prop.playerName}|${prop.gameId || ''}|${prop.statType}|${prop.line}|`);
      if (!hit || hit.dvpRating == null) return prop;
      const prevField = Number(prop.dvpFieldSize) || 0;
      const nextField = Number(hit.dvpFieldSize) || 0;
      if (
        typeof prop.dvpRating === 'number' &&
        Number.isFinite(prop.dvpRating) &&
        prop.dvpRating > 0 &&
        prevField > nextField
      ) {
        return prop;
      }
      return {
        ...prop,
        dvpRating: hit.dvpRating,
        dvpStatValue: hit.dvpStatValue ?? prop.dvpStatValue ?? null,
        dvpFieldSize: hit.dvpFieldSize ?? prop.dvpFieldSize ?? null,
      };
    });
    return { ...snapshot, tennis: { ...snapshot.tennis, props } };
  };
  const full = patchSnapshot(await getCombinedPropsSnapshot());
  const paint = patchSnapshot(await getCombinedPropsPaintSnapshot());
  const source = full || paint;
  if (!source) return 0;
  const stored = await persistCombinedPropsSnapshot(source);
  return stored.tennis?.props.filter((prop) => prop.dvpRating != null).length || 0;
}

export function isCombinedPropsSnapshotStale(snapshot: CombinedPropsSnapshot): boolean {
  const staleAt = Date.parse(snapshot?.staleAt ?? '');
  return !Number.isFinite(staleAt) || staleAt <= Date.now();
}

export function combinedTennisHasFormStats(snapshot: CombinedPropsSnapshot): boolean {
  const rows = snapshot.tennis?.props || [];
  if (!rows.length) return snapshot.tennis?.noTennisOdds === true;
  const withStats = rows.filter(
    (row) =>
      row.last10Avg != null ||
      row.last5Avg != null ||
      row.seasonAvg != null ||
      row.h2hAvg != null
  ).length;
  return withStats >= Math.max(1, Math.ceil(rows.length * 0.15));
}

export function combinedSnapshotAflAssemblyReady(snapshot: CombinedPropsSnapshot): boolean {
  const games = snapshot.afl?.games ?? [];
  const props = snapshot.afl?.props ?? [];
  // Only treat AFL as "still assembling" when games exist, props are empty, and
  // odds ingest has not marked the slate as having no markets. An off-week /
  // finals game with no player odds must not blank tennis/NBA.
  if (games.length > 0 && props.length === 0 && snapshot.afl?.noAflOdds === false) {
    return false;
  }
  return true;
}

function emptyCombinedSnapshot(now = Date.now()): CombinedPropsSnapshot {
  return {
    success: true,
    snapshotVersion: 1,
    generatedAt: new Date(now).toISOString(),
    staleAt: new Date(now + 15 * 60 * 1000).toISOString(),
    nba: { ok: false, status: 204, cached: true, lastUpdated: null, gameDate: null, props: [] },
    afl: {
      ok: false,
      status: 204,
      lastUpdated: null,
      nextUpdate: null,
      ingestMessage: null,
      noAflOdds: true,
      games: [],
      props: [],
    },
    tennis: {
      ok: false,
      status: 204,
      lastUpdated: null,
      nextUpdate: null,
      ingestMessage: null,
      noTennisOdds: true,
      games: [],
      props: [],
    },
    nbl: {
      ok: false,
      status: 204,
      lastUpdated: null,
      nextUpdate: null,
      ingestMessage: null,
      noNblOdds: true,
      games: [],
      props: [],
    },
    soccer: {
      ok: false,
      status: 204,
      lastUpdated: null,
      nextUpdate: null,
      ingestMessage: null,
      noSoccerOdds: true,
      games: [],
      props: [],
    },
  };
}

/** Cron-only: write the tennis slice onto combined Redis keys without a full rebuild. */
export async function upsertCombinedSnapshotTennisFromList(payload: {
  data?: unknown[];
  games?: CombinedAflGame[];
  lastUpdated?: string | null;
  nextUpdate?: string | null;
  ingestMessage?: string | null;
  noTennisOdds?: boolean;
}): Promise<number> {
  const props = (Array.isArray(payload.data) ? payload.data : []) as CombinedPlayerProp[];
  const now = Date.now();
  const existing =
    (await getCombinedPropsSnapshot()) ||
    (await getCombinedPropsPaintSnapshot()) ||
    emptyCombinedSnapshot(now);
  if (!props.length) {
    if (payload.noTennisOdds !== true) return existing.tennis?.props?.length || 0;
    const wiped: CombinedPropsSnapshot = {
      ...existing,
      success: true,
      generatedAt: new Date(now).toISOString(),
      staleAt: new Date(now + 15 * 60 * 1000).toISOString(),
      tennis: {
        ok: true,
        status: 200,
        lastUpdated: payload.lastUpdated ?? null,
        nextUpdate: payload.nextUpdate ?? null,
        ingestMessage: payload.ingestMessage ?? null,
        noTennisOdds: true,
        games: [],
        props: [],
      },
    };
    await persistCombinedPropsSnapshot(wiped);
    return 0;
  }
  const next: CombinedPropsSnapshot = {
    ...existing,
    success: true,
    generatedAt: new Date(now).toISOString(),
    staleAt: new Date(now + 15 * 60 * 1000).toISOString(),
    tennis: {
      ok: true,
      status: 200,
      lastUpdated: payload.lastUpdated ?? null,
      nextUpdate: payload.nextUpdate ?? null,
      ingestMessage: payload.ingestMessage ?? null,
      noTennisOdds: false,
      games: payload.games || [],
      props,
    },
  };
  const stored = await persistCombinedPropsSnapshot(next);
  return stored.tennis?.props?.length || 0;
}

/** Cron-only: write the NBL slice onto combined Redis keys without a full rebuild. */
export async function upsertCombinedSnapshotNblFromList(payload: {
  data?: unknown[];
  games?: CombinedAflGame[];
  lastUpdated?: string | null;
  nextUpdate?: string | null;
  ingestMessage?: string | null;
  noNblOdds?: boolean;
}): Promise<number> {
  const props = (Array.isArray(payload.data) ? payload.data : []) as CombinedPlayerProp[];
  if (!props.length) {
    const existing = (await getCombinedPropsSnapshot()) || (await getCombinedPropsPaintSnapshot());
    return existing?.nbl?.props?.length || 0;
  }
  const now = Date.now();
  const existing =
    (await getCombinedPropsSnapshot()) ||
    (await getCombinedPropsPaintSnapshot()) ||
    emptyCombinedSnapshot(now);
  const next: CombinedPropsSnapshot = {
    ...existing,
    success: true,
    generatedAt: new Date(now).toISOString(),
    staleAt: new Date(now + 15 * 60 * 1000).toISOString(),
    nbl: {
      ok: true,
      status: 200,
      lastUpdated: payload.lastUpdated ?? null,
      nextUpdate: payload.nextUpdate ?? null,
      ingestMessage: payload.ingestMessage ?? null,
      noNblOdds: false,
      games: payload.games || [],
      props,
    },
  };
  const stored = await persistCombinedPropsSnapshot(next);
  return stored.nbl?.props?.length || 0;
}

/** Cron-only: write the soccer slice onto combined Redis keys without a full rebuild. */
export async function upsertCombinedSnapshotSoccerFromList(payload: {
  data?: unknown[];
  games?: CombinedAflGame[];
  lastUpdated?: string | null;
  nextUpdate?: string | null;
  ingestMessage?: string | null;
  noSoccerOdds?: boolean;
}): Promise<number> {
  const props = (Array.isArray(payload.data) ? payload.data : []) as CombinedPlayerProp[];
  if (!props.length) {
    const existing = (await getCombinedPropsSnapshot()) || (await getCombinedPropsPaintSnapshot());
    return existing?.soccer?.props?.length || 0;
  }
  const now = Date.now();
  const existing =
    (await getCombinedPropsSnapshot()) ||
    (await getCombinedPropsPaintSnapshot()) ||
    emptyCombinedSnapshot(now);
  const next: CombinedPropsSnapshot = {
    ...existing,
    success: true,
    generatedAt: new Date(now).toISOString(),
    staleAt: new Date(now + 15 * 60 * 1000).toISOString(),
    soccer: {
      ok: true,
      status: 200,
      lastUpdated: payload.lastUpdated ?? null,
      nextUpdate: payload.nextUpdate ?? null,
      ingestMessage: payload.ingestMessage ?? null,
      noSoccerOdds: false,
      games: payload.games || [],
      props,
    },
  };
  const stored = await persistCombinedPropsSnapshot(next);
  return stored.soccer?.props?.length || 0;
}

/** Cron-only: write the NBA slice onto combined Redis keys without a full rebuild. */
export async function upsertCombinedSnapshotNbaFromList(payload: {
  data?: unknown[];
  games?: CombinedAflGame[];
  lastUpdated?: string | null;
  nextUpdate?: string | null;
  ingestMessage?: string | null;
  noNbaOdds?: boolean;
}): Promise<number> {
  const props = (Array.isArray(payload.data) ? payload.data : []) as CombinedPlayerProp[];
  if (!props.length) {
    const existing = (await getCombinedPropsSnapshot()) || (await getCombinedPropsPaintSnapshot());
    return existing?.nba?.props?.length || 0;
  }
  const now = Date.now();
  const existing =
    (await getCombinedPropsSnapshot()) ||
    (await getCombinedPropsPaintSnapshot()) ||
    emptyCombinedSnapshot(now);
  const games = payload.games || [];
  const next: CombinedPropsSnapshot = {
    ...existing,
    success: true,
    generatedAt: new Date(now).toISOString(),
    staleAt: new Date(now + 15 * 60 * 1000).toISOString(),
    nba: {
      ok: true,
      status: 200,
      cached: true,
      lastUpdated: payload.lastUpdated ?? null,
      gameDate: games[0]?.commenceTime ?? props[0]?.gameDate ?? null,
      nextUpdate: payload.nextUpdate ?? null,
      ingestMessage: payload.ingestMessage ?? null,
      noNbaOdds: false,
      games,
      props,
    },
  };
  const stored = await persistCombinedPropsSnapshot(next);
  return stored.nba?.props?.length || 0;
}

export function filterCombinedSnapshotAflEligibility(
  snapshot: CombinedPropsSnapshot,
  nowMs = Date.now()
): CombinedPropsSnapshot {
  const eligibleGames = filterAflPropsEligibleGames(snapshot.afl.games ?? [], nowMs);
  const eligibleGameIds = new Set(eligibleGames.map((g) => g.gameId));
  const filteredProps = filterAflPropRowsByCommenceTime(snapshot.afl.props ?? [], eligibleGameIds, nowMs);

  if (
    filteredProps.length === (snapshot.afl.props?.length ?? 0) &&
    eligibleGames.length === (snapshot.afl.games?.length ?? 0)
  ) {
    return snapshot;
  }

  return {
    ...snapshot,
    afl: {
      ...snapshot.afl,
      games: eligibleGames,
      props: filteredProps,
      noAflOdds: filteredProps.length === 0,
      ingestMessage: filteredProps.length === 0 ? AFL_USER_NO_ODDS : snapshot.afl.ingestMessage,
    },
  };
}
