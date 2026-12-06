import { NextRequest, NextResponse } from 'next/server';
import { afLoadTeamNextFixtures } from '@/lib/soccer/apiFootball';
import { readSoccerAfNextGame, writeSoccerAfNextGame } from '@/lib/soccer/clubCache';
import type { SoccerAfNextGameCache } from '@/lib/soccer/clubTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function payloadFromCache(teamId: number, cached: SoccerAfNextGameCache | null) {
  const fx = cached?.fixture ?? null;
  if (!fx) {
    return {
      success: true as const,
      teamId,
      next_opponent: null as string | null,
      next_game_tipoff: null as string | null,
      next_game_id: null as string | null,
      opponent_logo: null as string | null,
      venue: null as string | null,
      leagueName: null as string | null,
      cache: { source: cached ? 'redis' : 'cache-miss', fetchedAt: cached?.fetchedAt ?? null },
    };
  }

  const isHome = fx.home.id === teamId;
  const opponent = isHome ? fx.away : fx.home;
  const tipoff =
    fx.kickoffUnix > 0
      ? new Date(fx.kickoffUnix * 1000).toISOString()
      : fx.date || null;

  return {
    success: true as const,
    teamId,
    next_opponent: opponent.name || null,
    next_game_tipoff: tipoff,
    next_game_id: String(fx.fixtureId),
    opponent_logo: opponent.logo || null,
    venue: isHome ? 'HOME' : 'AWAY',
    leagueName: fx.leagueName || null,
    cache: { source: 'redis', fetchedAt: cached?.fetchedAt ?? null },
  };
}

/**
 * NBA-style next-game lookup from AF club cache.
 * On empty/stale miss, live-fills once so matchup kickoff countdown can paint.
 * GET /api/soccer/af/next-game?teamId=
 */
export async function GET(request: NextRequest) {
  const teamId = Number.parseInt(String(request.nextUrl.searchParams.get('teamId') || ''), 10);
  if (!Number.isFinite(teamId) || teamId <= 0) {
    return NextResponse.json({ success: false, error: 'teamId is required' }, { status: 400 });
  }

  const cached = await readSoccerAfNextGame(teamId);
  if (cached?.fixture) {
    return NextResponse.json(payloadFromCache(teamId, cached), {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' },
    });
  }

  // Cache miss / empty fixture — live fill so header kickoff isn't stuck on "VS".
  try {
    const fixtures = await afLoadTeamNextFixtures(teamId, 3);
    const next = fixtures[0] ?? null;
    const payload: SoccerAfNextGameCache = {
      fetchedAt: new Date().toISOString(),
      teamId,
      fixture: next
        ? {
            fixtureId: next.fixture.id,
            date: next.fixture.date,
            kickoffUnix: next.fixture.timestamp,
            leagueId: next.league.id,
            leagueName: next.league.name,
            home: {
              id: next.teams.home.id,
              name: next.teams.home.name,
              logo: next.teams.home.logo,
            },
            away: {
              id: next.teams.away.id,
              name: next.teams.away.name,
              logo: next.teams.away.logo,
            },
            status: next.fixture.status.short,
          }
        : null,
    };
    await writeSoccerAfNextGame(payload);
    const body = payloadFromCache(teamId, payload);
    return NextResponse.json(
      {
        ...body,
        cache: { source: next ? 'live' : 'live-empty', fetchedAt: payload.fetchedAt },
      },
      {
        headers: {
          'Cache-Control': next
            ? 'public, s-maxage=120, stale-while-revalidate=600'
            : 'no-store',
        },
      }
    );
  } catch {
    return NextResponse.json(payloadFromCache(teamId, cached), {
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}
