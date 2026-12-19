import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { runQuoteLog } from '@/lib/aiPicks/quotes/capture';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Every 5 minutes: append multi-book quotes for pending AI legs, price_5m, and closes. */
async function handle(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;
  const summary = await runQuoteLog();
  return NextResponse.json({ success: summary.errors.length === 0, summary });
}

export const GET = withRedisReadMetrics('ai-picks-quote-log', handle);
