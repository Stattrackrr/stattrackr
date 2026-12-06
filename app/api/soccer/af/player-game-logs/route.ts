import { NextRequest, NextResponse } from 'next/server';
import { isAfPlayerId } from '@/lib/soccer/clubIds';
import { readSoccerAfPlayerLogs } from '@/lib/soccer/clubCache';
import { afGameLogsToPlayerMatchStats } from '@/lib/soccer/clubStatMap';
import {
  currentSoccerClubSeasonYear,
  soccerClubChartHistoryYears,
} from '@/lib/soccer/clubLeagues';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function parseYearsParam(raw: string | null): number[] | null {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (text === 'history' || text === 'chart') return soccerClubChartHistoryYears();
  const years = text
    .split(',')
    .map((p) => Number.parseInt(p.trim(), 10))
    .filter((y) => Number.isFinite(y) && y >= 2015 && y <= 2100);
  return years.length ? [...new Set(years)] : null;
}

/**
 * NBA-style player game logs from API-Football club cache.
 * Returns Soccerway-shaped `matches` so the existing chart UI can consume them.
 *
 * Query:
 *   playerId=1100
 *   years=2025,2024,2023 | history   (default: chart history window)
 *   season=current|all|2024          (legacy; overrides years when set)
 *   limit=0
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const playerId = String(sp.get('playerId') || sp.get('playerKey') || '').trim();
  const seasonFilter = sp.get('season');
  const yearsFilter = parseYearsParam(sp.get('years'));
  const limitRaw = Number.parseInt(String(sp.get('limit') || '0'), 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 200) : 0;

  if (!isAfPlayerId(playerId)) {
    return NextResponse.json(
      { success: false, error: 'Pass numeric API-Football playerId (e.g. playerId=1100).' },
      { status: 400 }
    );
  }

  const swrHeaders = {
    'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=1800',
  };

  const cached = await readSoccerAfPlayerLogs(playerId);
  if (!cached || !cached.games.length) {
    return NextResponse.json(
      {
        success: true,
        source: 'api-football-cache',
        cache: { source: 'cache-miss' },
        playerId,
        player: null,
        photo: null,
        fetchedAt: null,
        years: yearsFilter ?? soccerClubChartHistoryYears(),
        matches: [],
        games: [],
      },
      { headers: swrHeaders }
    );
  }

  // Charts / game logs: only appearances with 1+ minutes (bench DNPs stay out).
  let games = [...cached.games]
    .filter((g) => (g.minutes ?? 0) > 0)
    .sort((a, b) => b.kickoffUnix - a.kickoffUnix);
  let appliedYears: number[] | null = null;

  if (seasonFilter && seasonFilter !== 'all') {
    if (seasonFilter === 'current') {
      const year = currentSoccerClubSeasonYear();
      appliedYears = [year];
      games = games.filter((g) => g.season === year);
    } else {
      const year = Number.parseInt(seasonFilter, 10);
      if (Number.isFinite(year)) {
        appliedYears = [year];
        games = games.filter((g) => g.season === year);
      }
    }
  } else {
    // Default + explicit years=: chart history window (3 seasons).
    appliedYears = yearsFilter ?? soccerClubChartHistoryYears();
    const allow = new Set(appliedYears);
    games = games.filter((g) => allow.has(g.season));
  }

  if (limit > 0) games = games.slice(0, limit);

  const matches = afGameLogsToPlayerMatchStats(games);

  return NextResponse.json(
    {
      success: true,
      source: 'api-football-cache',
      cache: { source: 'redis', fetchedAt: cached.fetchedAt },
      playerId: cached.playerId,
      player: cached.playerName,
      photo: cached.photo,
      fetchedAt: cached.fetchedAt,
      years: appliedYears,
      matchCount: matches.length,
      matches,
      games,
    },
    { headers: swrHeaders }
  );
}
