import { NextRequest, NextResponse } from 'next/server';
import { getSoccerOddsNetLineMovement } from '@/lib/soccer/oddsNetLineMovement';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/soccer/af/line-movement
 * NBA-shaped O/U movement from odds-api.net warm snapshots.
 *
 * Query: player, team, opponent?, stat?
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const player = String(sp.get('player') || '').trim();
  const team = String(sp.get('team') || '').trim();
  if (!player || !team) {
    return NextResponse.json({ error: 'Pass player and team', movement: null }, { status: 400 });
  }

  const opponent = String(sp.get('opponent') || '').trim() || null;
  const stat = String(sp.get('stat') || '').trim() || null;

  try {
    const movement = await getSoccerOddsNetLineMovement({ player, team, opponent, stat });
    return NextResponse.json(
      {
        movement,
        player,
        team,
        opponent,
        stat,
      },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        movement: null,
        player,
        team,
        opponent,
        stat,
        error: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
