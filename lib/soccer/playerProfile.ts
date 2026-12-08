/**
 * Soccer Player Profile radar: AF game-log averages vs team or position baseline.
 * Timeframes: last game / last 5 / season (NBA parity).
 */
import { isAfPlayerId } from '@/lib/soccer/clubIds';
import { readSoccerAfPlayerLogs, readSoccerAfRoster } from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerAllWarmDomestics,
  soccerClubLeagueById,
  SOCCER_CLUB_LEAGUES,
} from '@/lib/soccer/clubLeagues';
import type { SoccerAfPlayerGameLog } from '@/lib/soccer/clubTypes';

export type SoccerProfileTimeframe = 'l1' | 'l5' | 'season';
export type SoccerProfileCompare = 'team' | 'position';

export type SoccerProfileStats = {
  shots: number | null;
  sot: number | null;
  goals: number | null;
  ga: number | null;
  foulsWon: number | null;
  dribbles: number | null;
  passes: number | null;
  keyPasses: number | null;
  tackles: number | null;
  interceptions: number | null;
  blocks: number | null;
  foulsCommitted: number | null;
  duelsWon: number | null;
  duelsTotal: number | null;
};

export type SoccerProfilePayload = {
  season: number;
  playerId: string;
  playerName: string | null;
  teamId: number | null;
  teamName: string | null;
  position: string | null;
  positionFamily: SoccerPositionFamily;
  timeframe: SoccerProfileTimeframe;
  compare: SoccerProfileCompare;
  teamAvg: SoccerProfileStats;
  player: SoccerProfileStats;
  compareAvg: SoccerProfileStats;
  compareLabel: string;
  compareCount: number;
  teammateCount: number;
  sampleGames: number | null;
  scaleMax: SoccerProfileStats;
};

export type SoccerPositionFamily = 'GK' | 'DEF' | 'MID' | 'FWD' | 'U';

function n(value: unknown): number {
  const v = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(v) ? v : 0;
}

export function emptySoccerProfileStats(): SoccerProfileStats {
  return {
    shots: null,
    sot: null,
    goals: null,
    ga: null,
    foulsWon: null,
    dribbles: null,
    passes: null,
    keyPasses: null,
    tackles: null,
    interceptions: null,
    blocks: null,
    foulsCommitted: null,
    duelsWon: null,
    duelsTotal: null,
  };
}

export function classifySoccerPosition(raw: string | null | undefined): SoccerPositionFamily {
  const p = String(raw || '')
    .trim()
    .toLowerCase();
  if (!p) return 'U';
  if (p === 'g' || p === 'gk' || p.startsWith('goal')) return 'GK';
  if (
    p === 'd' ||
    p === 'def' ||
    p === 'cb' ||
    p === 'lb' ||
    p === 'rb' ||
    p === 'lwb' ||
    p === 'rwb' ||
    p === 'fb' ||
    p === 'wb' ||
    p.includes('back') ||
    p.includes('defend')
  ) {
    return 'DEF';
  }
  if (
    p === 'm' ||
    p === 'mid' ||
    p === 'cm' ||
    p === 'cdm' ||
    p === 'cam' ||
    p === 'dm' ||
    p === 'am' ||
    p.includes('midfield')
  ) {
    return 'MID';
  }
  if (
    p === 'f' ||
    p === 'fw' ||
    p === 'st' ||
    p === 'cf' ||
    p === 'lw' ||
    p === 'rw' ||
    p.includes('forward') ||
    p.includes('striker') ||
    p.includes('wing') ||
    p.includes('attack')
  ) {
    return 'FWD';
  }
  return 'U';
}

function positionGroupLabel(family: SoccerPositionFamily): string {
  if (family === 'GK') return 'Goalkeepers';
  if (family === 'DEF') return 'Defenders';
  if (family === 'MID') return 'Midfielders';
  if (family === 'FWD') return 'Forwards';
  return 'Position average';
}

function limitGames(
  games: SoccerAfPlayerGameLog[],
  timeframe: SoccerProfileTimeframe,
  seasonYear: number
): SoccerAfPlayerGameLog[] {
  const sorted = [...games].sort((a, b) => b.kickoffUnix - a.kickoffUnix);
  if (timeframe === 'l1') return sorted.slice(0, 1);
  if (timeframe === 'l5') return sorted.slice(0, 5);
  const current = sorted.filter((g) => g.season === seasonYear);
  if (current.length > 0) return current;
  // Fall back one season so Team/Position avg still fills when the AF season
  // label lags (common right after a European season flip).
  return sorted.filter((g) => g.season === seasonYear - 1);
}

/** Prefer the club the player actually represents now (most recent domestic minutes). */
function resolveFocusTeamId(
  games: SoccerAfPlayerGameLog[],
  preferredTeamId?: number | null
): number | null {
  if (preferredTeamId != null && Number.isFinite(preferredTeamId) && preferredTeamId > 0) {
    return preferredTeamId;
  }
  const sorted = [...games].sort((a, b) => (b.kickoffUnix || 0) - (a.kickoffUnix || 0));
  const domestic = sorted.find(
    (g) =>
      Number.isFinite(g.teamId) &&
      Number(g.teamId) > 0 &&
      soccerClubLeagueById(g.leagueId)?.domestic
  );
  if (domestic?.teamId) return Number(domestic.teamId);
  const any = sorted.find((g) => Number.isFinite(g.teamId) && Number(g.teamId) > 0);
  return any?.teamId != null ? Number(any.teamId) : null;
}

function fromGames(games: SoccerAfPlayerGameLog[]): SoccerProfileStats | null {
  const played = games.filter((g) => n(g.minutes) > 0);
  if (!played.length) return null;
  const gamesN = played.length;
  let shots = 0;
  let sot = 0;
  let goals = 0;
  let assists = 0;
  let foulsWon = 0;
  let dribbles = 0;
  let passes = 0;
  let keyPasses = 0;
  let tackles = 0;
  let interceptions = 0;
  let blocks = 0;
  let foulsCommitted = 0;
  let duelsWon = 0;
  let duelsTotal = 0;
  for (const g of played) {
    shots += n(g.stats?.total_shots);
    sot += n(g.stats?.shots_on_target);
    goals += n(g.stats?.goals);
    assists += n(g.stats?.assists);
    foulsWon += n(g.stats?.fouls_suffered);
    dribbles += n(g.stats?.successful_dribbles);
    passes += n(g.stats?.accurate_passes);
    keyPasses += n(g.stats?.key_passes);
    tackles += n(g.stats?.tackles_won);
    interceptions += n(g.stats?.interceptions);
    blocks += n(g.stats?.blocks);
    foulsCommitted += n(g.stats?.fouls_committed);
    duelsWon += n(g.stats?.duels_won);
    duelsTotal += n(g.stats?.duels_total);
  }
  const per = (total: number) => Math.round((total / gamesN) * 100) / 100;
  return {
    shots: per(shots),
    sot: per(sot),
    goals: per(goals),
    ga: per(goals + assists),
    foulsWon: per(foulsWon),
    dribbles: per(dribbles),
    passes: per(passes),
    keyPasses: per(keyPasses),
    tackles: per(tackles),
    interceptions: per(interceptions),
    blocks: per(blocks),
    foulsCommitted: per(foulsCommitted),
    duelsWon: per(duelsWon),
    duelsTotal: per(duelsTotal),
  };
}

function avgStats(rows: SoccerProfileStats[]): SoccerProfileStats {
  const out = emptySoccerProfileStats();
  const keys = Object.keys(out) as Array<keyof SoccerProfileStats>;
  for (const key of keys) {
    const vals = rows.map((r) => r[key]).filter((v): v is number => v != null && Number.isFinite(v));
    out[key] = vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100 : null;
  }
  return out;
}

function maxStats(rows: SoccerProfileStats[]): SoccerProfileStats {
  const out = emptySoccerProfileStats();
  const keys = Object.keys(out) as Array<keyof SoccerProfileStats>;
  for (const key of keys) {
    const vals = rows.map((r) => r[key]).filter((v): v is number => v != null && Number.isFinite(v));
    out[key] = vals.length ? Math.max(...vals) : null;
  }
  return out;
}

const MIN_AVG_MINUTES = 10;

export async function loadSoccerPlayerProfile(opts: {
  playerId: string;
  teamId?: number | null;
  timeframe?: SoccerProfileTimeframe;
  compare?: SoccerProfileCompare;
}): Promise<SoccerProfilePayload> {
  const playerId = String(opts.playerId || '').trim();
  const timeframe = opts.timeframe ?? 'season';
  const compare = opts.compare ?? 'team';
  const season = currentSoccerClubSeasonYear();

  if (!isAfPlayerId(playerId)) {
    throw new Error('Invalid playerId');
  }

  const focusLogs = await readSoccerAfPlayerLogs(playerId);
  const focusGamesAll = focusLogs?.games ?? [];
  const teamId = resolveFocusTeamId(focusGamesAll, opts.teamId);

  const teamGames = teamId
    ? focusGamesAll.filter((g) => Number(g.teamId) === teamId)
    : focusGamesAll;
  let windowGames = limitGames(teamGames, timeframe, season);
  // If preferred club has no minutes this season, fall back to all clubs for the player line.
  if (!windowGames.some((g) => n(g.minutes) > 0) && teamGames !== focusGamesAll) {
    windowGames = limitGames(focusGamesAll, timeframe, season);
  }
  const player = fromGames(windowGames) ?? emptySoccerProfileStats();
  const sampleGames = windowGames.filter((g) => n(g.minutes) > 0).length;

  const latestPos =
    windowGames.find((g) => g.position)?.position ||
    focusGamesAll.find((g) => g.position)?.position ||
    null;
  const positionFamily = classifySoccerPosition(latestPos);
  const teamName = windowGames[0]?.teamName || focusGamesAll[0]?.teamName || null;

  // Peers: same club for team compare; same-league position peers (cap) for position compare.
  // Prefer domestic league ids from logs (skip cup/UEFA ids). Include feeder domestics
  // (Austrian, Eredivisie, …) — product SOCCER_CLUB_LEAGUES alone misses those rosters
  // and left Team Avg blank for UEFA/feeder clubs.
  const focusLeagueIds = new Set<number>(
    teamGames
      .map((g) => g.leagueId)
      .filter((id) => Number.isFinite(id) && id > 0 && soccerClubLeagueById(id)?.domestic)
  );
  const leagueScope =
    compare === 'team'
      ? focusLeagueIds.size > 0
        ? soccerAllWarmDomestics().filter((l) => focusLeagueIds.has(l.leagueId))
        : soccerAllWarmDomestics()
      : compare === 'position' && focusLeagueIds.size
        ? soccerAllWarmDomestics().filter((l) => focusLeagueIds.has(l.leagueId))
        : SOCCER_CLUB_LEAGUES.filter((l) => l.big5);

  const rosterById = new Map<string, { name: string; position: string | null; teamId: number; matchCount: number }>();
  for (const league of leagueScope) {
    const roster = await readSoccerAfRoster(league.leagueId, season);
    for (const p of roster?.players ?? []) {
      if (!isAfPlayerId(p.playerId)) continue;
      if (compare === 'team' && teamId != null && p.teamId !== teamId) continue;
      if (compare === 'position' && positionFamily !== 'U') {
        if (classifySoccerPosition(p.position) !== positionFamily) continue;
      }
      const prev = rosterById.get(p.playerId);
      if (!prev || (p.matchCount || 0) > prev.matchCount) {
        rosterById.set(p.playerId, {
          name: p.name,
          position: p.position,
          teamId: p.teamId,
          matchCount: p.matchCount || 0,
        });
      }
    }
  }
  if (!rosterById.has(playerId)) {
    rosterById.set(playerId, {
      name: focusLogs?.playerName || playerId,
      position: latestPos,
      teamId: teamId ?? 0,
      matchCount: sampleGames,
    });
  }

  const peerIds = [...rosterById.entries()]
    .filter(([id]) => id !== playerId)
    .sort((a, b) => b[1].matchCount - a[1].matchCount)
    .slice(0, compare === 'position' ? 40 : 30)
    .map(([id]) => id);
  const peerLogs = await Promise.all(
    peerIds.map(async (id) => {
      const logs = await readSoccerAfPlayerLogs(id);
      return [id, logs] as const;
    })
  );

  const teammateProfiles: SoccerProfileStats[] = [];
  const positionProfiles: SoccerProfileStats[] = [];

  for (const [id, logs] of peerLogs) {
    const meta = rosterById.get(id);
    if (!meta || !logs?.games?.length) continue;

    const sameClubGames =
      teamId != null ? logs.games.filter((g) => Number(g.teamId) === teamId) : logs.games;
    const anyClubGames = logs.games;

    if (teamId != null && meta.teamId === teamId) {
      const windowed = limitGames(sameClubGames, timeframe, season);
      const agg = fromGames(windowed);
      if (agg) {
        const gamesN = windowed.filter((g) => n(g.minutes) > 0).length;
        const mins = windowed.reduce((s, g) => s + n(g.minutes), 0);
        if (gamesN > 0 && mins / gamesN >= MIN_AVG_MINUTES) teammateProfiles.push(agg);
      }
    }

    if (compare === 'position' && positionFamily !== 'U') {
      const family = classifySoccerPosition(
        meta.position || anyClubGames.find((g) => g.position)?.position
      );
      if (family !== positionFamily) continue;
      const windowed = limitGames(
        teamId != null ? anyClubGames.filter((g) => Number(g.teamId) === meta.teamId) : anyClubGames,
        timeframe,
        season
      );
      const agg = fromGames(windowed);
      if (!agg) continue;
      const gamesN = windowed.filter((g) => n(g.minutes) > 0).length;
      const mins = windowed.reduce((s, g) => s + n(g.minutes), 0);
      if (gamesN > 0 && mins / gamesN >= MIN_AVG_MINUTES) positionProfiles.push(agg);
    }
  }

  const finalComparePool =
    compare === 'position'
      ? positionProfiles.length
        ? positionProfiles
        : teammateProfiles
      : teammateProfiles;

  const compareAvg = finalComparePool.length ? avgStats(finalComparePool) : emptySoccerProfileStats();
  const teamAvg = teammateProfiles.length ? avgStats(teammateProfiles) : emptySoccerProfileStats();
  const scaleMax = maxStats([player, compareAvg, ...finalComparePool]);

  return {
    season,
    playerId,
    playerName: focusLogs?.playerName || rosterById.get(playerId)?.name || null,
    teamId,
    teamName,
    position: latestPos,
    positionFamily,
    timeframe,
    compare,
    teamAvg,
    player,
    compareAvg,
    compareLabel:
      compare === 'position' ? positionGroupLabel(positionFamily) : 'Team average',
    compareCount: finalComparePool.length,
    teammateCount: teammateProfiles.length,
    sampleGames: sampleGames || null,
    scaleMax,
  };
}
