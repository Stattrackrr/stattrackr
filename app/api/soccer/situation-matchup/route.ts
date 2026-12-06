import { NextRequest, NextResponse } from 'next/server';
import { loadSoccerSituationMatchup } from '@/lib/soccer/xgstats/situationMatchup';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET /api/soccer/situation-matchup
 * NBA play-type matchup equivalent for xgstats shot situations.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const playerName = String(sp.get('playerName') || sp.get('player') || '').trim();
  if (!playerName) {
    return NextResponse.json({ error: 'playerName is required' }, { status: 400 });
  }

  const leagueIdRaw = sp.get('leagueId');
  const leagueId = leagueIdRaw != null && leagueIdRaw !== '' ? Number(leagueIdRaw) : null;

  try {
    const data = await loadSoccerSituationMatchup({
      playerName,
      teamName: String(sp.get('team') || '').trim() || null,
      opponentTeam: String(sp.get('opponent') || '').trim() || null,
      leagueId: Number.isFinite(leagueId as number) ? leagueId : null,
      leagueName: String(sp.get('leagueName') || '').trim() || null,
      leagueSlug: String(sp.get('leagueSlug') || '').trim() || null,
    });
    return NextResponse.json(data, {
      headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=600' },
    });
  } catch (error) {
    console.error('[soccer/situation-matchup]', error);
    return NextResponse.json({ error: "Couldn't load situation matchup. Try again." }, { status: 500 });
  }
}
