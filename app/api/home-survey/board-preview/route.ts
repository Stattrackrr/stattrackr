import { NextRequest, NextResponse } from 'next/server';
import { getBoardTopProps } from '@/lib/boardPreview/server';
import { BOARD_PREVIEW_SPORTS, type BoardPreviewSport, type BoardPreviewPayload } from '@/lib/boardPreview/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 30;

/** Same for every visitor with the same sports, so the CDN can share it for a few minutes. */
const CACHE_HIT = 'public, s-maxage=300, stale-while-revalidate=600';

/**
 * GET /api/home-survey/board-preview?sports=nba,afl
 * Today's top prop per sport (the row free accounts already see) and that player's last 10 games.
 */
export async function GET(request: NextRequest) {
  const raw = request.nextUrl.searchParams.get('sports') || '';
  const sports = [...new Set(raw.split(','))].filter((id): id is BoardPreviewSport =>
    (BOARD_PREVIEW_SPORTS as readonly string[]).includes(id)
  );
  const wanted = sports.length ? sports : (['nba'] as BoardPreviewSport[]);
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin).replace(/\/$/, '');
  try {
    const props = await getBoardTopProps(wanted, appUrl);
    const body: BoardPreviewPayload = { generatedAt: new Date().toISOString(), props };
    return NextResponse.json(body, {
      headers: { 'Cache-Control': props.length ? CACHE_HIT : 'private, no-store' },
    });
  } catch (error) {
    console.error('[board-preview] failed', error);
    return NextResponse.json(
      { generatedAt: new Date().toISOString(), props: [] } satisfies BoardPreviewPayload,
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
