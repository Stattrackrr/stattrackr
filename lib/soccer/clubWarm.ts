/**
 * Incremental warm of API-Football club soccer into soccer:af:v1:* Redis cache.
 * Default scope = Big 5; pass scope=all for remaining domestics (Phase 2).
 */

import {
  afLoadFixturePlayers,
  afLoadFixtures,
  afLoadFixtureStatistics,
  afLoadInjuries,
  afLoadSquad,
  afLoadTeamNextFixtures,
  afLoadTeams,
  getApiFootballRequestCount,
  isFinishedAfStatus,
  resetApiFootballRequestCount,
  type AfFixture,
  type AfFixturePlayersTeam,
} from '@/lib/soccer/apiFootball';
import {
  mergeSoccerAfPlayerLogs,
  readSoccerAfRoster,
  readSoccerAfTeams,
  readSoccerAfWarmedFixtures,
  writeSoccerAfInjuries,
  writeSoccerAfNextGame,
  writeSoccerAfRoster,
  writeSoccerAfTeamFixtureStats,
  writeSoccerAfTeams,
  writeSoccerAfWarmedFixtures,
} from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  type SoccerClubLeague,
} from '@/lib/soccer/clubLeagues';
import { mapAfPlayerBlockToCatalogStats, mapAfTeamStatRows } from '@/lib/soccer/clubStatMap';
import type {
  SoccerAfPlayerGameLog,
  SoccerAfRosterPlayer,
  SoccerAfTeamRow,
} from '@/lib/soccer/clubTypes';

export type SoccerAfWarmOptions = {
  /** big5 | all | domestics | league key | league id */
  scope?: string | null;
  season?: number | null;
  /** Max finished fixtures to ingest this run (Pro quota pacing). */
  maxFixtures?: number;
  /** Also refresh teams + squads into roster cache. */
  refreshRoster?: boolean;
  /** Refresh next fixtures for warmed teams. */
  refreshNextGames?: boolean;
  /** Refresh injuries for warmed leagues. */
  refreshInjuries?: boolean;
  /** Include team /fixtures/statistics when warming a fixture. */
  includeTeamStats?: boolean;
  /** Hard stop when API request count hits this (0 = no cap). */
  maxRequests?: number;
};

export type SoccerAfWarmLeagueResult = {
  leagueId: number;
  key: string;
  name: string;
  season: number;
  finishedFixtures: number;
  alreadyWarmed: number;
  warmedThisRun: number;
  playersTouched: number;
  skippedQuota: boolean;
  error?: string;
};

export type SoccerAfWarmResult = {
  ok: boolean;
  season: number;
  scope: string;
  requestCount: number;
  leagues: SoccerAfWarmLeagueResult[];
  elapsedMs: number;
};

function scorelineResult(
  goalsFor: number | null,
  goalsAgainst: number | null
): { scoreline: string; result: 'W' | 'D' | 'L' } {
  const gf = goalsFor ?? 0;
  const ga = goalsAgainst ?? 0;
  const scoreline = `${gf}-${ga}`;
  if (goalsFor == null || goalsAgainst == null) return { scoreline: '-/-', result: 'D' };
  if (gf > ga) return { scoreline, result: 'W' };
  if (gf < ga) return { scoreline, result: 'L' };
  return { scoreline, result: 'D' };
}

function buildGameLogFromFixturePlayer(
  fixture: AfFixture,
  teamBlock: AfFixturePlayersTeam,
  playerRow: AfFixturePlayersTeam['players'][number]
): SoccerAfPlayerGameLog | null {
  const teamId = teamBlock.team.id;
  const isHome = fixture.teams.home.id === teamId;
  const opponent = isHome ? fixture.teams.away : fixture.teams.home;
  const goalsFor = isHome ? fixture.goals.home : fixture.goals.away;
  const goalsAgainst = isHome ? fixture.goals.away : fixture.goals.home;
  const block = playerRow.statistics?.[0];
  const stats = mapAfPlayerBlockToCatalogStats(block);
  const minutes = stats.minutes_played ?? 0;
  const { scoreline, result } = scorelineResult(goalsFor, goalsAgainst);
  const ratingRaw = block?.games?.rating;
  const rating = ratingRaw != null && ratingRaw !== '' ? Number(ratingRaw) || null : null;

  return {
    fixtureId: fixture.fixture.id,
    date: fixture.fixture.date,
    kickoffUnix: fixture.fixture.timestamp || Math.floor(new Date(fixture.fixture.date).getTime() / 1000),
    leagueId: fixture.league.id,
    leagueName: fixture.league.name,
    season: fixture.league.season,
    round: fixture.league.round || null,
    teamId,
    teamName: teamBlock.team.name,
    opponentId: opponent.id,
    opponentName: opponent.name,
    opponentLogoUrl: opponent.logo || null,
    venue: isHome ? 'HOME' : 'AWAY',
    goalsFor,
    goalsAgainst,
    scoreline,
    result,
    position: block?.games?.position ?? null,
    minutes,
    stats,
    rating,
  };
}

async function warmOneFixture(params: {
  fixture: AfFixture;
  league: SoccerClubLeague;
  season: number;
  includeTeamStats: boolean;
  rosterAccumulator: Map<string, SoccerAfRosterPlayer>;
}): Promise<{ playersTouched: number }> {
  const { fixture, league, season, includeTeamStats, rosterAccumulator } = params;
  const teams = await afLoadFixturePlayers(fixture.fixture.id);
  let playersTouched = 0;

  for (const teamBlock of teams) {
    for (const playerRow of teamBlock.players || []) {
      const playerId = String(playerRow.player?.id || '').trim();
      if (!playerId) continue;
      const game = buildGameLogFromFixturePlayer(fixture, teamBlock, playerRow);
      if (!game) continue;
      await mergeSoccerAfPlayerLogs(playerId, playerRow.player.name, playerRow.player.photo || null, [game]);
      playersTouched += 1;

      const existing = rosterAccumulator.get(playerId);
      if (existing) {
        existing.matchCount += 1;
        existing.teamId = teamBlock.team.id;
        existing.teamName = teamBlock.team.name;
        existing.teamLogo = teamBlock.team.logo || existing.teamLogo;
        existing.photo = playerRow.player.photo || existing.photo;
        existing.position = game.position || existing.position;
      } else {
        rosterAccumulator.set(playerId, {
          playerId,
          name: playerRow.player.name,
          teamId: teamBlock.team.id,
          teamName: teamBlock.team.name,
          teamLogo: teamBlock.team.logo || null,
          number: null,
          position: game.position,
          photo: playerRow.player.photo || null,
          matchCount: 1,
        });
      }
    }
  }

  if (includeTeamStats) {
    try {
      const teamStats = await afLoadFixtureStatistics(fixture.fixture.id);
      for (const row of teamStats) {
        await writeSoccerAfTeamFixtureStats({
          fixtureId: fixture.fixture.id,
          leagueId: league.leagueId,
          season,
          teamId: row.team.id,
          stats: mapAfTeamStatRows(row.statistics || []),
          fetchedAt: new Date().toISOString(),
        });
      }
    } catch {
      // Team stats are optional; player logs are the primary path.
    }
  }

  return { playersTouched };
}

async function ensureTeamsCache(league: SoccerClubLeague, season: number): Promise<SoccerAfTeamRow[]> {
  const cached = await readSoccerAfTeams(league.leagueId, season);
  if (cached?.teams?.length) return cached.teams;
  const rows = await afLoadTeams(league.leagueId, season);
  const teams: SoccerAfTeamRow[] = rows.map((r) => ({
    teamId: r.team.id,
    name: r.team.name,
    logo: r.team.logo || null,
    country: r.team.country || league.country,
  }));
  await writeSoccerAfTeams({
    fetchedAt: new Date().toISOString(),
    leagueId: league.leagueId,
    season,
    teams,
  });
  return teams;
}

async function refreshRosterFromSquads(
  league: SoccerClubLeague,
  season: number,
  teams: SoccerAfTeamRow[],
  rosterAccumulator: Map<string, SoccerAfRosterPlayer>
): Promise<void> {
  for (const team of teams) {
    try {
      const squad = await afLoadSquad(team.teamId, season);
      if (!squad?.players?.length) continue;
      for (const p of squad.players) {
        const playerId = String(p.id || '').trim();
        if (!playerId) continue;
        const existing = rosterAccumulator.get(playerId);
        if (existing) {
          existing.number = p.number ?? existing.number;
          existing.position = p.position || existing.position;
          existing.photo = p.photo || existing.photo;
          existing.teamId = team.teamId;
          existing.teamName = team.name;
          existing.teamLogo = team.logo;
          existing.name = p.name || existing.name;
        } else {
          rosterAccumulator.set(playerId, {
            playerId,
            name: p.name,
            teamId: team.teamId,
            teamName: team.name,
            teamLogo: team.logo,
            number: p.number,
            position: p.position,
            photo: p.photo,
            matchCount: 0,
          });
        }
      }
    } catch {
      // continue other teams
    }
  }

  const existingRoster = await readSoccerAfRoster(league.leagueId, season);
  if (existingRoster?.players?.length) {
    for (const p of existingRoster.players) {
      const cur = rosterAccumulator.get(p.playerId);
      if (!cur) {
        rosterAccumulator.set(p.playerId, p);
        continue;
      }
      cur.matchCount = Math.max(cur.matchCount, p.matchCount);
      cur.number = cur.number ?? p.number;
      cur.position = cur.position || p.position;
      cur.photo = cur.photo || p.photo;
    }
  }

  await writeSoccerAfRoster({
    fetchedAt: new Date().toISOString(),
    leagueId: league.leagueId,
    season,
    players: [...rosterAccumulator.values()].sort((a, b) => b.matchCount - a.matchCount || a.name.localeCompare(b.name)),
  });
}

async function refreshNextGamesForTeams(teams: SoccerAfTeamRow[], maxRequests: number): Promise<void> {
  for (const team of teams) {
    if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) return;
    try {
      const fixtures = await afLoadTeamNextFixtures(team.teamId, 3);
      const next = fixtures[0] ?? null;
      await writeSoccerAfNextGame({
        fetchedAt: new Date().toISOString(),
        teamId: team.teamId,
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
      });
    } catch {
      // ignore per-team next-game failures
    }
  }
}

async function refreshLeagueInjuries(league: SoccerClubLeague, season: number): Promise<void> {
  try {
    const rows = await afLoadInjuries({ league: league.leagueId, season });
    await writeSoccerAfInjuries({
      fetchedAt: new Date().toISOString(),
      leagueId: league.leagueId,
      season,
      injuries: rows.map((r) => ({
        playerId: String(r.player.id),
        playerName: r.player.name,
        teamId: r.team.id,
        teamName: r.team.name,
        type: r.player.type,
        reason: r.player.reason,
      })),
    });
  } catch {
    // optional
  }
}

export async function warmSoccerAfClubCache(options: SoccerAfWarmOptions = {}): Promise<SoccerAfWarmResult> {
  const started = Date.now();
  resetApiFootballRequestCount();
  const scope = String(options.scope || 'big5').trim() || 'big5';
  const season = options.season && Number.isFinite(options.season) ? options.season : currentSoccerClubSeasonYear();
  const maxFixtures = Math.max(1, Math.min(400, options.maxFixtures ?? 40));
  const maxRequests = Math.max(0, options.maxRequests ?? 700);
  const includeTeamStats = options.includeTeamStats !== false;
  const refreshRoster = options.refreshRoster !== false;
  const refreshNextGames = options.refreshNextGames !== false;
  const refreshInjuries = options.refreshInjuries === true;

  const leagues = resolveSoccerClubWarmLeagues(scope);
  const results: SoccerAfWarmLeagueResult[] = [];
  let fixturesBudget = maxFixtures;

  for (const league of leagues) {
    const leagueResult: SoccerAfWarmLeagueResult = {
      leagueId: league.leagueId,
      key: league.key,
      name: league.name,
      season,
      finishedFixtures: 0,
      alreadyWarmed: 0,
      warmedThisRun: 0,
      playersTouched: 0,
      skippedQuota: false,
    };

    if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) {
      leagueResult.skippedQuota = true;
      results.push(leagueResult);
      continue;
    }
    if (fixturesBudget <= 0) {
      leagueResult.skippedQuota = true;
      results.push(leagueResult);
      continue;
    }

    try {
      const teams = await ensureTeamsCache(league, season);
      const warmed = (await readSoccerAfWarmedFixtures(league.leagueId, season)) ?? {
        fetchedAt: new Date().toISOString(),
        leagueId: league.leagueId,
        season,
        fixtureIds: [],
      };
      const warmedSet = new Set(warmed.fixtureIds);
      leagueResult.alreadyWarmed = warmedSet.size;

      const fixtures = await afLoadFixtures(league.leagueId, season);
      const finished = fixtures
        .filter((f) => isFinishedAfStatus(f.fixture.status.short))
        .sort((a, b) => (a.fixture.timestamp || 0) - (b.fixture.timestamp || 0));
      leagueResult.finishedFixtures = finished.length;

      const pending = finished.filter((f) => !warmedSet.has(f.fixture.id));
      const rosterAccumulator = new Map<string, SoccerAfRosterPlayer>();
      const existingRoster = await readSoccerAfRoster(league.leagueId, season);
      if (existingRoster?.players) {
        for (const p of existingRoster.players) rosterAccumulator.set(p.playerId, { ...p });
      }

      for (const fixture of pending) {
        if (fixturesBudget <= 0) {
          leagueResult.skippedQuota = true;
          break;
        }
        if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) {
          leagueResult.skippedQuota = true;
          break;
        }
        const { playersTouched } = await warmOneFixture({
          fixture,
          league,
          season,
          includeTeamStats,
          rosterAccumulator,
        });
        warmedSet.add(fixture.fixture.id);
        fixturesBudget -= 1;
        leagueResult.warmedThisRun += 1;
        leagueResult.playersTouched += playersTouched;
      }

      await writeSoccerAfWarmedFixtures({
        fetchedAt: new Date().toISOString(),
        leagueId: league.leagueId,
        season,
        fixtureIds: [...warmedSet],
      });

      if (refreshRoster) {
        await refreshRosterFromSquads(league, season, teams, rosterAccumulator);
      } else if (rosterAccumulator.size > 0) {
        await writeSoccerAfRoster({
          fetchedAt: new Date().toISOString(),
          leagueId: league.leagueId,
          season,
          players: [...rosterAccumulator.values()].sort(
            (a, b) => b.matchCount - a.matchCount || a.name.localeCompare(b.name)
          ),
        });
      }

      if (refreshNextGames) {
        await refreshNextGamesForTeams(teams, maxRequests);
      }
      if (refreshInjuries) {
        await refreshLeagueInjuries(league, season);
      }
    } catch (err) {
      leagueResult.error = err instanceof Error ? err.message : String(err);
    }

    results.push(leagueResult);
  }

  return {
    ok: results.every((r) => !r.error),
    season,
    scope,
    requestCount: getApiFootballRequestCount(),
    leagues: results,
    elapsedMs: Date.now() - started,
  };
}
