import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { warmSoccerDvpStats } from '@/lib/soccer/dvpWarm';
import { warmSoccerLineupRoles } from '@/lib/soccer/lineupWarm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Warm finished-fixture lineups → map formation+grid to LB/CB/RW/… →
 * patch AF game-log positions → optionally rebuild Defense VS Position.
 *
 * Query:
 *   scope=all|with-feeders|big5|<league-key>
 *   (scope=all expands to with-feeders so UEFA opponents get LB/CB roles)
 *   season=2026
 *   maxFixtures=500  maxRequests=800
 *   force=1
 *   rebuildDvp=1 (default) | rebuildDvp=0
 */
async function handle(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const auth = authorizeCronRequest(request);
    if (!auth.authorized) return auth.response;
  }

  const sp = request.nextUrl.searchParams;
  const scopeRaw = sp.get('scope') || 'all';
  const scopeLower = String(scopeRaw).trim().toLowerCase();
  const scope =
    scopeLower === 'all' || scopeLower === 'domestics' || scopeLower === 'domestic'
      ? 'with-feeders'
      : scopeRaw;
  const seasonRaw = Number.parseInt(String(sp.get('season') || ''), 10);
  const season = Number.isFinite(seasonRaw) ? seasonRaw : null;
  const maxFixtures = sp.get('maxFixtures')
    ? Number.parseInt(String(sp.get('maxFixtures')), 10)
    : 500;
  const maxRequests = sp.get('maxRequests')
    ? Number.parseInt(String(sp.get('maxRequests')), 10)
    : 800;
  const force = sp.get('force') === '1' || sp.get('force') === 'true';
  const rebuildDvp = sp.get('rebuildDvp') !== '0' && sp.get('rebuildDvp') !== 'false';

  try {
    const lineups = await warmSoccerLineupRoles({
      scope,
      season,
      maxFixtures,
      maxRequests,
      force,
      refreshRosterRoles: true,
    });

    let dvp: Awaited<ReturnType<typeof warmSoccerDvpStats>> | null = null;
    if (rebuildDvp && (lineups.rolesPatched > 0 || force)) {
      dvp = await warmSoccerDvpStats({
        scope,
        seasons: [lineups.season],
        force: true,
      });
    }

    return NextResponse.json({
      success: lineups.ok,
      lineups,
      dvp: dvp
        ? {
            ok: dvp.ok,
            warmed: dvp.warmed,
            skipped: dvp.skipped,
            failed: dvp.failed,
            elapsedMs: dvp.elapsedMs,
            withData: dvp.slots.filter((s) => s.opponents > 0).length,
          }
        : null,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export const GET = withRedisReadMetrics('warm-soccer-lineups', handle);
