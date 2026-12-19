import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { upsertCombinedSnapshotSoccerFromList } from '@/lib/combinedPropsSnapshotPaint';
import type { CombinedAflGame, CombinedPlayerProp } from '@/lib/combinedPropsSnapshotTypes';
import { warmSoccerBoardH2hHistory } from '@/lib/soccer/clubWarm';
import { warmSoccerOddsNet } from '@/lib/soccer/oddsNetWarm';
import { getSoccerPlayerPropsList } from '@/lib/soccer/playerPropsList';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Warm soccer odds-api.net player props → soccer:oddsnet:v1:* Redis,
 * then rebake the props-page enriched list (L5/L10/H2H/Season/Defence)
 * and upsert the combined snapshot soccer slice (NBL parity).
 * Default cadence: every 20 minutes, next 48h window across 12 domestics.
 *
 * Query: force=1 to bypass freshness skip
 *        listOnly=1 rebake props list + combined soccer slice from existing odds board
 *        warmH2h=0 to skip historical board H2H fixture ingest
 *        h2hMaxFixtures=80  h2hMaxRequests=400
 */
async function handle(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const auth = authorizeCronRequest(request);
    if (!auth.authorized) return auth.response;
  }

  try {
    const sp = request.nextUrl.searchParams;
    const force = sp.get('force') === '1';
    const listOnly = sp.get('listOnly') === '1' || sp.get('listOnly') === 'true';
    const warmH2h = !listOnly && sp.get('warmH2h') !== '0';
    const result = listOnly
      ? { ok: true, skipped: true, reason: 'listOnly' as const }
      : await warmSoccerOddsNet({ force });

    // Rebake the props list + combined slice BEFORE H2H history warm.
    // H2H can eat the whole 300s budget; previously that left the list on a
    // stale slate that live-cutoff to 0 props even when oddsnet was healthy.
    const list = await getSoccerPlayerPropsList({ refresh: true }).catch((err) => ({
      success: false,
      propsCount: 0,
      data: [] as CombinedPlayerProp[],
      games: [] as CombinedAflGame[],
      lastUpdated: null as string | null,
      nextUpdate: null as string | null,
      ingestMessage: null as string | null,
      noSoccerOdds: true,
      error: err instanceof Error ? err.message : String(err),
    }));
    let combinedSoccer = 0;
    if ('data' in list && Array.isArray(list.data) && list.data.length > 0) {
      combinedSoccer = await upsertCombinedSnapshotSoccerFromList({
        data: list.data as CombinedPlayerProp[],
        games: Array.isArray(list.games) ? (list.games as CombinedAflGame[]) : [],
        lastUpdated: list.lastUpdated ?? null,
        nextUpdate: list.nextUpdate ?? null,
        ingestMessage: list.ingestMessage ?? null,
        noSoccerOdds: Boolean(list.noSoccerOdds),
      }).catch(() => 0);
    }

    const h2h = warmH2h
      ? await warmSoccerBoardH2hHistory({
          maxFixtures: sp.get('h2hMaxFixtures')
            ? Number.parseInt(String(sp.get('h2hMaxFixtures')), 10)
            : 120,
          maxRequests: sp.get('h2hMaxRequests')
            ? Number.parseInt(String(sp.get('h2hMaxRequests')), 10)
            : 500,
          yearsBack: sp.get('h2hYearsBack')
            ? Number.parseInt(String(sp.get('h2hYearsBack')), 10)
            : 5,
        }).catch((err) => ({
          ok: false,
          matchups: 0,
          candidateFixtures: 0,
          alreadyWarmed: 0,
          warmedThisRun: 0,
          playersTouched: 0,
          skippedQuota: false,
          requestCount: 0,
          elapsedMs: 0,
          error: err instanceof Error ? err.message : String(err),
        }))
      : null;

    return NextResponse.json({
      success: result.ok,
      ...result,
      h2hWarm: h2h,
      propsList: {
        ok: 'success' in list ? list.success !== false : true,
        propsCount: 'propsCount' in list ? list.propsCount : 0,
        combinedSoccer,
        error: 'error' in list ? list.error : null,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export const GET = withRedisReadMetrics('warm-soccer-oddsnet', handle);
