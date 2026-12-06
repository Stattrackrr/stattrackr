import { NextRequest, NextResponse } from 'next/server';
import { loadSoccerLastLineups } from '@/lib/soccer/lastLineups';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** GET /api/soccer/af/last-lineups?teamId= — last XI for club + next/last opponent. */
export async function GET(request: NextRequest) {
  const teamId = Number.parseInt(String(request.nextUrl.searchParams.get('teamId') || ''), 10);
  if (!Number.isFinite(teamId) || teamId <= 0) {
    return NextResponse.json({ success: false, error: 'teamId is required' }, { status: 400 });
  }

  try {
    const payload = await loadSoccerLastLineups(teamId);
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=300' },
    });
  } catch (e) {
    return NextResponse.json(
      { success: false, error: e instanceof Error ? e.message : 'Failed to load lineups' },
      { status: 500 }
    );
  }
}
