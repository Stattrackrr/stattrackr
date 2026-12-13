import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { runQuoteLog } from '@/lib/aiPicks/quotes/capture';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Every 5 minutes: append multi-book quotes for pending AI legs, price_5m, and closes. */
export async function GET(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;
  const summary = await runQuoteLog();
  return NextResponse.json({ success: summary.errors.length === 0, summary });
}
