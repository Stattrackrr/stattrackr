import { NextRequest, NextResponse } from 'next/server';
import { isAfPlayerId } from '@/lib/soccer/clubIds';
import { readSoccerAfPlayerLogs } from '@/lib/soccer/clubCache';
import { afGameLogsToPlayerMatchStats } from '@/lib/soccer/clubStatMap';
import { currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * NBA-style player game logs from API-Football club cache.
 * Returns Soccerway-shaped `matches` so the existing chart UI can consume them.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const playerId = String(sp.get('playerId') || sp.get('playerKey') || '').trim();
  const seasonFilter = sp.get('season');
  const limitRaw = Number.parseInt(String(sp.get('limit') || '0'), 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 0;

  if (!isAfPlayerId(playerId)) {
    return NextResponse.json(
      { success: false, error: 'Pass numeric API-Football playerId (e.g. playerId=1100).' },
      { status: 400 }
    );
  }

  const cached = await readSoccerAfPlayerLogs(playerId);
  if (!cached || !cached.games.length) {
    return NextResponse.json({
      success: true,
      source: 'api-football-cache',
      cache: { source: 'cache-miss' },
      playerId,
      player: null,
      photo: null,
      fetchedAt: null,
      matches: [],
      games: [],
    });
  }

  let games = [...cached.games].sort((a, b) => b.kickoffUnix - a.kickoffUnix);

  if (seasonFilter && seasonFilter !== 'all') {
    if (seasonFilter === 'current') {
      const year = currentSoccerClubSeasonYear();
      games = games.filter((g) => g.season === year);
    } else {
      const year = Number.parseInt(seasonFilter, 10);
      if (Number.isFinite(year)) games = games.filter((g) => g.season === year);
    }
  }

  if (limit > 0) games = games.slice(0, limit);

  const matches = afGameLogsToPlayerMatchStats(games);

  return NextResponse.json({
    success: true,
    source: 'api-football-cache',
    cache: { source: 'redis', fetchedAt: cached.fetchedAt },
    playerId: cached.playerId,
    player: cached.playerName,
    photo: cached.photo,
    fetchedAt: cached.fetchedAt,
    matchCount: matches.length,
    matches,
    games,
  });
}
