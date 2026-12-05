import { NextRequest, NextResponse } from 'next/server';
import { parseAfTeamId } from '@/lib/soccer/clubIds';
import { readSoccerAfNextGame, writeSoccerAfNextGame } from '@/lib/soccer/clubCache';
import { afLoadTeamNextFixtures } from '@/lib/soccer/apiFootball';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function toFixturePayload(teamId: number, cached: NonNullable<Awaited<ReturnType<typeof readSoccerAfNextGame>>>) {
  const f = cached.fixture;
  if (!f) return null;
  const isHome = f.home.id === teamId;
  return {
    matchId: String(f.fixtureId),
    homeTeam: f.home.name,
    awayTeam: f.away.name,
    opponentName: isHome ? f.away.name : f.home.name,
    isHome,
    teamLogoUrl: isHome ? f.home.logo : f.away.logo,
    opponentLogoUrl: isHome ? f.away.logo : f.home.logo,
    kickoffUnix: f.kickoffUnix,
    summaryPath: '',
    competitionName: f.leagueName,
    competitionCountry: null,
    competitionStage: null,
  };
}

/** Next fixture for an AF club team (cache-first; optional live refresh). */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const teamParam = String(sp.get('team') || sp.get('teamId') || sp.get('href') || '').trim();
  const teamId = parseAfTeamId(teamParam) ?? (Number.isFinite(Number(teamParam)) ? Number(teamParam) : null);
  const cacheOnly = sp.get('cacheOnly') === '1' || sp.get('refresh') !== '1';

  if (teamId == null || !Number.isFinite(teamId) || teamId <= 0) {
    return NextResponse.json({ success: false, error: 'Pass teamId or /af/team/{id} href.' }, { status: 400 });
  }

  let cached = await readSoccerAfNextGame(teamId);

  if ((!cached || !cached.fixture) && !cacheOnly) {
    try {
      const fixtures = await afLoadTeamNextFixtures(teamId, 3);
      const next = fixtures[0] ?? null;
      cached = {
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
      await writeSoccerAfNextGame(cached);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return NextResponse.json({ success: false, error: message }, { status: 502 });
    }
  }

  if (!cached) {
    return NextResponse.json({
      success: true,
      source: 'api-football-cache',
      cache: { source: 'cache-miss' },
      fixture: null,
    });
  }

  return NextResponse.json({
    success: true,
    source: 'api-football-cache',
    cache: { source: 'redis', fetchedAt: cached.fetchedAt },
    fixture: toFixturePayload(teamId, cached),
  });
}
