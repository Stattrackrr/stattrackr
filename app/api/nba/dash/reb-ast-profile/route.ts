import { NextRequest, NextResponse } from 'next/server';
import { loadRebAstProfile } from '@/lib/nba/dash/rebAstProfile';

export const dynamic = 'force-dynamic';

/** GET /api/nba/dash/reb-ast-profile?playerId=&teamId=&season=&timeframe=&compare= */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const playerId = String(sp.get('playerId') || '').trim();
  if (!playerId) return NextResponse.json({ error: 'playerId is required' }, { status: 400 });

  const seasonRaw = Number(sp.get('season') || '');
  const teamRaw = Number(sp.get('teamId') || '');
  try {
    const payload = await loadRebAstProfile(playerId, {
      season: Number.isFinite(seasonRaw) && seasonRaw > 0 ? seasonRaw : undefined,
      teamId: Number.isFinite(teamRaw) && teamRaw > 0 ? teamRaw : null,
      timeframe: sp.get('timeframe') || 'season',
      compare: sp.get('compare') || 'team',
    });
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=1800' },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to load rebound/assist profile' },
      { status: 500 }
    );
  }
}
