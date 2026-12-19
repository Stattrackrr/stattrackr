import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { runSoccerShadowArm } from '@/lib/aiPicks/soccer/run';
import { warmSoccerUpcomingLineups } from '@/lib/soccer/upcomingLineups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Soccer shots/SOT shadow: poll upcoming XI, then post Batch-1 shadow picks (admin track only).
 */
async function handle(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;

  const sp = request.nextUrl.searchParams;
  const dryRun = sp.get('dryRun') === '1' || sp.get('dry') === '1';

  // Batch 1 leagues only until a clean weekend (EPL + La Liga).
  const lineups = await warmSoccerUpcomingLineups({
    scope: 'batch1',
    withinMs: 8 * 60 * 60 * 1000,
    maxFixtures: 30,
    maxRequests: 50,
  }).catch((e: Error) => ({ ok: false, error: e.message }));

  const summary = await runSoccerShadowArm({ dryRun });
  return NextResponse.json({
    success: summary.errors.length === 0,
    lineups,
    summary,
  });
}

export const GET = withRedisReadMetrics('ai-picks-soccer-shadow', handle);
