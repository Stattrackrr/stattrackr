import { NextRequest, NextResponse } from 'next/server';
import {
  loadSoccerDefenseShotChart,
  loadSoccerPlayerShotChart,
} from '@/lib/soccer/xgstats/shotChart';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * GET /api/soccer/shot-chart
 *  mode=player (default): playerName + optional team/leagueId/leagueName/leagueSlug
 *  mode=defense: team (+ league) → shots conceded vs that club in domestic league
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const mode = String(sp.get('mode') || 'player').toLowerCase();
  const leagueIdRaw = sp.get('leagueId');
  const leagueId = leagueIdRaw != null && leagueIdRaw !== '' ? Number(leagueIdRaw) : null;
  const leagueName = String(sp.get('leagueName') || '').trim() || null;
  const leagueSlug = String(sp.get('leagueSlug') || '').trim() || null;

  try {
    if (mode === 'defense') {
      const team = String(sp.get('team') || sp.get('opponent') || '').trim();
      if (!team) {
        return NextResponse.json({ error: 'team is required for defense mode' }, { status: 400 });
      }
      const data = await loadSoccerDefenseShotChart({
        teamName: team,
        leagueId: Number.isFinite(leagueId as number) ? leagueId : null,
        leagueName,
        leagueSlug,
      });
      return NextResponse.json(data);
    }

    const playerName = String(sp.get('playerName') || sp.get('player') || '').trim();
    if (!playerName) {
      return NextResponse.json({ error: 'playerName is required' }, { status: 400 });
    }
    const teamName = String(sp.get('team') || '').trim() || null;
    const data = await loadSoccerPlayerShotChart({
      playerName,
      teamName,
      leagueId: Number.isFinite(leagueId as number) ? leagueId : null,
      leagueName,
      leagueSlug,
    });
    return NextResponse.json(data);
  } catch (error) {
    console.error('[soccer/shot-chart]', error);
    return NextResponse.json({ error: "Couldn't load shot chart. Try again." }, { status: 500 });
  }
}
