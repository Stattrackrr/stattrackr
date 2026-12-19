import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import {
  backfillSoccerTeamStatsForSte,
  reconcileSoccerTeamResultsFromWarmed,
} from '@/lib/soccer/clubWarm';
import { SOCCER_CHART_HISTORY_YEARS_COUNT } from '@/lib/soccer/clubLeagues';
import { warmSoccerSteStats } from '@/lib/soccer/steWarm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Warm Opponent Breakdown / Team Matchup for ALL domestics (not Prem-only).
 * 1) Reconcile warmed fixtures → team-results from cached teamstats (no AF stats quota)
 * 2) Backfill missing fixture team-stats into team-results (AF quota)
 * 3) Rebuild Redis STE boards for every league × season × window
 *
 * Query:
 *   scope=all|big5|<league-key>
 *   yearsBack=3 | seasons=2026,2025,2024
 *   force=1
 *   reconcile=1|0 (default 1)
 *   backfill=1|0 (default 1)
 *   maxFixtures=200
 *   maxRequests=700
 */
async function handle(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const auth = authorizeCronRequest(request);
    if (!auth.authorized) return auth.response;
  }

  const sp = request.nextUrl.searchParams;
  const seasonsRaw = String(sp.get('seasons') || '')
    .split(',')
    .map((p) => Number.parseInt(p.trim(), 10))
    .filter((n) => Number.isFinite(n) && n >= 2015);
  const yearsBackRaw = sp.get('yearsBack');
  const force = sp.get('force') === '1' || sp.get('force') === 'true';
  const doReconcile =
    sp.get('reconcile') == null || sp.get('reconcile') === '1' || sp.get('reconcile') === 'true';
  const doBackfill = sp.get('backfill') == null || sp.get('backfill') === '1' || sp.get('backfill') === 'true';
  const scope = sp.get('scope') || 'all';
  const yearsBack = !seasonsRaw.length
    ? yearsBackRaw
      ? Number.parseInt(String(yearsBackRaw), 10)
      : SOCCER_CHART_HISTORY_YEARS_COUNT
    : null;
  const seasons = seasonsRaw.length ? seasonsRaw : null;

  try {
    const reconcile = doReconcile
      ? await reconcileSoccerTeamResultsFromWarmed({
          scope,
          seasons,
          yearsBack,
        })
      : null;

    const backfill = doBackfill
      ? await backfillSoccerTeamStatsForSte({
          scope,
          seasons,
          yearsBack,
          maxFixtures: sp.get('maxFixtures')
            ? Number.parseInt(String(sp.get('maxFixtures')), 10)
            : 300,
          maxRequests: sp.get('maxRequests')
            ? Number.parseInt(String(sp.get('maxRequests')), 10)
            : 900,
        })
      : null;

    const shouldForceSte =
      force ||
      Boolean(reconcile && reconcile.repaired > 0) ||
      Boolean(backfill && backfill.backfilled > 0);

    const result = await warmSoccerSteStats({
      scope,
      seasons: backfill?.seasons ?? reconcile?.seasons ?? seasons,
      yearsBack: backfill || reconcile ? null : yearsBack,
      force: shouldForceSte,
    });

    return NextResponse.json({
      success: result.ok && (backfill ? backfill.ok || backfill.backfilled > 0 : true),
      ...result,
      withData: result.slots.filter((s) => s.teamsWithGames > 0).length,
      empty: result.slots.filter((s) => s.ok && s.teamsWithGames === 0).length,
      reconcile,
      backfill,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export const GET = withRedisReadMetrics('warm-soccer-ste', handle);
