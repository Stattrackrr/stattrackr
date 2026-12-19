import { NextRequest, NextResponse } from 'next/server';
import {
  attachCachedTennisSlice,
  combinedSnapshotPropCount,
  filterCombinedSnapshotAflEligibility,
  capCombinedPaintSoccer,
  getCombinedPropsPaintSnapshot,
  getCombinedPropsSnapshot,
  slimCombinedPropsSnapshotForClient,
} from '@/lib/combinedPropsSnapshotPaint';
import type { CombinedPropsSnapshot } from '@/lib/combinedPropsSnapshotTypes';
import { getNbaPlayerPropsList } from '@/lib/nba/dash/playerPropsList';
import { NBA_PUBLIC_ENABLED } from '@/lib/nbaConstants';
import { getNblPlayerPropsList } from '@/lib/nbl/playerPropsList';
import { getSoccerPlayerPropsList } from '@/lib/soccer/playerPropsList';
import { SOCCER_PUBLIC_ENABLED } from '@/lib/nbaConstants';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/** Empty board: never CDN-cache. Populated board: short edge cache so WiFi reloads aren't a 2.7MB origin pull every time. */
const COMBINED_CACHE_CONTROL = 'private, no-store';
const COMBINED_CACHE_CONTROL_HIT = 'public, s-maxage=45, stale-while-revalidate=180';

function emptyCombinedShell(): CombinedPropsSnapshot {
  const now = new Date().toISOString();
  return {
    success: true,
    snapshotVersion: 1,
    generatedAt: now,
    staleAt: now,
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
      ingestMessage: 'No odds available. Come back later.',
      noTennisOdds: true,
      games: [],
      props: [],
    },
    nbl: {
      ok: false,
      status: 204,
      lastUpdated: null,
      nextUpdate: null,
      ingestMessage: 'No odds available. Come back later.',
      noNblOdds: true,
      games: [],
      props: [],
    },
    soccer: {
      ok: false,
      status: 204,
      lastUpdated: null,
      nextUpdate: null,
      ingestMessage: 'No odds available. Come back later.',
      noSoccerOdds: true,
      games: [],
      props: [],
    },
  };
}

function sportSliceHasProps(
  slice: { props?: unknown[] | null } | null | undefined
): boolean {
  return Array.isArray(slice?.props) && slice.props.length > 0;
}

type SportTag = 'nba' | 'afl' | 'nbl' | 'soccer' | 'atp' | 'wta';

/** Keep each combined slice on its own sport. A row tagged for another sport is dropped. */
function isolateSportSlice<T extends { sportSource?: string }>(
  props: T[] | null | undefined,
  allowed: SportTag | SportTag[]
): T[] {
  const allowedTags = Array.isArray(allowed) ? allowed : [allowed];
  const fallback = allowedTags[0]!;
  return (Array.isArray(props) ? props : [])
    .filter((row) => !row?.sportSource || allowedTags.includes(row.sportSource as SportTag))
    .map((row) => (row.sportSource ? row : { ...row, sportSource: fallback }));
}

function isolateCombinedSnapshotSports(snapshot: CombinedPropsSnapshot): CombinedPropsSnapshot {
  return {
    ...snapshot,
    nba: snapshot.nba ? { ...snapshot.nba, props: isolateSportSlice(snapshot.nba.props, 'nba') } : snapshot.nba,
    afl: snapshot.afl ? { ...snapshot.afl, props: isolateSportSlice(snapshot.afl.props, 'afl') } : snapshot.afl,
    tennis: snapshot.tennis
      ? { ...snapshot.tennis, props: isolateSportSlice(snapshot.tennis.props, ['atp', 'wta']) }
      : snapshot.tennis,
    nbl: snapshot.nbl ? { ...snapshot.nbl, props: isolateSportSlice(snapshot.nbl.props, 'nbl') } : snapshot.nbl,
    soccer: snapshot.soccer
      ? { ...snapshot.soccer, props: isolateSportSlice(snapshot.soccer.props, 'soccer') }
      : snapshot.soccer,
  };
}

async function settleSportAttach(
  snapshot: CombinedPropsSnapshot,
  attach: Promise<CombinedPropsSnapshot>
): Promise<CombinedPropsSnapshot> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      attach,
      new Promise<CombinedPropsSnapshot>((resolve) => {
        timer = setTimeout(() => resolve(snapshot), 4000);
      }),
    ]);
  } catch {
    return snapshot;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Cache-only fill when the paint snapshot is missing NBL. Never rebuilds on miss. */
async function attachCachedNblList(
  snapshot: CombinedPropsSnapshot
): Promise<CombinedPropsSnapshot> {
  if (sportSliceHasProps(snapshot.nbl)) return snapshot;
  const payload = await getNblPlayerPropsList();
  if (!payload.data.length) return snapshot;
  return {
    ...snapshot,
    nbl: {
      ok: true,
      status: 200,
      lastUpdated: payload.lastUpdated ?? null,
      nextUpdate: payload.nextUpdate ?? null,
      ingestMessage: payload.ingestMessage ?? null,
      noNblOdds: Boolean(payload.noNblOdds) && payload.data.length === 0,
      games: payload.games || [],
      props: payload.data,
    },
  };
}

/**
 * Cache-only soccer attach. Never rebuilds.
 *
 * Paint GETs must NOT swap in the full list (2k+ rows ≈ multi‑MB JSON and stalls the
 * Node event loop for minutes). Client already background-hydrates
 * `/api/soccer/player-props/list` after first paint.
 *
 * Paint path: keep paint props, attach canonical games, copy cup/UEFA marks onto rows.
 * Full path (`?full=1`): use the canonical list props.
 */
function enrichSoccerPaintPropsCompetition(
  props: NonNullable<CombinedPropsSnapshot['soccer']>['props'],
  games: NonNullable<CombinedPropsSnapshot['soccer']>['games']
): NonNullable<CombinedPropsSnapshot['soccer']>['props'] {
  if (!props.length || !games.length) return props;
  const byId = new Map<string, (typeof games)[number]>();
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

async function attachCachedSoccerList(
  snapshot: CombinedPropsSnapshot,
  opts?: { preferFullList?: boolean }
): Promise<CombinedPropsSnapshot> {
  if (!SOCCER_PUBLIC_ENABLED) return snapshot;
  const payload = await getSoccerPlayerPropsList();
  const currentProps = Array.isArray(snapshot.soccer?.props) ? snapshot.soccer.props : [];
  const currentLen = currentProps.length;
  const listGames = Array.isArray(payload.games) ? payload.games : [];
  const games = listGames.length > 0 ? listGames : snapshot.soccer?.games || [];

  if (!payload.data.length) {
    if (currentLen > 0) {
      return {
        ...snapshot,
        soccer: {
          ...(snapshot.soccer || {
            ok: true,
            status: 200,
            lastUpdated: null,
            nextUpdate: null,
            ingestMessage: null,
            noSoccerOdds: false,
            props: currentProps,
          }),
          games,
          props: enrichSoccerPaintPropsCompetition(currentProps, games),
        },
      };
    }
    return {
      ...snapshot,
      soccer: {
        ok: Boolean(payload.success),
        status: payload.noSoccerOdds ? 204 : 200,
        lastUpdated: payload.lastUpdated ?? null,
        nextUpdate: payload.nextUpdate ?? null,
        ingestMessage: payload.ingestMessage ?? null,
        noSoccerOdds: true,
        games,
        props: [],
      },
    };
  }

  // Paint responses keep the cached slice. The full soccer list is ~10MB and stalls All.
  const useFullList = opts?.preferFullList === true;
  const props = useFullList
    ? payload.data
    : enrichSoccerPaintPropsCompetition(currentProps, games);

  return {
    ...snapshot,
    soccer: {
      ok: true,
      status: 200,
      lastUpdated: payload.lastUpdated ?? snapshot.soccer?.lastUpdated ?? null,
      nextUpdate: payload.nextUpdate ?? snapshot.soccer?.nextUpdate ?? null,
      ingestMessage: payload.ingestMessage ?? snapshot.soccer?.ingestMessage ?? null,
      noSoccerOdds: false,
      games,
      props,
    },
  };
}

/** NBA rows come only from the cron-built list (tagged); legacy-pipeline rows are dropped. */
async function attachCachedNbaList(
  snapshot: CombinedPropsSnapshot
): Promise<CombinedPropsSnapshot> {
  const empty: CombinedPropsSnapshot['nba'] = {
    ok: false,
    status: 204,
    cached: true,
    lastUpdated: null,
    gameDate: null,
    props: [],
    noNbaOdds: true,
    games: [],
  };
  if (!NBA_PUBLIC_ENABLED) return { ...snapshot, nba: empty };
  if (sportSliceHasProps(snapshot.nba)) return snapshot;
  const payload = await getNbaPlayerPropsList();
  if (payload.data.length) {
    return {
      ...snapshot,
      nba: {
        ok: true,
        status: 200,
        cached: true,
        lastUpdated: payload.lastUpdated ?? null,
        gameDate: payload.games[0]?.commenceTime ?? null,
        nextUpdate: payload.nextUpdate ?? null,
        ingestMessage: payload.ingestMessage ?? null,
        noNbaOdds: false,
        games: payload.games,
        props: payload.data,
      },
    };
  }
  const tagged = (snapshot.nba?.props || []).filter((p) => p.sportSource === 'nba');
  return { ...snapshot, nba: tagged.length ? { ...snapshot.nba, props: tagged } : empty };
}

/**
 * Cache-only. Crons write Redis; this route never rebuilds or live-overlays.
 * Live tennis overlay used to run on every GET (~1s+) and made the props page feel cold.
 */
export async function GET(request: NextRequest) {
  const wantsFull =
    request.nextUrl.searchParams.get('full') === '1' ||
    request.nextUrl.searchParams.get('debugStats') === '1';

  try {
    const paintSnapshot = !wantsFull ? await getCombinedPropsPaintSnapshot() : null;
    const cachedSnapshot = paintSnapshot || (await getCombinedPropsSnapshot());
    const source = cachedSnapshot || emptyCombinedShell();
    const painted = wantsFull
      ? filterCombinedSnapshotAflEligibility(source)
      : filterCombinedSnapshotAflEligibility(
          paintSnapshot || slimCombinedPropsSnapshotForClient(source)
        );
    // Tennis/NBL/NBA: only when paint slice is empty.
    // Soccer: always attach games + competition marks; full list only on ?full=1
    // (or empty paint). Client background-hydrates the canonical list after paint.
    const needTennis = !sportSliceHasProps(painted.tennis);
    const needNbl = !sportSliceHasProps(painted.nbl);
    const needSoccer = SOCCER_PUBLIC_ENABLED;
    const needNba = NBA_PUBLIC_ENABLED && !sportSliceHasProps(painted.nba);
    const [withTennis, withNbl, withSoccer, withNba] = await Promise.all([
      needTennis ? settleSportAttach(painted, attachCachedTennisSlice(painted)) : Promise.resolve(painted),
      needNbl ? settleSportAttach(painted, attachCachedNblList(painted)) : Promise.resolve(painted),
      needSoccer
        ? settleSportAttach(painted, attachCachedSoccerList(painted, { preferFullList: wantsFull }))
        : Promise.resolve(painted),
      needNba ? settleSportAttach(painted, attachCachedNbaList(painted)) : Promise.resolve(painted),
    ]);
    const merged: CombinedPropsSnapshot = isolateCombinedSnapshotSports(
      wantsFull
        ? {
            ...painted,
            nba: withNba.nba,
            tennis: withTennis.tennis,
            nbl: withNbl.nbl,
            soccer: withSoccer.soccer,
          }
        : capCombinedPaintSoccer({
            ...painted,
            nba: withNba.nba,
            tennis: withTennis.tennis,
            nbl: withNbl.nbl,
            soccer: withSoccer.soccer,
          })
    );
    const hasProps = combinedSnapshotPropCount(merged) > 0;
    return NextResponse.json(
      {
        ...merged,
        cachedSnapshot: true,
        backgroundRefreshStarted: false,
        paintSnapshot: !wantsFull,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': hasProps ? COMBINED_CACHE_CONTROL_HIT : COMBINED_CACHE_CONTROL,
        },
      }
    );
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to load combined props payload',
      },
      {
        status: 500,
        headers: { 'Cache-Control': COMBINED_CACHE_CONTROL },
      }
    );
  }
}
