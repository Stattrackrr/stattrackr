import { NextRequest, NextResponse } from 'next/server';
import { readSoccerAfNextGame } from '@/lib/soccer/clubCache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * NBA-style next-game lookup from AF club cache.
 * GET /api/soccer/af/next-game?teamId=
 */
export async function GET(request: NextRequest) {
  const teamId = Number.parseInt(String(request.nextUrl.searchParams.get('teamId') || ''), 10);
  if (!Number.isFinite(teamId) || teamId <= 0) {
    return NextResponse.json({ success: false, error: 'teamId is required' }, { status: 400 });
  }

  const cached = await readSoccerAfNextGame(teamId);
  const fx = cached?.fixture ?? null;
  if (!fx) {
    return NextResponse.json(
      {
        success: true,
        teamId,
        next_opponent: null,
        next_game_tipoff: null,
        next_game_id: null,
        opponent_logo: null,
        venue: null,
        cache: { source: cached ? 'redis' : 'cache-miss', fetchedAt: cached?.fetchedAt ?? null },
      },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' } }
    );
  }

  const isHome = fx.home.id === teamId;
  const opponent = isHome ? fx.away : fx.home;
  const tipoff =
    fx.kickoffUnix > 0
      ? new Date(fx.kickoffUnix * 1000).toISOString()
      : fx.date || null;

  return NextResponse.json(
    {
      success: true,
      teamId,
      next_opponent: opponent.name || null,
      next_game_tipoff: tipoff,
      next_game_id: String(fx.fixtureId),
      opponent_logo: opponent.logo || null,
      venue: isHome ? 'HOME' : 'AWAY',
      leagueName: fx.leagueName || null,
      cache: { source: 'redis', fetchedAt: cached?.fetchedAt ?? null },
    },
    { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' } }
  );
}
