import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { readSoccerPlayerPropsListCache } from '@/lib/soccer/playerPropsListCache';
import {
  currentSoccerClubSeasonYear,
  isSoccerCupCompetitionId,
  soccerClubChartHistoryYears,
  soccerClubLeagueById,
} from '@/lib/soccer/clubLeagues';
import {
  getSoccerDomesticTeamIndex,
  resolveDomesticLeagueIdForTeam,
} from '@/lib/soccer/clubDomesticResolve';
import { soccerLeagueSupportsXgstats } from '@/lib/soccer/xgstats/leagues';
import { isAfPlayerId } from '@/lib/soccer/clubIds';
import { GET as rosterGET } from '@/app/api/soccer/af/roster/route';
import { GET as teamsGET } from '@/app/api/soccer/af/teams/route';
import { GET as nextGameGET } from '@/app/api/soccer/af/next-game/route';
import { GET as playerGameLogsGET } from '@/app/api/soccer/af/player-game-logs/route';
import { GET as involvementShareGET } from '@/app/api/soccer/af/involvement-share/route';
import { GET as playerProfileGET } from '@/app/api/soccer/af/player-profile/route';
import { GET as dvpGET } from '@/app/api/soccer/dvp/route';
import { GET as shotChartGET } from '@/app/api/soccer/shot-chart/route';
import { GET as injuriesGET } from '@/app/api/soccer/af/injuries/route';
import { GET as standingsGET } from '@/app/api/soccer/af/standings/route';
import { loadSoccerLastLineups } from '@/lib/soccer/lastLineups';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

const PLAYER_CONCURRENCY = 5;

type Task = { label: string; run: () => Promise<Response> };

function req(path: string, params: Record<string, string> = {}): NextRequest {
  const url = new URL(`http://internal${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new NextRequest(url);
}

async function runAll(tasks: Task[], concurrency: number) {
  const failed: string[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
      while (next < tasks.length) {
        const task = tasks[next++]!;
        try {
          const res = await task.run();
          if (!res.ok && res.status !== 404) failed.push(`${task.label} ${res.status}`);
        } catch (err) {
          failed.push(`${task.label} ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    })
  );
  return failed;
}

/**
 * Pre-hit soccer dashboard API routes for every player/team on the props list
 * (NBA `warm-nba-dashboard` parity) so refresh / first open is served from cache.
 */
export async function GET(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const auth = authorizeCronRequest(request);
    if (!auth.authorized) return auth.response;
  }

  const started = Date.now();
  const list = await readSoccerPlayerPropsListCache();
  const rows = list?.data ?? [];

  const teams = new Map<number, { name: string; leagueId: number | null }>();
  const players = new Map<
    string,
    {
      name: string;
      team: string;
      teamId: number | null;
      opponent: string | null;
      leagueId: number | null;
    }
  >();
  const leagues = new Set<number>();

  for (const row of rows) {
    const teamIdRaw = Number.parseInt(String(row.teamId || ''), 10);
    const teamId = Number.isFinite(teamIdRaw) && teamIdRaw > 0 ? teamIdRaw : null;
    const leagueId =
      row.soccerLeagueId != null && Number.isFinite(Number(row.soccerLeagueId))
        ? Number(row.soccerLeagueId)
        : null;
    const teamName = String(row.playerTeam || row.team || '').trim();
    if (leagueId != null && leagueId > 0) leagues.add(leagueId);
    if (teamId != null) {
      teams.set(teamId, {
        name: teamName || String(teamId),
        leagueId,
      });
    }
    const playerId = String(row.playerId || '').trim();
    if (!isAfPlayerId(playerId) || players.has(playerId)) continue;
    players.set(playerId, {
      name: String(row.playerName || playerId),
      team: teamName,
      teamId,
      opponent: row.opponent ? String(row.opponent) : null,
      leagueId,
    });
  }

  // Injuries / ladder only exist for warmed domestics (product + feeders). Map cup /
  // UEFA props rows onto each club's domestic so feeder teams aren't skipped.
  const domesticIndex = await getSoccerDomesticTeamIndex();
  const domesticLeagues = new Set<number>();
  for (const leagueId of leagues) {
    if (leagueId > 0 && !isSoccerCupCompetitionId(leagueId) && soccerClubLeagueById(leagueId)) {
      domesticLeagues.add(leagueId);
    }
  }
  for (const [teamId, t] of teams) {
    const resolved =
      resolveDomesticLeagueIdForTeam(domesticIndex, teamId, t.name) ??
      (t.leagueId != null &&
      t.leagueId > 0 &&
      !isSoccerCupCompetitionId(t.leagueId) &&
      soccerClubLeagueById(t.leagueId)
        ? t.leagueId
        : null);
    if (resolved != null) domesticLeagues.add(resolved);
  }

  const years = soccerClubChartHistoryYears().join(',');
  const season = String(currentSoccerClubSeasonYear());

  const shared: Task[] = [
    {
      label: 'roster',
      run: () =>
        rosterGET(req('/api/soccer/af/roster', { scope: 'with-feeders', minMatches: '1' })),
    },
    {
      label: 'teams',
      run: () => teamsGET(req('/api/soccer/af/teams', { scope: 'with-feeders' })),
    },
  ];

  for (const leagueId of domesticLeagues) {
    const league = soccerClubLeagueById(leagueId);
    shared.push({
      label: `injuries ${league?.key || leagueId}`,
      run: () =>
        injuriesGET(
          req('/api/soccer/af/injuries', {
            leagueId: String(leagueId),
            season,
            live: '1',
          })
        ),
    });
    shared.push({
      label: `standings ${league?.key || leagueId}`,
      run: () =>
        standingsGET(
          req('/api/soccer/af/standings', {
            leagueId: String(leagueId),
            season,
            live: '1',
          })
        ),
    });
  }

  const perTeam: Task[] = [...teams.entries()].flatMap(([teamId, t]) => [
    {
      label: `next-game ${t.name}`,
      run: () => nextGameGET(req('/api/soccer/af/next-game', { teamId: String(teamId) })),
    },
    {
      label: `lineups ${t.name}`,
      // Warm path may live-fill AF; dashboard HTTP stays Redis-only.
      run: async () => {
        await loadSoccerLastLineups(teamId, { allowAf: true });
        return new Response(null, { status: 200 });
      },
    },
    {
      label: `usage L5 ${t.name}`,
      run: () =>
        involvementShareGET(
          req('/api/soccer/af/involvement-share', { teamId: String(teamId), window: 'last5' })
        ),
    },
    {
      label: `usage L10 ${t.name}`,
      run: () =>
        involvementShareGET(
          req('/api/soccer/af/involvement-share', { teamId: String(teamId), window: 'last10' })
        ),
    },
  ]);

  const perPlayer: Task[] = [];
  for (const [playerId, p] of players) {
    perPlayer.push({
      label: `logs ${p.name}`,
      run: () =>
        playerGameLogsGET(
          req('/api/soccer/af/player-game-logs', {
            playerId,
            years,
            limit: '0',
            v: '3',
          })
        ),
    });
    perPlayer.push({
      label: `profile ${p.name}`,
      run: () =>
        playerProfileGET(
          req('/api/soccer/af/player-profile', {
            playerId,
            ...(p.teamId != null ? { teamId: String(p.teamId) } : {}),
            timeframe: 'season',
            compare: 'team',
            v: '5',
          })
        ),
    });
    if (p.leagueId != null && p.opponent) {
      const league = soccerClubLeagueById(p.leagueId);
      for (const timeframe of ['season', 'last10', 'last5'] as const) {
        perPlayer.push({
          label: `dvp ${timeframe} ${p.name}`,
          run: () =>
            dvpGET(
              req('/api/soccer/dvp', {
                leagueId: String(p.leagueId),
                opponentName: p.opponent!,
                timeframe,
                ...(league?.name ? { competitionName: league.name } : {}),
                ...(league?.country ? { competitionCountry: league.country } : {}),
              })
            ),
        });
      }
    }
    if (p.leagueId != null && soccerLeagueSupportsXgstats(p.leagueId)) {
      const league = soccerClubLeagueById(p.leagueId);
      perPlayer.push({
        label: `shot ${p.name}`,
        run: () =>
          shotChartGET(
            req('/api/soccer/shot-chart', {
              mode: 'player',
              playerName: p.name,
              ...(p.team ? { team: p.team } : {}),
              leagueId: String(p.leagueId),
              ...(league?.name ? { leagueName: league.name } : {}),
            })
          ),
      });
      if (p.opponent) {
        perPlayer.push({
          label: `shot-def ${p.opponent}`,
          run: () =>
            shotChartGET(
              req('/api/soccer/shot-chart', {
                mode: 'defense',
                team: p.opponent!,
                leagueId: String(p.leagueId),
                ...(league?.name ? { leagueName: league.name } : {}),
              })
            ),
        });
      }
    }
  }

  // Dedupe shot-defense by opponent name (many players share the same opp).
  const seenLabels = new Set<string>();
  const dedupedPlayers = perPlayer.filter((t) => {
    if (!t.label.startsWith('shot-def ')) return true;
    if (seenLabels.has(t.label)) return false;
    seenLabels.add(t.label);
    return true;
  });

  const failed: string[] = [];
  failed.push(...(await runAll(shared, PLAYER_CONCURRENCY)));
  failed.push(...(await runAll(perTeam, PLAYER_CONCURRENCY)));
  failed.push(...(await runAll(dedupedPlayers, PLAYER_CONCURRENCY)));

  return NextResponse.json({
    success: failed.length === 0,
    teams: teams.size,
    players: players.size,
    leagues: leagues.size,
    tasks: shared.length + perTeam.length + dedupedPlayers.length,
    failed: failed.slice(0, 30),
    ms: Date.now() - started,
  });
}
