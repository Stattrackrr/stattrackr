import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { runAiPicks } from '@/lib/aiPicks/run';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
/** Scan stored lines, update the AI watchlist, and post the plays that are ready and pass review. */
async function handle(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;
  const summary = await runAiPicks();
  return NextResponse.json({ success: summary.errors.length === 0, summary });
}

export const GET = withRedisReadMetrics('ai-picks-run', handle);
