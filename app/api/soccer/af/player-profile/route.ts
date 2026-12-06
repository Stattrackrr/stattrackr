import { NextRequest, NextResponse } from 'next/server';
import { isAfPlayerId } from '@/lib/soccer/clubIds';
import {
  loadSoccerPlayerProfile,
  type SoccerProfileCompare,
  type SoccerProfileTimeframe,
} from '@/lib/soccer/playerProfile';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/soccer/af/player-profile?playerId=&teamId=&timeframe=&compare= */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const playerId = String(sp.get('playerId') || '').trim();
  if (!isAfPlayerId(playerId)) {
    return NextResponse.json({ error: 'Pass numeric API-Football playerId.' }, { status: 400 });
  }

  const teamRaw = Number.parseInt(String(sp.get('teamId') || ''), 10);
  const timeframeRaw = String(sp.get('timeframe') || 'season').trim().toLowerCase();
  const compareRaw = String(sp.get('compare') || 'team').trim().toLowerCase();
  const timeframe = (
    timeframeRaw === 'l1' || timeframeRaw === 'l5' || timeframeRaw === 'season' ? timeframeRaw : 'season'
  ) as SoccerProfileTimeframe;
  const compare = (compareRaw === 'position' ? 'position' : 'team') as SoccerProfileCompare;

  try {
    const payload = await loadSoccerPlayerProfile({
      playerId,
      teamId: Number.isFinite(teamRaw) && teamRaw > 0 ? teamRaw : null,
      timeframe,
      compare,
    });
    return NextResponse.json(payload);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load player profile' },
      { status: 500 }
    );
  }
}
