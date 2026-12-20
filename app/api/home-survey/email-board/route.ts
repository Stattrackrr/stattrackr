export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { checkRateLimitAsync } from '@/lib/rateLimit';
import { cleanEmail } from '@/lib/billing/checkoutSession';
import { BOARD_SPORT_IDS, BOARD_STAT_IDS, isVisitorId, type BoardAnswers } from '@/lib/boardLink';
import { recordBoardEmailed, sendBoardEmail } from '@/lib/surveyLeads';

function pick(raw: unknown, allowed: readonly string[]): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((id): id is string => typeof id === 'string' && allowed.includes(id)))];
}

/**
 * "Not ready? Email me my board" on the plan page. Saves the email as a lead on the
 * visitor's survey row and emails a link back to their board.
 */
export async function POST(request: NextRequest) {
  const ipLimit = await checkRateLimitAsync(request, {
    keyPrefix: 'email-board-ip',
    maxRequests: 10,
    windowMs: 60 * 60 * 1000,
  });
  if (!ipLimit.allowed) return ipLimit.response!;

  const body = await request.json().catch(() => ({}));
  const email = cleanEmail(body?.email);
  if (!email) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }
  if (!isVisitorId(body?.visitorId)) {
    return NextResponse.json({ error: 'Something went wrong. Please refresh and try again.' }, { status: 400 });
  }

  const emailLimit = await checkRateLimitAsync(request, {
    keyPrefix: 'email-board-email',
    identifier: email,
    maxRequests: 3,
    windowMs: 60 * 60 * 1000,
  });
  if (!emailLimit.allowed) return emailLimit.response!;

  const fallback: BoardAnswers = {
    sports: pick(body?.sports, BOARD_SPORT_IDS),
    stats: pick(body?.stats, BOARD_STAT_IDS),
    ...(typeof body?.goal === 'string' ? { goal: body.goal } : {}),
  };

  try {
    const answers = await recordBoardEmailed(supabaseAdmin, body.visitorId, email, fallback);
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin).replace(/\/+$/, '');
    await sendBoardEmail({ to: email, answers, visitorId: body.visitorId, appUrl });
  } catch (error: any) {
    console.error('[email-board] failed:', error?.message || error);
    return NextResponse.json({ error: "We couldn't send that just now. Please try again." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
