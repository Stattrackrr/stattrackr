import { NextRequest, NextResponse } from 'next/server';
import {
  getSoccerDomesticTeamIndex,
  resolveDomesticLeagueForTeam,
} from '@/lib/soccer/clubDomesticResolve';
import { currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import { resolveSoccerTeamIdByName } from '@/lib/soccer/teamNameMatch';
import { readSoccerAfTeams } from '@/lib/soccer/clubCache';
import { soccerAllWarmDomestics } from '@/lib/soccer/clubLeagues';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Resolve a club to its warmed domestic league (product or UEFA feeder).
 * Used so cup / UEFA Defense cards reuse domestic DVP/STE.
 *
 * GET /api/soccer/af/resolve-domestic?teamId=&teamName=
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const teamIdRaw = Number.parseInt(String(sp.get('teamId') || ''), 10);
  const teamName = String(sp.get('teamName') || sp.get('name') || '').trim();
  const season =
    Number.parseInt(String(sp.get('season') || ''), 10) || currentSoccerClubSeasonYear();

  if ((!Number.isFinite(teamIdRaw) || teamIdRaw <= 0) && !teamName) {
    return NextResponse.json({ error: 'Missing teamId or teamName' }, { status: 400 });
  }

  try {
    const index = await getSoccerDomesticTeamIndex(season);
    let teamId = Number.isFinite(teamIdRaw) && teamIdRaw > 0 ? teamIdRaw : null;
    let resolvedName = teamName || null;

    if (teamId == null && teamName) {
      // Best-effort id from warmed team lists (helps logo / href later).
      for (const league of soccerAllWarmDomestics()) {
        const cached = await readSoccerAfTeams(league.leagueId, season);
        const hit = resolveSoccerTeamIdByName(
          (cached?.teams ?? []).map((t) => ({ teamId: t.teamId, name: t.name })),
          teamName
        );
        if (hit != null) {
          teamId = hit;
          const row = cached?.teams?.find((t) => t.teamId === hit);
          if (row?.name) resolvedName = row.name;
          break;
        }
      }
    }

    const league = resolveDomesticLeagueForTeam(index, teamId, resolvedName || teamName);
    if (!league) {
      return NextResponse.json(
        { success: true, found: false, season },
        { headers: { 'Cache-Control': 'public, s-maxage=120, stale-while-revalidate=600' } }
      );
    }

    return NextResponse.json(
      {
        success: true,
        found: true,
        season,
        teamId,
        teamName: resolvedName || teamName || null,
        leagueId: league.leagueId,
        leagueKey: league.key,
        leagueName: league.name,
        country: league.country,
        feeder: Boolean(league.feeder),
      },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to resolve domestic league';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
