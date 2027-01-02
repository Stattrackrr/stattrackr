/**
 * Incremental warm of API-Football club soccer into soccer:af:v1:* Redis cache.
 * Default scope = all domestics in SOCCER_CLUB_LEAGUES; pass scope=big5 to limit.
 */

import sharedCache from '@/lib/sharedCache';
import {
  afLoadFixturePlayers,
  afLoadFixtures,
  afLoadFixtureStatistics,
  afLoadHeadToHead,
  afLoadInjuries,
  afLoadSquad,
  afLoadStandings,
  afLoadTeamNextFixtures,
  afLoadTeams,
  getApiFootballRequestCount,
  isFinishedAfStatus,
  resetApiFootballRequestCount,
  type AfFixture,
  type AfFixturePlayersTeam,
} from '@/lib/soccer/apiFootball';
import {
  getSoccerDomesticTeamIndex,
  resolveDomesticLeagueIdForTeam,
} from '@/lib/soccer/clubDomesticResolve';
import {
  mergeSoccerAfPlayerLogs,
  mergeSoccerAfTeamResult,
  readSoccerAfFixtureLineups,
  readSoccerAfNextGameMany,
  readSoccerAfRoster,
  readSoccerAfTeamResults,
  readSoccerAfTeamResultsMany,
  readSoccerAfTeams,
  readSoccerAfWarmedFixtures,
  soccerAfTeamFixtureStatsKey,
  writeSoccerAfInjuries,
  writeSoccerAfNextGame,
  writeSoccerAfRoster,
  writeSoccerAfStandings,
  writeSoccerAfTeamFixtureStats,
  writeSoccerAfTeams,
  writeSoccerAfWarmedFixtures,
} from '@/lib/soccer/clubCache';
import { flattenAfStandings, mapAfStandingsToRows } from '@/lib/soccer/standingsMap';
import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  resolveSoccerCupWarmCompetitions,
  soccerAllWarmDomestics,
  soccerClubChartHistoryYears,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
  soccerCupById,
  type SoccerClubLeague,
  type SoccerCupCompetition,
} from '@/lib/soccer/clubLeagues';
import { mapAfPlayerBlockToCatalogStats, mapAfTeamStatRows } from '@/lib/soccer/clubStatMap';
import type {
  SoccerAfFixtureTeamStats,
  SoccerAfPlayerGameLog,
  SoccerAfRosterPlayer,
  SoccerAfTeamResultMatch,
  SoccerAfTeamRow,
} from '@/lib/soccer/clubTypes';
import { preferFullSoccerPlayerName } from '@/lib/soccer/playerDisplayName';
import {
  mapLineupSlotsToDetailedRoles,
  preferDetailedSoccerPosition,
} from '@/lib/soccer/formationRoleMap';
import { readSoccerOddsNetBoard } from '@/lib/soccer/oddsNetCache';
import { resolveSoccerTeamIdByName } from '@/lib/soccer/teamNameMatch';
import {
  fixtureIsDue,
  isPastDeadline,
  markSquadsFresh,
  MAX_SQUAD_LEAGUES_PER_RUN,
  nextGameIsDue,
  readEmptyFixtures,
  squadsAreFresh,
  writeEmptyFixtures,
} from '@/lib/soccer/warmPacing';

export type SoccerAfWarmOptions = {
  /** big5 | all | domestics | league key | league id */
  scope?: string | null;
  /** Single season override (ignored when `seasons` / `yearsBack` set). */
  season?: number | null;
  /** Explicit season years to warm (newest or oldest order preserved). */
  seasons?: number[] | null;
  /**
   * Warm this many seasons ending at current (e.g. 3 → current, current-1, current-2).
   * Used for chart history backfill across all 11 domestic dashboards.
   */
  yearsBack?: number | null;
  /** Max finished fixtures to ingest this run (Pro quota pacing). */
  maxFixtures?: number;
  /** Also refresh teams + squads into roster cache. */
  refreshRoster?: boolean;
  /** Refresh next fixtures for warmed teams. */
  refreshNextGames?: boolean;
  /** Refresh injuries for warmed leagues. */
  refreshInjuries?: boolean;
  /** Refresh league table / standings for warmed leagues. */
  refreshStandings?: boolean;
  /** Include team /fixtures/statistics when warming a fixture. */
  includeTeamStats?: boolean;
  /** Hard stop when API request count hits this (0 = no cap). */
  maxRequests?: number;
  /**
   * Full per-league fixture budget (no fair-share starve). Pair with resetWarmed
   * to rebuild thin player logs after concurrent warm races.
   */
  force?: boolean;
  /** Clear the warmed-fixture set for each league×season before ingesting. */
  resetWarmed?: boolean;
  /** Epoch ms after which no new league or fixture is started. */
  deadlineAt?: number | null;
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
  /** Primary / newest season in this run. */
  season: number;
  seasons: number[];
  scope: string;
  requestCount: number;
  leagues: SoccerAfWarmLeagueResult[];
  elapsedMs: number;
};

function resolveWarmSeasons(options: SoccerAfWarmOptions): number[] {
  if (Array.isArray(options.seasons) && options.seasons.length) {
    const years = options.seasons
      .map((y) => Number(y))
      .filter((y) => Number.isFinite(y) && y >= 2015 && y <= 2100);
    return [...new Set(years)];
  }
  if (options.yearsBack != null && Number.isFinite(options.yearsBack) && options.yearsBack > 0) {
    const n = Math.min(6, Math.max(1, Math.floor(options.yearsBack)));
    const current = currentSoccerClubSeasonYear();
    return Array.from({ length: n }, (_, i) => current - i);
  }
  if (options.season != null && Number.isFinite(options.season)) {
    return [Number(options.season)];
  }
  return [currentSoccerClubSeasonYear()];
}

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
  /** Cups merge player logs + team results only — never write a cup roster. */
  updateRoster?: boolean;
}): Promise<{ playersTouched: number; playerRows: number }> {
  const {
    fixture,
    league,
    season,
    includeTeamStats,
    rosterAccumulator,
    updateRoster = true,
  } = params;
  const teams = await afLoadFixturePlayers(fixture.fixture.id);
  const playerRows = teams.reduce((sum, block) => sum + (block.players?.length ?? 0), 0);
  let playersTouched = 0;

  // Prefer detailed roles from cached formation+grid lineups when available.
  const lineupCache = await readSoccerAfFixtureLineups(fixture.fixture.id);
  const detailedByPlayer = new Map<string, string>();
  for (const side of [lineupCache?.home, lineupCache?.away]) {
    if (!side?.starters?.length) continue;
    const mapped = mapLineupSlotsToDetailedRoles({
      formation: side.formation,
      starters: side.starters.map((s) => ({
        playerId: s.playerId,
        name: s.name,
        pos: s.position,
        grid: s.grid,
      })),
    });
    for (const [id, role] of mapped.entries()) detailedByPlayer.set(id, role);
  }

  for (const teamBlock of teams) {
    for (const playerRow of teamBlock.players || []) {
      const playerId = String(playerRow.player?.id || '').trim();
      if (!playerId) continue;
      const game = buildGameLogFromFixturePlayer(fixture, teamBlock, playerRow);
      if (!game) continue;
      const detailed = detailedByPlayer.get(playerId);
      if (detailed) {
        game.position = preferDetailedSoccerPosition(detailed, game.position) || game.position;
      }
      await mergeSoccerAfPlayerLogs(playerId, playerRow.player.name, playerRow.player.photo || null, [game]);
      playersTouched += 1;

      if (!updateRoster) continue;

      const existing = rosterAccumulator.get(playerId);
      if (existing) {
        existing.matchCount += 1;
        existing.teamId = teamBlock.team.id;
        existing.teamName = teamBlock.team.name;
        existing.teamLogo = teamBlock.team.logo || existing.teamLogo;
        existing.photo = playerRow.player.photo || existing.photo;
        existing.position =
          preferDetailedSoccerPosition(game.position, existing.position) ||
          game.position ||
          existing.position;
        existing.name =
          preferFullSoccerPlayerName(existing.name, playerRow.player.name) ||
          playerRow.player.name ||
          existing.name;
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

  let homeStats: Record<string, number | null> = {};
  let awayStats: Record<string, number | null> = {};

  if (includeTeamStats) {
    try {
      const teamStats = await afLoadFixtureStatistics(fixture.fixture.id);
      for (const row of teamStats) {
        const mapped = mapAfTeamStatRows(row.statistics || []);
        await writeSoccerAfTeamFixtureStats({
          fixtureId: fixture.fixture.id,
          leagueId: league.leagueId,
          season,
          teamId: row.team.id,
          stats: mapped,
          fetchedAt: new Date().toISOString(),
        });
        if (row.team.id === fixture.teams.home.id) homeStats = mapped;
        if (row.team.id === fixture.teams.away.id) awayStats = mapped;
      }
    } catch {
      // Team stats are optional; player logs are the primary path.
    }
  }

  const teamResult: SoccerAfTeamResultMatch = {
    fixtureId: fixture.fixture.id,
    date: fixture.fixture.date,
    kickoffUnix: fixture.fixture.timestamp || Math.floor(new Date(fixture.fixture.date).getTime() / 1000),
    leagueId: fixture.league.id,
    leagueName: fixture.league.name,
    season: fixture.league.season,
    round: fixture.league.round || null,
    home: {
      id: fixture.teams.home.id,
      name: fixture.teams.home.name,
      logo: fixture.teams.home.logo || null,
      score: fixture.goals.home,
    },
    away: {
      id: fixture.teams.away.id,
      name: fixture.teams.away.name,
      logo: fixture.teams.away.logo || null,
      score: fixture.goals.away,
    },
    homeStats,
    awayStats,
  };
  await mergeSoccerAfTeamResult(fixture.teams.home.id, teamResult);
  await mergeSoccerAfTeamResult(fixture.teams.away.id, teamResult);

  return { playersTouched, playerRows };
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

/** Two requests at a time stays well inside the API-Football per-minute limit. */
function inPairs<T>(items: T[]): T[][] {
  const pairs: T[][] = [];
  for (let i = 0; i < items.length; i += 2) pairs.push(items.slice(i, i + 2));
  return pairs;
}

async function refreshRosterFromSquads(
  league: SoccerClubLeague,
  season: number,
  teams: SoccerAfTeamRow[],
  rosterAccumulator: Map<string, SoccerAfRosterPlayer>
): Promise<void> {
  let failed = 0;
  for (const pair of inPairs(teams)) {
    const squads = await Promise.allSettled(pair.map((team) => afLoadSquad(team.teamId, season)));
    // Applied in team order: a player listed by two clubs keeps the last one, as before.
    for (const [i, loaded] of squads.entries()) {
      const team = pair[i];
      if (loaded.status === 'rejected') {
        failed += 1;
        continue;
      }
      for (const p of loaded.value?.players ?? []) {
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
          existing.name = preferFullSoccerPlayerName(existing.name, p.name) || p.name || existing.name;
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
    }
  }
  // A failed team is retried on the next run instead of waiting out the freshness window.
  if (!failed) await markSquadsFresh(league.leagueId, season);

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
      cur.name = preferFullSoccerPlayerName(cur.name, p.name) || cur.name || p.name;
    }
  }

  await writeSoccerAfRoster({
    fetchedAt: new Date().toISOString(),
    leagueId: league.leagueId,
    season,
    players: [...rosterAccumulator.values()].sort((a, b) => b.matchCount - a.matchCount || a.name.localeCompare(b.name)),
  });
}

async function refreshNextGamesForTeams(
  teams: SoccerAfTeamRow[],
  maxRequests: number,
  deadlineAt?: number | null
): Promise<void> {
  const saved = await readSoccerAfNextGameMany(teams.map((team) => team.teamId));
  const due = teams.filter((team, i) => nextGameIsDue(team.teamId, saved[i]));
  for (const pair of inPairs(due)) {
    if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) return;
    if (isPastDeadline(deadlineAt)) return;
    await Promise.all(pair.map((team) => refreshNextGame(team)));
  }
}

async function refreshNextGame(team: SoccerAfTeamRow): Promise<void> {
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

async function refreshLeagueStandings(league: SoccerClubLeague, season: number): Promise<void> {
  try {
    const blocks = await afLoadStandings(league.leagueId, season);
    const block = blocks[0];
    const flat = flattenAfStandings(block?.league?.standings ?? []);
    await writeSoccerAfStandings({
      fetchedAt: new Date().toISOString(),
      leagueId: league.leagueId,
      leagueName: block?.league?.name || league.name,
      season,
      seasonLabel: `${season}/${String(season + 1).slice(-2)}`,
      teams: mapAfStandingsToRows(flat),
    });
  } catch {
    // optional
  }
}

export async function warmSoccerAfClubCache(options: SoccerAfWarmOptions = {}): Promise<SoccerAfWarmResult> {
  const started = Date.now();
  resetApiFootballRequestCount();
  const scope = String(options.scope || 'all').trim() || 'all';
  const seasons = resolveWarmSeasons(options);
  const currentSeason = currentSoccerClubSeasonYear();
  const primarySeason = seasons[0] ?? currentSeason;
  const maxFixtures = Math.max(1, Math.min(500, options.maxFixtures ?? 120));
  const maxRequests = Math.max(0, options.maxRequests ?? 700);
  const includeTeamStats = options.includeTeamStats !== false;
  const refreshRoster = options.refreshRoster !== false;
  const refreshNextGames = options.refreshNextGames !== false;
  const refreshInjuries = options.refreshInjuries !== false;
  const refreshStandings = options.refreshStandings !== false;
  const force = options.force === true;
  const resetWarmed = options.resetWarmed === true;

  const leagues = resolveSoccerClubWarmLeagues(scope);
  // Fair share across (league × season) so Prem / current season cannot starve the rest.
  // Force: full maxFixtures per slot so history refill isn't capped at ~40/league.
  const slotCount = Math.max(1, leagues.length * seasons.length);
  const perSlotCap = force
    ? maxFixtures
    : Math.max(1, Math.ceil(maxFixtures / slotCount));
  const results: SoccerAfWarmLeagueResult[] = [];
  let fixturesBudget = force ? maxFixtures * slotCount : maxFixtures;
  let squadLeagues = 0;
  const seasonOrder = [...seasons].sort((a, b) => b - a);

  type WarmSlot = { league: SoccerClubLeague; season: number; warmedCount: number; checkedAt: number };
  const warmSlots: WarmSlot[] = [];
  for (const season of seasons) {
    for (const league of leagues) {
      const warmed = await readSoccerAfWarmedFixtures(league.leagueId, season);
      warmSlots.push({
        league,
        season,
        warmedCount: warmed?.fixtureIds?.length ?? 0,
        checkedAt: Date.parse(String(warmed?.fetchedAt ?? '')) || 0,
      });
    }
  }
  // Longest-unchecked, then least-filled slots first; among ties prefer current season, then other recent seasons.
  // Force: newest season first, then league order — refill chart history deterministically.
  warmSlots.sort((a, b) => {
    if (force) {
      if (a.season !== b.season) return b.season - a.season;
      return a.league.key.localeCompare(b.league.key);
    }
    // Longest-unchecked first, so a run that hits its deadline never skips the same slots twice.
    if (a.checkedAt !== b.checkedAt) return a.checkedAt - b.checkedAt;
    if (a.warmedCount !== b.warmedCount) return a.warmedCount - b.warmedCount;
    const aCurrent = a.season === currentSeason ? 0 : 1;
    const bCurrent = b.season === currentSeason ? 0 : 1;
    if (aCurrent !== bCurrent) return aCurrent - bCurrent;
    return b.season - a.season;
  });

  for (const { league, season } of warmSlots) {
    const isCurrentSeason = season === currentSeason;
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
    if (fixturesBudget <= 0 || isPastDeadline(options.deadlineAt)) {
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
      const warmedSet = new Set(resetWarmed ? [] : warmed.fixtureIds);
      if (resetWarmed) {
        await writeSoccerAfWarmedFixtures({
          fetchedAt: new Date().toISOString(),
          leagueId: league.leagueId,
          season,
          fixtureIds: [],
        });
      }
      leagueResult.alreadyWarmed = warmedSet.size;

      const fixtures = await afLoadFixtures(league.leagueId, season);
      // Newest first: L5/L10/season form + upcoming H2H need recent games, not early rounds.
      const finished = fixtures
        .filter((f) => isFinishedAfStatus(f.fixture.status.short))
        .sort((a, b) => (b.fixture.timestamp || 0) - (a.fixture.timestamp || 0));
      leagueResult.finishedFixtures = finished.length;

      // Always walk un-warmed fixtures (after optional reset). Never re-loop the same
      // newest slice forever — that left every player stuck at ~20 games.
      const empty = resetWarmed ? {} : await readEmptyFixtures(league.leagueId, season);
      const pending = finished.filter(
        (f) => !warmedSet.has(f.fixture.id) && fixtureIsDue(f.fixture, empty)
      );
      const rosterAccumulator = new Map<string, SoccerAfRosterPlayer>();
      const existingRoster = await readSoccerAfRoster(league.leagueId, season);
      if (existingRoster?.players) {
        for (const p of existingRoster.players) rosterAccumulator.set(p.playerId, { ...p });
      }

      const leagueBudget = Math.min(perSlotCap, fixturesBudget);
      let foundEmpty = false;
      for (const fixture of pending) {
        if (leagueResult.warmedThisRun >= leagueBudget) {
          if (pending.length > leagueResult.warmedThisRun) leagueResult.skippedQuota = true;
          break;
        }
        if (fixturesBudget <= 0 || isPastDeadline(options.deadlineAt)) {
          leagueResult.skippedQuota = true;
          break;
        }
        if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) {
          leagueResult.skippedQuota = true;
          break;
        }
        const { playersTouched, playerRows } = await warmOneFixture({
          fixture,
          league,
          season,
          includeTeamStats,
          rosterAccumulator,
        });
        // Empty /fixtures/players (quota blip) must not permanently skip the fixture.
        if (playerRows > 0) {
          warmedSet.add(fixture.fixture.id);
          delete empty[fixture.fixture.id];
        } else {
          empty[fixture.fixture.id] = Date.now();
          foundEmpty = true;
        }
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
      if (foundEmpty) await writeEmptyFixtures(league.leagueId, season, empty);

      // Roster / next-game / injuries are live concerns — current season only.
      const squadsDue =
        isCurrentSeason &&
        refreshRoster &&
        squadLeagues < MAX_SQUAD_LEAGUES_PER_RUN &&
        !isPastDeadline(options.deadlineAt) &&
        !(await squadsAreFresh(league.leagueId, season));
      if (squadsDue) {
        squadLeagues += 1;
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

      if (isCurrentSeason && refreshNextGames) {
        await refreshNextGamesForTeams(teams, maxRequests, options.deadlineAt);
      }
      if (isCurrentSeason && refreshInjuries) {
        await refreshLeagueInjuries(league, season);
      }
      if (refreshStandings) {
        await refreshLeagueStandings(league, season);
      }
    } catch (err) {
      leagueResult.error = err instanceof Error ? err.message : String(err);
    }

    results.push(leagueResult);
  }

  return {
    ok: results.every((r) => !r.error),
    season: primarySeason,
    seasons: seasonOrder,
    scope,
    requestCount: getApiFootballRequestCount(),
    leagues: results,
    elapsedMs: Date.now() - started,
  };
}

/** Convenience: warm all 11 domestics × chart history years (chips away each cron/run). */
export async function warmSoccerAfChartHistory(
  options: Omit<SoccerAfWarmOptions, 'yearsBack' | 'seasons' | 'season'> = {}
): Promise<SoccerAfWarmResult> {
  return warmSoccerAfClubCache({
    ...options,
    scope: options.scope || 'all',
    yearsBack: soccerClubChartHistoryYears().length,
  });
}

export type SoccerAfCupWarmOptions = {
  /** all | uefa | domestic-cups | cup key | cup id */
  scope?: string | null;
  seasons?: number[] | null;
  season?: number | null;
  yearsBack?: number | null;
  maxFixtures?: number;
  maxRequests?: number;
  includeTeamStats?: boolean;
  force?: boolean;
  resetWarmed?: boolean;
  deadlineAt?: number | null;
};

/**
 * Warm cup / UEFA fixtures into the same player-log keys as domestics (dedupe by fixtureId).
 * Only fixtures that touch a warmed product/feeder club are ingested — no cup DVP/roster.
 */
export async function warmSoccerAfCupCache(
  options: SoccerAfCupWarmOptions = {}
): Promise<SoccerAfWarmResult> {
  const started = Date.now();
  resetApiFootballRequestCount();
  const scope = String(options.scope || 'all').trim() || 'all';
  const seasons = resolveWarmSeasons(options);
  const currentSeason = currentSoccerClubSeasonYear();
  const primarySeason = seasons[0] ?? currentSeason;
  const maxFixtures = Math.max(1, Math.min(500, options.maxFixtures ?? 80));
  const maxRequests = Math.max(0, options.maxRequests ?? 400);
  const includeTeamStats = options.includeTeamStats !== false;
  const force = options.force === true;
  const resetWarmed = options.resetWarmed === true;
  const cups = resolveSoccerCupWarmCompetitions(scope);

  const coveredTeamIds = new Set<number>();
  for (const season of seasons) {
    for (const league of soccerAllWarmDomestics()) {
      const teams = await readSoccerAfTeams(league.leagueId, season);
      for (const team of teams?.teams ?? []) {
        const id = Number(team.teamId);
        if (Number.isFinite(id) && id > 0) coveredTeamIds.add(id);
      }
    }
  }

  const slotCount = Math.max(1, cups.length * seasons.length);
  const perSlotCap = force ? maxFixtures : Math.max(1, Math.ceil(maxFixtures / slotCount));
  let fixturesBudget = force ? maxFixtures * slotCount : maxFixtures;
  const results: SoccerAfWarmLeagueResult[] = [];
  const seasonOrder = [...seasons].sort((a, b) => b - a);

  type CupSlot = { cup: SoccerCupCompetition; season: number; warmedCount: number; checkedAt: number };
  const slots: CupSlot[] = [];
  for (const season of seasons) {
    for (const cup of cups) {
      const warmed = await readSoccerAfWarmedFixtures(cup.leagueId, season);
      slots.push({
        cup,
        season,
        warmedCount: warmed?.fixtureIds?.length ?? 0,
        checkedAt: Date.parse(String(warmed?.fetchedAt ?? '')) || 0,
      });
    }
  }
  slots.sort((a, b) => {
    if (force) {
      if (a.season !== b.season) return b.season - a.season;
      return a.cup.key.localeCompare(b.cup.key);
    }
    // Longest-unchecked first, so a run that hits its deadline never skips the same slots twice.
    if (a.checkedAt !== b.checkedAt) return a.checkedAt - b.checkedAt;
    if (a.warmedCount !== b.warmedCount) return a.warmedCount - b.warmedCount;
    // Prefer UEFA before domestic cups when equally empty.
    if (a.cup.kind !== b.cup.kind) return a.cup.kind === 'uefa' ? -1 : 1;
    return b.season - a.season;
  });

  for (const { cup, season } of slots) {
    const leagueResult: SoccerAfWarmLeagueResult = {
      leagueId: cup.leagueId,
      key: cup.key,
      name: cup.name,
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
    if (fixturesBudget <= 0 || isPastDeadline(options.deadlineAt)) {
      leagueResult.skippedQuota = true;
      results.push(leagueResult);
      continue;
    }

    // Synthetic league row so warmOneFixture can write teamstats under the cup id.
    const cupAsLeague: SoccerClubLeague = {
      key: cup.key,
      leagueId: cup.leagueId,
      name: cup.name,
      country: cup.country,
      big5: false,
      domestic: false,
    };

    try {
      const warmed = (await readSoccerAfWarmedFixtures(cup.leagueId, season)) ?? {
        fetchedAt: new Date().toISOString(),
        leagueId: cup.leagueId,
        season,
        fixtureIds: [],
      };
      const warmedSet = new Set(resetWarmed ? [] : warmed.fixtureIds);
      if (resetWarmed) {
        await writeSoccerAfWarmedFixtures({
          fetchedAt: new Date().toISOString(),
          leagueId: cup.leagueId,
          season,
          fixtureIds: [],
        });
      }
      leagueResult.alreadyWarmed = warmedSet.size;

      const fixtures = await afLoadFixtures(cup.leagueId, season);
      const finished = fixtures
        .filter((f) => isFinishedAfStatus(f.fixture.status.short))
        .filter(
          (f) =>
            coveredTeamIds.has(f.teams.home.id) || coveredTeamIds.has(f.teams.away.id)
        )
        .sort((a, b) => (b.fixture.timestamp || 0) - (a.fixture.timestamp || 0));
      leagueResult.finishedFixtures = finished.length;

      const empty = resetWarmed ? {} : await readEmptyFixtures(cup.leagueId, season);
      const pending = finished.filter(
        (f) => !warmedSet.has(f.fixture.id) && fixtureIsDue(f.fixture, empty)
      );
      const rosterAccumulator = new Map<string, SoccerAfRosterPlayer>();
      const leagueBudget = Math.min(perSlotCap, fixturesBudget);
      let foundEmpty = false;

      for (const fixture of pending) {
        if (leagueResult.warmedThisRun >= leagueBudget) {
          if (pending.length > leagueResult.warmedThisRun) leagueResult.skippedQuota = true;
          break;
        }
        if (fixturesBudget <= 0 || isPastDeadline(options.deadlineAt)) {
          leagueResult.skippedQuota = true;
          break;
        }
        if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) {
          leagueResult.skippedQuota = true;
          break;
        }
        const { playersTouched, playerRows } = await warmOneFixture({
          fixture,
          league: cupAsLeague,
          season,
          includeTeamStats,
          rosterAccumulator,
          updateRoster: false,
        });
        if (playerRows > 0) {
          warmedSet.add(fixture.fixture.id);
          delete empty[fixture.fixture.id];
        } else {
          empty[fixture.fixture.id] = Date.now();
          foundEmpty = true;
        }
        fixturesBudget -= 1;
        leagueResult.warmedThisRun += 1;
        leagueResult.playersTouched += playersTouched;
      }

      await writeSoccerAfWarmedFixtures({
        fetchedAt: new Date().toISOString(),
        leagueId: cup.leagueId,
        season,
        fixtureIds: [...warmedSet],
      });
      if (foundEmpty) await writeEmptyFixtures(cup.leagueId, season, empty);
    } catch (err) {
      leagueResult.error = err instanceof Error ? err.message : String(err);
    }

    results.push(leagueResult);
  }

  return {
    ok: results.every((r) => !r.error),
    season: primarySeason,
    seasons: seasonOrder,
    scope: `cups:${scope}`,
    requestCount: getApiFootballRequestCount(),
    leagues: results,
    elapsedMs: Date.now() - started,
  };
}

function teamResultHasStats(matches: SoccerAfTeamResultMatch[], teamId: number, fixtureId: number) {
  const match = matches.find((m) => m.fixtureId === fixtureId);
  if (!match) return false;
  const stats = match.home.id === teamId ? match.homeStats : match.awayStats;
  return Object.keys(stats || {}).length > 0;
}

export type SoccerTeamStatsBackfillResult = {
  ok: boolean;
  scope: string;
  seasons: number[];
  requestCount: number;
  backfilled: number;
  skippedOk: number;
  failed: number;
  byLeague: Array<{
    key: string;
    season: number;
    checked: number;
    backfilled: number;
    failed: number;
  }>;
  elapsedMs: number;
};

export type SoccerTeamResultsReconcileResult = {
  ok: boolean;
  scope: string;
  seasons: number[];
  checked: number;
  repaired: number;
  alreadyOk: number;
  missingStats: number;
  elapsedMs: number;
  byLeague: Array<{
    key: string;
    season: number;
    checked: number;
    repaired: number;
    alreadyOk: number;
    missingStats: number;
  }>;
};

function matchHasTeamStats(match: SoccerAfTeamResultMatch | null | undefined): boolean {
  if (!match) return false;
  return (
    Object.keys(match.homeStats || {}).length > 0 || Object.keys(match.awayStats || {}).length > 0
  );
}

const RECONCILE_BATCH_SIZE = 20;
type ReconcileResults = Map<number, SoccerAfTeamResultMatch[]>;
type ReconcileStats = Map<string, SoccerAfFixtureTeamStats['stats']>;

function bothResultsHaveStats(results: ReconcileResults, { fixture, teams }: AfFixture): boolean {
  return [teams.home.id, teams.away.id].every((id) =>
    matchHasTeamStats(results.get(id)?.find((m) => m.fixtureId === fixture.id))
  );
}

async function loadReconcileStats(stats: ReconcileStats, keys: string[]) {
  const missing = [...new Set(keys)].filter((key) => !stats.has(key));
  if (!missing.length) return;
  const rows = await sharedCache.getJSONMany<SoccerAfFixtureTeamStats>(missing);
  missing.forEach((key, i) => stats.set(key, rows[i]?.stats ?? {}));
}

async function prefetchTeamResults(batch: AfFixture[], results: ReconcileResults) {
  const teams = new Set(batch.flatMap((f) => [f.teams.home.id, f.teams.away.id]));
  const ids = [...teams].filter((id) => !results.has(id));
  if (ids.length) {
    const rows = await readSoccerAfTeamResultsMany(ids);
    ids.forEach((id, i) => results.set(id, rows[i]?.matches ?? []));
  }
}

async function prefetchReconcileBatch(
  batch: AfFixture[],
  results: ReconcileResults,
  stats: ReconcileStats
) {
  await prefetchTeamResults(batch, results);
  // Missing fixture stats take precedence over alreadyOk, even for complete results.
  // One nonempty side proves presence; only repairs need the full pair.
  const homeKeys = batch.map((f) => soccerAfTeamFixtureStatsKey(f.fixture.id, f.teams.home.id));
  await loadReconcileStats(stats, homeKeys);
  const awayKeys = batch
    .filter((f, i) => !Object.keys(stats.get(homeKeys[i]) ?? {}).length || !bothResultsHaveStats(results, f))
    .map((f) => soccerAfTeamFixtureStatsKey(f.fixture.id, f.teams.away.id));
  await loadReconcileStats(stats, awayKeys);
}

/**
 * Heal team-results from already-cached per-fixture teamstats.
 * Parallel warms can leave warmed fixtures + teamstats in Redis while team-results
 * never got the merge — Opponent Breakdown / Team Matchup then stay empty.
 * No AF quota for stats (reads Redis only); one fixtures list pull per league×season.
 */
export async function reconcileSoccerTeamResultsFromWarmed(options: {
  scope?: string | null;
  seasons?: number[] | null;
  yearsBack?: number | null;
  deadlineAt?: number | null;
} = {}): Promise<SoccerTeamResultsReconcileResult> {
  const started = Date.now();
  const scope = String(options.scope || 'all').trim() || 'all';
  const seasons =
    Array.isArray(options.seasons) && options.seasons.length
      ? [...new Set(options.seasons.filter((y) => Number.isFinite(y)))].sort((a, b) => b - a)
      : options.yearsBack != null && Number.isFinite(options.yearsBack) && options.yearsBack > 0
        ? Array.from(
            { length: Math.min(6, Math.max(1, Math.floor(options.yearsBack))) },
            (_, i) => currentSoccerClubSeasonYear() - i
          )
        : soccerClubChartHistoryYears();
  const leagues = resolveSoccerClubWarmLeagues(scope);

  let checked = 0;
  let repaired = 0;
  let alreadyOk = 0;
  let missingStats = 0;
  const byLeague: SoccerTeamResultsReconcileResult['byLeague'] = [];

  for (const season of seasons) {
    for (const league of leagues) {
      if (isPastDeadline(options.deadlineAt)) break;
      const row = {
        key: league.key,
        season,
        checked: 0,
        repaired: 0,
        alreadyOk: 0,
        missingStats: 0,
      };
      try {
        const warmed = await readSoccerAfWarmedFixtures(league.leagueId, season);
        const warmedIds = warmed?.fixtureIds ?? [];
        if (!warmedIds.length) {
          byLeague.push(row);
          continue;
        }
        const warmedSet = new Set(warmedIds);
        const fixtures = await afLoadFixtures(league.leagueId, season);
        const finished = fixtures.filter(
          (f) => warmedSet.has(f.fixture.id) && isFinishedAfStatus(f.fixture.status.short)
        );

        const results: ReconcileResults = new Map();
        const stats: ReconcileStats = new Map();
        for (let i = 0; i < finished.length; i += 1) {
          row.checked += 1;
          checked += 1;
          if (i % RECONCILE_BATCH_SIZE === 0) {
            await prefetchReconcileBatch(finished.slice(i, i + RECONCILE_BATCH_SIZE), results, stats);
          }
          const fixture = finished[i];
          const homeId = fixture.teams.home.id;
          const awayId = fixture.teams.away.id;
          // Earlier merges can add a duplicate fixture or evict an older match at the cap.
          const alreadyComplete = bothResultsHaveStats(results, fixture);
          const awayKey = soccerAfTeamFixtureStatsKey(fixture.fixture.id, awayId);
          if (!alreadyComplete && !stats.has(awayKey)) await loadReconcileStats(stats, [awayKey]);
          const homeStats = stats.get(soccerAfTeamFixtureStatsKey(fixture.fixture.id, homeId)) ?? {};
          const awayStats = stats.get(awayKey) ?? {};
          const hasStats =
            Object.keys(homeStats).length > 0 || Object.keys(awayStats).length > 0;
          if (!hasStats) {
            row.missingStats += 1;
            missingStats += 1;
            continue;
          }

          if (alreadyComplete) {
            row.alreadyOk += 1;
            alreadyOk += 1;
            continue;
          }

          const teamResult: SoccerAfTeamResultMatch = {
            fixtureId: fixture.fixture.id,
            date: fixture.fixture.date,
            kickoffUnix:
              fixture.fixture.timestamp ||
              Math.floor(new Date(fixture.fixture.date).getTime() / 1000),
            leagueId: fixture.league.id,
            leagueName: fixture.league.name,
            season: fixture.league.season,
            round: fixture.league.round || null,
            home: {
              id: homeId,
              name: fixture.teams.home.name,
              logo: fixture.teams.home.logo || null,
              score: fixture.goals.home,
            },
            away: {
              id: awayId,
              name: fixture.teams.away.name,
              logo: fixture.teams.away.logo || null,
              score: fixture.goals.away,
            },
            homeStats,
            awayStats,
          };
          results.set(homeId, (await mergeSoccerAfTeamResult(homeId, teamResult)).matches);
          results.set(awayId, (await mergeSoccerAfTeamResult(awayId, teamResult)).matches);
          row.repaired += 1;
          repaired += 1;
        }
      } catch {
        // keep going across leagues
      }
      byLeague.push(row);
    }
  }

  return {
    ok: true,
    scope,
    seasons,
    checked,
    repaired,
    alreadyOk,
    missingStats,
    elapsedMs: Date.now() - started,
    byLeague,
  };
}

/**
 * Backfill `/fixtures/statistics` into team-results for every domestic league.
 * Needed so Opponent Breakdown / Team Matchup STE boards aren't Prem-only / empty.
 * Walks warmed fixtures first, then remaining finished fixtures (quota-capped).
 */
export async function backfillSoccerTeamStatsForSte(options: {
  scope?: string | null;
  seasons?: number[] | null;
  yearsBack?: number | null;
  maxFixtures?: number;
  maxRequests?: number;
} = {}): Promise<SoccerTeamStatsBackfillResult> {
  const started = Date.now();
  resetApiFootballRequestCount();
  const scope = String(options.scope || 'all').trim() || 'all';
  const seasons =
    Array.isArray(options.seasons) && options.seasons.length
      ? [...new Set(options.seasons.filter((y) => Number.isFinite(y)))].sort((a, b) => b - a)
      : options.yearsBack != null && Number.isFinite(options.yearsBack) && options.yearsBack > 0
        ? Array.from(
            { length: Math.min(6, Math.max(1, Math.floor(options.yearsBack))) },
            (_, i) => currentSoccerClubSeasonYear() - i
          )
        : soccerClubChartHistoryYears();
  const maxFixtures = Math.max(1, Math.min(500, options.maxFixtures ?? 200));
  const maxRequests = Math.max(0, options.maxRequests ?? 700);
  const leagues = resolveSoccerClubWarmLeagues(scope);

  let backfilled = 0;
  let skippedOk = 0;
  let failed = 0;
  const byLeague: SoccerTeamStatsBackfillResult['byLeague'] = [];

  // Prefer slots that already have warmed fixtures but missing team-stats (STE gaps),
  // then never-warmed history — so Prem-complete leagues don't starve La Liga / others.
  type Slot = {
    league: SoccerClubLeague;
    season: number;
    warmedCount: number;
    teamsWithSteGames: number;
  };
  const slots: Slot[] = [];
  for (const season of seasons) {
    for (const league of leagues) {
      const warmed = await readSoccerAfWarmedFixtures(league.leagueId, season);
      const warmedCount = warmed?.fixtureIds?.length ?? 0;
      const teamsCache = await readSoccerAfTeams(league.leagueId, season);
      let teamsWithSteGames = 0;
      const histories = await readSoccerAfTeamResultsMany((teamsCache?.teams ?? []).map((team) => team.teamId));
      for (const results of histories) {
        const has = (results?.matches ?? []).some(
          (m) =>
            m.leagueId === league.leagueId &&
            m.season === season &&
            Object.keys(m.homeStats || {}).length + Object.keys(m.awayStats || {}).length > 0
        );
        if (has) teamsWithSteGames += 1;
      }
      slots.push({
        league,
        season,
        warmedCount,
        teamsWithSteGames,
      });
    }
  }
  slots.sort((a, b) => {
    const aGap = a.warmedCount > 0 && a.teamsWithSteGames === 0 ? 0 : 1;
    const bGap = b.warmedCount > 0 && b.teamsWithSteGames === 0 ? 0 : 1;
    if (aGap !== bGap) return aGap - bGap;
    if (a.teamsWithSteGames !== b.teamsWithSteGames) {
      return a.teamsWithSteGames - b.teamsWithSteGames;
    }
    return b.season - a.season || a.warmedCount - b.warmedCount;
  });

  outer: for (const { league, season } of slots) {
    const row = {
      key: league.key,
      season,
      checked: 0,
      backfilled: 0,
      failed: 0,
    };
    try {
      await ensureTeamsCache(league, season);
      const fixtures = await afLoadFixtures(league.leagueId, season);
      const finished = fixtures
        .filter((f) => isFinishedAfStatus(f.fixture.status.short))
        .sort((a, b) => (b.fixture.timestamp || 0) - (a.fixture.timestamp || 0));
      const warmed = await readSoccerAfWarmedFixtures(league.leagueId, season);
      const warmedSet = new Set(warmed?.fixtureIds ?? []);

      // Warmed-but-missing-stats first, then never-warmed finished games.
      const ordered = [
        ...finished.filter((f) => warmedSet.has(f.fixture.id)),
        ...finished.filter((f) => !warmedSet.has(f.fixture.id)),
      ];

      const results: ReconcileResults = new Map();
      for (const [i, fixture] of ordered.entries()) {
        if (backfilled >= maxFixtures || (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests)) {
          byLeague.push(row);
          break outer;
        }

        row.checked += 1;
        const homeId = fixture.teams.home.id;
        const awayId = fixture.teams.away.id;
        if (i % RECONCILE_BATCH_SIZE === 0) {
          await prefetchTeamResults(ordered.slice(i, i + RECONCILE_BATCH_SIZE), results);
        }
        const [homeOk, awayOk] = await Promise.all([homeId, awayId].map(async (id) => {
          if (teamResultHasStats(results.get(id) ?? [], id, fixture.fixture.id)) return true;
          // A parallel warm may have filled this gap. Recheck before spending API quota.
          const latest = await readSoccerAfTeamResults(id);
          if (latest) results.set(id, latest.matches);
          return teamResultHasStats(latest?.matches ?? [], id, fixture.fixture.id);
        }));
        if (homeOk && awayOk) {
          skippedOk += 1;
          continue;
        }

        try {
          const teamStats = await afLoadFixtureStatistics(fixture.fixture.id);
          let homeStats: Record<string, number | null> = {};
          let awayStats: Record<string, number | null> = {};
          for (const block of teamStats) {
            const mapped = mapAfTeamStatRows(block.statistics || []);
            await writeSoccerAfTeamFixtureStats({
              fixtureId: fixture.fixture.id,
              leagueId: league.leagueId,
              season,
              teamId: block.team.id,
              stats: mapped,
              fetchedAt: new Date().toISOString(),
            });
            if (block.team.id === homeId) homeStats = mapped;
            if (block.team.id === awayId) awayStats = mapped;
          }

          const teamResult: SoccerAfTeamResultMatch = {
            fixtureId: fixture.fixture.id,
            date: fixture.fixture.date,
            kickoffUnix:
              fixture.fixture.timestamp ||
              Math.floor(new Date(fixture.fixture.date).getTime() / 1000),
            leagueId: fixture.league.id,
            leagueName: fixture.league.name,
            season: fixture.league.season,
            round: fixture.league.round || null,
            home: {
              id: fixture.teams.home.id,
              name: fixture.teams.home.name,
              logo: fixture.teams.home.logo || null,
              score: fixture.goals.home,
            },
            away: {
              id: fixture.teams.away.id,
              name: fixture.teams.away.name,
              logo: fixture.teams.away.logo || null,
              score: fixture.goals.away,
            },
            homeStats,
            awayStats,
          };
          results.set(homeId, (await mergeSoccerAfTeamResult(homeId, teamResult)).matches);
          results.set(awayId, (await mergeSoccerAfTeamResult(awayId, teamResult)).matches);

          // Keep warmed set in sync when we only backfilled stats.
          if (!warmedSet.has(fixture.fixture.id)) {
            warmedSet.add(fixture.fixture.id);
            await writeSoccerAfWarmedFixtures({
              fetchedAt: new Date().toISOString(),
              leagueId: league.leagueId,
              season,
              fixtureIds: [...warmedSet],
            });
          }

          backfilled += 1;
          row.backfilled += 1;
        } catch {
          failed += 1;
          row.failed += 1;
        }
      }
    } catch {
      failed += 1;
      row.failed += 1;
    }
    byLeague.push(row);
  }

  return {
    ok: failed === 0,
    scope,
    seasons,
    requestCount: getApiFootballRequestCount(),
    backfilled,
    skippedOk,
    failed,
    byLeague,
    elapsedMs: Date.now() - started,
  };
}

export type SoccerBoardH2hWarmResult = {
  ok: boolean;
  matchups: number;
  candidateFixtures: number;
  alreadyWarmed: number;
  warmedThisRun: number;
  playersTouched: number;
  skippedQuota: boolean;
  requestCount: number;
  elapsedMs: number;
};

function syntheticLeagueForH2hFixture(fixture: AfFixture): SoccerClubLeague {
  const leagueId = Number(fixture.league?.id) || 0;
  const domestic = soccerClubLeagueById(leagueId);
  if (domestic) return domestic;
  const cup = soccerCupById(leagueId);
  if (cup) {
    return {
      key: cup.key,
      leagueId: cup.leagueId,
      name: cup.name,
      country: cup.country,
      big5: false,
      domestic: false,
    };
  }
  return {
    key: `af-${leagueId || 'unknown'}`,
    leagueId: leagueId || 0,
    name: String(fixture.league?.name || 'Competition'),
    country: String(fixture.league?.country || ''),
    big5: false,
    domestic: false,
  };
}

/**
 * Warm historical fixtures between clubs currently on the odds board.
 * Uses AF `/fixtures/headtohead` so UEFA / cup board games get prior meetings —
 * the old domestic-league scan skipped every Champions/Europa/Conference pair.
 */
export async function warmSoccerBoardH2hHistory(options: {
  maxFixtures?: number;
  maxRequests?: number;
  yearsBack?: number | null;
  /** Max prior meetings to pull per board matchup (AF `last=`). */
  lastPerMatchup?: number | null;
  deadlineAt?: number | null;
} = {}): Promise<SoccerBoardH2hWarmResult> {
  const started = Date.now();
  resetApiFootballRequestCount();
  const maxFixtures = Math.max(1, Math.min(400, options.maxFixtures ?? 80));
  const maxRequests = Math.max(0, options.maxRequests ?? 400);
  const lastPerMatchup = Math.max(
    3,
    Math.min(30, Math.floor(options.lastPerMatchup ?? 15))
  );
  const years =
    options.yearsBack != null && Number.isFinite(options.yearsBack) && options.yearsBack > 0
      ? Array.from(
          { length: Math.min(6, Math.max(1, Math.floor(options.yearsBack))) },
          (_, i) => currentSoccerClubSeasonYear() - i
        )
      : soccerClubChartHistoryYears();
  const yearSet = new Set(years);
  const current = currentSoccerClubSeasonYear();

  const board = await readSoccerOddsNetBoard();
  const slate = (board?.games ?? []).filter(
    (g) => g.playerProps && Object.keys(g.playerProps).length && g.homeTeam && g.awayTeam
  );

  const domesticIndex = await getSoccerDomesticTeamIndex();
  type IdPair = { homeId: number; awayId: number; homeName: string; awayName: string };
  const pairs: IdPair[] = [];
  const seenPair = new Set<string>();

  for (const game of slate) {
    const homeName = String(game.homeTeam || '').trim();
    const awayName = String(game.awayTeam || '').trim();
    if (!homeName || !awayName) continue;

    // Prefer domestic-index resolution so UEFA board names still map to AF club ids.
    let homeId: number | null = null;
    let awayId: number | null = null;
    const homeLeagueId = resolveDomesticLeagueIdForTeam(domesticIndex, null, homeName);
    const awayLeagueId = resolveDomesticLeagueIdForTeam(domesticIndex, null, awayName);
    if (homeLeagueId != null) {
      const teams = (await readSoccerAfTeams(homeLeagueId, current))?.teams ?? [];
      homeId = resolveSoccerTeamIdByName(teams, homeName);
    }
    if (awayLeagueId != null) {
      const teams = (await readSoccerAfTeams(awayLeagueId, current))?.teams ?? [];
      awayId = resolveSoccerTeamIdByName(teams, awayName);
    }

    // Domestic leagueKey fallback when index miss (Championship etc.).
    if (homeId == null || awayId == null) {
      const league = soccerClubLeagueByKey(String(game.leagueKey || '').trim());
      if (league) {
        try {
          const teams = await ensureTeamsCache(league, current);
          homeId ??= resolveSoccerTeamIdByName(teams, homeName);
          awayId ??= resolveSoccerTeamIdByName(teams, awayName);
        } catch {
          // keep nulls
        }
      }
    }
    if (homeId == null || awayId == null || homeId === awayId) continue;

    const key = [homeId, awayId].sort((a, b) => a - b).join('-');
    if (seenPair.has(key)) continue;
    seenPair.add(key);
    pairs.push({ homeId, awayId, homeName, awayName });
  }

  let candidateFixtures = 0;
  let alreadyWarmed = 0;
  let warmedThisRun = 0;
  let playersTouched = 0;
  let skippedQuota = false;
  const warmedByLeagueSeason = new Map<string, Set<number>>();
  const rosterByLeagueSeason = new Map<string, Map<string, SoccerAfRosterPlayer>>();

  const cacheKey = (leagueId: number, season: number) => `${leagueId}:${season}`;

  const ensureWarmedSet = async (leagueId: number, season: number) => {
    const key = cacheKey(leagueId, season);
    let set = warmedByLeagueSeason.get(key);
    if (set) return set;
    const cached = await readSoccerAfWarmedFixtures(leagueId, season);
    set = new Set(cached?.fixtureIds ?? []);
    warmedByLeagueSeason.set(key, set);
    return set;
  };

  const ensureRosterAcc = async (league: SoccerClubLeague, season: number) => {
    if (!league.domestic) return null;
    const key = cacheKey(league.leagueId, season);
    let acc = rosterByLeagueSeason.get(key);
    if (acc) return acc;
    acc = new Map();
    const existing = await readSoccerAfRoster(league.leagueId, season);
    if (existing?.players) {
      for (const p of existing.players) acc.set(p.playerId, { ...p });
    }
    rosterByLeagueSeason.set(key, acc);
    return acc;
  };

  outer: for (const pair of pairs) {
    if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) {
      skippedQuota = true;
      break;
    }
    if (warmedThisRun >= maxFixtures || isPastDeadline(options.deadlineAt)) {
      skippedQuota = true;
      break;
    }

    let fixtures: AfFixture[] = [];
    try {
      fixtures = await afLoadHeadToHead(pair.homeId, pair.awayId, {
        last: lastPerMatchup,
        status: 'FT-AET-PEN',
      });
    } catch {
      continue;
    }

    const pending = fixtures
      .filter((f) => isFinishedAfStatus(f.fixture.status.short))
      .filter((f) => yearSet.has(Number(f.league?.season)))
      .sort((a, b) => (b.fixture.timestamp || 0) - (a.fixture.timestamp || 0));

    candidateFixtures += pending.length;

    for (const fixture of pending) {
      if (warmedThisRun >= maxFixtures || isPastDeadline(options.deadlineAt)) {
        skippedQuota = true;
        break outer;
      }
      if (maxRequests > 0 && getApiFootballRequestCount() >= maxRequests) {
        skippedQuota = true;
        break outer;
      }

      const league = syntheticLeagueForH2hFixture(fixture);
      const season = Number(fixture.league?.season) || current;
      if (!league.leagueId) continue;
      const warmedSet = await ensureWarmedSet(league.leagueId, season);
      if (warmedSet.has(fixture.fixture.id)) {
        alreadyWarmed += 1;
        continue;
      }

      const rosterAccumulator =
        (await ensureRosterAcc(league, season)) ?? new Map<string, SoccerAfRosterPlayer>();

      try {
        const touched = await warmOneFixture({
          fixture,
          league,
          season,
          includeTeamStats: season === current && Boolean(league.domestic),
          rosterAccumulator,
          updateRoster: Boolean(league.domestic),
        });
        if (touched.playerRows > 0) {
          warmedSet.add(fixture.fixture.id);
        }
        warmedThisRun += 1;
        playersTouched += touched.playersTouched;
      } catch {
        // keep going on other H2H fixtures
      }
    }
  }

  for (const [key, set] of warmedByLeagueSeason) {
    const [leagueIdRaw, seasonRaw] = key.split(':');
    const leagueId = Number(leagueIdRaw);
    const season = Number(seasonRaw);
    if (!Number.isFinite(leagueId) || !Number.isFinite(season)) continue;
    await writeSoccerAfWarmedFixtures({
      fetchedAt: new Date().toISOString(),
      leagueId,
      season,
      fixtureIds: [...set],
    });
    const rosterAcc = rosterByLeagueSeason.get(key);
    const league = soccerClubLeagueById(leagueId);
    if (rosterAcc && league?.domestic && rosterAcc.size > 0) {
      await writeSoccerAfRoster({
        fetchedAt: new Date().toISOString(),
        leagueId,
        season,
        players: [...rosterAcc.values()].sort(
          (a, b) => b.matchCount - a.matchCount || a.name.localeCompare(b.name)
        ),
      });
    }
  }

  return {
    ok: true,
    matchups: pairs.length,
    candidateFixtures,
    alreadyWarmed,
    warmedThisRun,
    playersTouched,
    skippedQuota,
    requestCount: getApiFootballRequestCount(),
    elapsedMs: Date.now() - started,
  };
}
