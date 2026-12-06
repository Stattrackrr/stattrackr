import { NextResponse } from 'next/server';
import { getSoccerPlayerPropsList } from '@/lib/soccer/playerPropsList';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/soccer/player-props/list
 * Cache-only odds-api.net board + AF logs + Defense DVP. Rebuild is cron-only.
 */
export async function GET() {
  try {
    const payload = await getSoccerPlayerPropsList();
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        success: false,
        error: message,
        data: [],
        games: [],
        propsCount: 0,
        gamesCount: 0,
        noSoccerOdds: true,
        ingestMessage: 'No odds available. Come back later.',
      },
      { status: 500 }
    );
  }
}
