import { NextRequest, NextResponse } from 'next/server';
import {
  findSoccerOddsNetGame,
  soccerPlayerPropsByStat,
} from '@/lib/soccer/oddsApiNet';
import { readSoccerOddsNetBoard } from '@/lib/soccer/oddsNetCache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/soccer/oddsnet?team=&opponent=&player=
 * Cache-only soccer player props from odds-api.net warm board.
 */
export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const team = String(sp.get('team') || '').trim();
    const opponent = String(sp.get('opponent') || '').trim() || null;
    const player = String(sp.get('player') || '').trim();

    const board = await readSoccerOddsNetBoard();
    const lastUpdated = board?.fetchedAt ?? '';
    const nextUpdate = board?.nextUpdate ?? '';

    if (!team || !player) {
      return NextResponse.json({
        success: true,
        data: [],
        byStat: {},
        lastUpdated,
        nextUpdate,
        message: 'Pass team and player',
      });
    }

    const game = findSoccerOddsNetGame(board?.games ?? [], team, opponent, player);
    if (!game) {
      return NextResponse.json({
        success: true,
        data: [],
        byStat: {},
        homeTeam: null,
        awayTeam: null,
        commenceTime: null,
        lastUpdated,
        nextUpdate,
        message: 'No matching soccer game in oddsnet cache',
      });
    }

    const byStat = soccerPlayerPropsByStat(game.playerProps, player);
    const stat = String(sp.get('stat') || '').trim();
    const data = stat ? byStat[stat] ?? [] : Object.values(byStat)[0] ?? [];

    return NextResponse.json(
      {
        success: true,
        data,
        byStat,
        homeTeam: game.homeTeam,
        awayTeam: game.awayTeam,
        commenceTime: game.commenceTime,
        eventId: game.eventId,
        market: Object.keys(byStat).length ? 'total' : null,
        lastUpdated,
        nextUpdate,
      },
      { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
    );
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : String(err),
        data: [],
        byStat: {},
      },
      { status: 500 }
    );
  }
}
