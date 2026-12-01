import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { gradeTennisAiPicks } from '@/lib/aiPicks/grade';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Fast tennis-only AI pick grading (ESPN / DeepCourt / api-tennis). */
export async function GET(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;
  const summary = await gradeTennisAiPicks();
  return NextResponse.json({ success: summary.errors.length === 0, summary });
}
