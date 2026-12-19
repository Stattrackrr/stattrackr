import {
  readSoccerAfSteStats,
  readSoccerAfTeamResultsMany,
  readSoccerAfTeams,
  writeSoccerAfSteStats,
} from '@/lib/soccer/clubCache';
import { soccerClubLeagueById } from '@/lib/soccer/clubLeagues';
import type { SoccerAfTeamResultMatch } from '@/lib/soccer/clubTypes';
import {
  SOCCER_STE_ALLOWED_LOWER_IS_BETTER,
  SOCCER_STE_FOR_HIGHER_IS_BETTER,
  SOCCER_STE_STAT_KEYS,
  soccerSteTeamCode,
  type SoccerSteAverages,
  type SoccerSteMetricBlock,
  type SoccerSteStatKey,
  type SoccerSteStatsPayload,
  type SoccerSteTeamSlice,
} from '@/lib/soccer/teamSteStatsShared';

function emptyAverages(): SoccerSteAverages {
  return {
    goals: 0,
    shots_total: 0,
    shots_on_target: 0,
    shots_inside_box: 0,
    corners: 0,
    possession_pct: 0,
    passes_accurate: 0,
    fouls: 0,
  };
}

function n(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function matchHasStats(match: SoccerAfTeamResultMatch): boolean {
  return Object.keys(match.homeStats || {}).length > 0 || Object.keys(match.awayStats || {}).length > 0;
}

function extractSide(
  match: SoccerAfTeamResultMatch,
  teamId: number
): { for: SoccerSteAverages; allowed: SoccerSteAverages } | null {
  const isHome = match.home.id === teamId;
  const isAway = match.away.id === teamId;
  if (!isHome && !isAway) return null;
  const own = isHome ? match.homeStats : match.awayStats;
  const opp = isHome ? match.awayStats : match.homeStats;
  const goalsFor = isHome ? match.home.score : match.away.score;
  const goalsAgainst = isHome ? match.away.score : match.home.score;
  return {
    for: {
      goals: n(goalsFor),
      shots_total: n(own.shots_total),
      shots_on_target: n(own.shots_on_target),
      shots_inside_box: n(own.shots_inside_box),
      corners: n(own.corners),
      possession_pct: n(own.possession_pct),
      passes_accurate: n(own.passes_accurate),
      fouls: n(own.fouls),
    },
    allowed: {
      goals: n(goalsAgainst),
      shots_total: n(opp.shots_total),
      shots_on_target: n(opp.shots_on_target),
      shots_inside_box: n(opp.shots_inside_box),
      corners: n(opp.corners),
      possession_pct: n(opp.possession_pct),
      passes_accurate: n(opp.passes_accurate),
      fouls: n(opp.fouls),
    },
  };
}

function averageAccum(totals: SoccerSteAverages, games: number): SoccerSteAverages {
  const out = emptyAverages();
  if (games <= 0) return out;
  for (const key of SOCCER_STE_STAT_KEYS) {
    out[key] = totals[key] / games;
  }
  return out;
}

function rankValues(
  values: Record<string, number>,
  higherIsBetter: boolean
): Record<string, number> {
  const entries = Object.entries(values).filter(([, v]) => Number.isFinite(v));
  entries.sort((a, b) => (higherIsBetter ? b[1] - a[1] : a[1] - b[1]));
  const ranks: Record<string, number> = {};
  let rank = 1;
  for (let i = 0; i < entries.length; i += 1) {
    if (i > 0 && entries[i][1] !== entries[i - 1][1]) rank = i + 1;
    ranks[entries[i][0]] = rank;
  }
  return ranks;
}

function buildMetricBlock(
  valuesByTeam: Record<string, number>,
  higherIsBetter: boolean
): SoccerSteMetricBlock {
  return {
    values: valuesByTeam,
    ranks: rankValues(valuesByTeam, higherIsBetter),
  };
}

async function computeSoccerSteStatsPayload(options: {
  leagueId: number;
  seasonYear: number;
  windowN: number;
}): Promise<SoccerSteStatsPayload> {
  const { leagueId, seasonYear, windowN } = options;
  const league = soccerClubLeagueById(leagueId);
  const leagueName = league?.name ?? `League ${leagueId}`;
  const teamsCache = await readSoccerAfTeams(leagueId, seasonYear);
  const teams = teamsCache?.teams ?? [];

  const slices: SoccerSteTeamSlice[] = [];
  const names: Record<string, string> = {};
  const games: Record<string, number> = {};
  const totalGames: Record<string, number> = {};

  const results = await readSoccerAfTeamResultsMany(teams.map((team) => team.teamId));
  for (const [i, team] of teams.entries()) {
    const code = soccerSteTeamCode(team.teamId);
    if (!code) continue;
    names[code] = team.name;
    const leagueMatches = (results[i]?.matches ?? [])
      .filter((m) => m.leagueId === leagueId && m.season === seasonYear && matchHasStats(m))
      .sort((a, b) => (b.kickoffUnix || 0) - (a.kickoffUnix || 0));

    totalGames[code] = leagueMatches.length;
    const windowMatches =
      windowN > 0 ? leagueMatches.slice(0, windowN) : leagueMatches;
    games[code] = windowMatches.length;

    const forTotals = emptyAverages();
    const allowedTotals = emptyAverages();
    let counted = 0;
    for (const match of windowMatches) {
      const side = extractSide(match, team.teamId);
      if (!side) continue;
      counted += 1;
      for (const key of SOCCER_STE_STAT_KEYS) {
        forTotals[key] += side.for[key];
        allowedTotals[key] += side.allowed[key];
      }
    }

    slices.push({
      code,
      teamId: team.teamId,
      name: team.name,
      logo: team.logo,
      games: counted,
      offense: averageAccum(forTotals, counted),
      allowed: averageAccum(allowedTotals, counted),
    });
  }

  const metrics = {} as Record<SoccerSteStatKey, SoccerSteMetricBlock>;
  const forMetrics = {} as Record<SoccerSteStatKey, SoccerSteMetricBlock>;
  for (const key of SOCCER_STE_STAT_KEYS) {
    const allowedValues: Record<string, number> = {};
    const forValues: Record<string, number> = {};
    for (const slice of slices) {
      if (slice.games <= 0) continue;
      allowedValues[slice.code] = slice.allowed[key];
      forValues[slice.code] = slice.offense[key];
    }
    // Allowed: lower is better for "hardest" (#1 allows least)
    metrics[key] = buildMetricBlock(
      allowedValues,
      SOCCER_STE_ALLOWED_LOWER_IS_BETTER[key] ? false : true
    );
    forMetrics[key] = buildMetricBlock(forValues, SOCCER_STE_FOR_HIGHER_IS_BETTER[key]);
  }

  return {
    year: seasonYear,
    seasonLabel: `${seasonYear}/${String(seasonYear + 1).slice(-2)}`,
    window: windowN,
    leagueId,
    leagueName,
    generatedAt: new Date().toISOString(),
    source: 'api-football-team-results',
    teamCount: slices.length,
    names,
    games,
    totalGames,
    metrics,
    forMetrics,
    teams: slices,
  };
}

/** Reject half-empty STE boards so a stale warm can't stick forever (e.g. 29/20 teams with 0 games). */
function steCacheLooksComplete(cached: SoccerSteStatsPayload): boolean {
  const teamCount = Math.max(1, cached.teamCount || cached.teams?.length || 0);
  const withGames = (cached.teams ?? []).filter((t) => (t.games || 0) > 0).length;
  // Season windows should cover most of the table; L5/L10 can be thinner early season.
  const minRatio = cached.window > 0 ? 0.4 : 0.6;
  return withGames / teamCount >= minRatio;
}

export async function buildSoccerSteStatsPayload(options: {
  leagueId: number;
  seasonYear: number;
  window?: number;
  /** Skip Redis read (force rebuild) — still writes cache. */
  force?: boolean;
}): Promise<SoccerSteStatsPayload> {
  const leagueId = options.leagueId;
  const seasonYear = options.seasonYear;
  const windowN = Math.max(0, Math.trunc(options.window ?? 0));

  if (!options.force) {
    const cached = await readSoccerAfSteStats(leagueId, seasonYear, windowN);
    if (cached && steCacheLooksComplete(cached)) return cached;
  }

  const payload = await computeSoccerSteStatsPayload({ leagueId, seasonYear, windowN });
  const existing = options.force
    ? await readSoccerAfSteStats(leagueId, seasonYear, windowN)
    : null;
  const existingOk = existing ? steCacheLooksComplete(existing) : false;
  const payloadOk = steCacheLooksComplete(payload);
  // Never clobber a healthy board with a thin rebuild (parallel warm races).
  if (payloadOk || (options.force && !existingOk)) {
    await writeSoccerAfSteStats(payload);
    return payload;
  }
  if (existing) return existing;
  await writeSoccerAfSteStats(payload);
  return payload;
}
