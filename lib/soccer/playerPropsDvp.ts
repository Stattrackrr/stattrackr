/**
 * Props-page soccer Defence: Defense VS Position ranks for most markets;
 * Goals uses Opponent Breakdown season goals-allowed (STE) ranks.
 */

import {
  readSoccerAfDvpMatrix,
  readSoccerAfSteStats,
  writeSoccerAfDvpMatrix,
} from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
} from '@/lib/soccer/clubLeagues';
import {
  buildSoccerLeagueDvpMatrixFromAf,
  type SoccerDvpMetricRow,
  type SoccerDvpRoleId,
} from '@/lib/soccerDvp';
import { normalizeSoccerOpponentKey, soccerTeamsMatch } from '@/lib/soccer/teamNameMatch';
import {
  resolveSoccerSteTeamCode,
  type SoccerSteStatsPayload,
} from '@/lib/soccer/teamSteStatsShared';

export type SoccerPropDvp = {
  dvpRating: number | null;
  dvpStatValue: number | null;
  dvpFieldSize: number | null;
};

const EMPTY: SoccerPropDvp = { dvpRating: null, dvpStatValue: null, dvpFieldSize: null };

/** Prop market → Defense-tab DVP metric (null = no Defence / handled elsewhere). */
const STAT_TO_DVP_METRIC: Record<string, string | null> = {
  total_shots: 'total_shots',
  shots_on_target: 'shots_on_target',
  // Goals Defence comes from Opponent Breakdown STE goals allowed — see lookupSteGoalsAllowed.
  goals: null,
  assists: 'goals_assists',
  fouls_suffered: 'fouls_suffered',
  dribbles_attempted: 'dribbles_attempted',
  passes_total: 'passes_total',
  tackles_won: 'tackles_won',
  fouls_committed: 'fouls_committed',
  goalkeeper_saves: 'goalkeeper_saves',
  goals_conceded: 'goals_conceded',
  yellow_cards: null,
};

type OpponentRow = {
  name: string;
  rowsByRole: Partial<Record<SoccerDvpRoleId, SoccerDvpMetricRow[]>>;
};

type LeagueMatrix = {
  leagueId: number;
  seasonYear: number;
  opponents: OpponentRow[];
};

export type SoccerPropDvpIndex = {
  roleFor: (position: string | null | undefined) => SoccerDvpRoleId | null;
  lookup: (opts: {
    leagueId: number | null | undefined;
    opponentName: string | null | undefined;
    role: SoccerDvpRoleId | null;
    stat: string;
  }) => SoccerPropDvp;
};

function normalizeOpponentName(value: string | null | undefined): string {
  return normalizeSoccerOpponentKey(value);
}

/** Same role buckets as SoccerDvpPanel / Defense tab. */
export function soccerDvpRoleFromPosition(value: string | null | undefined): SoccerDvpRoleId | null {
  const code = String(value || '').trim().toUpperCase();
  if (!code) return null;
  if (code === 'G' || code === 'GK' || code.includes('GOAL')) return 'goalkeeper';
  if (code === 'LW' || code === 'RW' || code === 'W' || code.includes('WING')) return 'winger';
  // AF roster often uses single-letter "F" for forwards — must map or Defence stays blank.
  if (
    code === 'F' ||
    code === 'ST' ||
    code === 'FWD' ||
    code === 'FW' ||
    code === 'CF' ||
    code === 'ATT' ||
    code.includes('ATTACK') ||
    code.includes('FORWARD') ||
    code.includes('STRIKER')
  ) {
    return 'striker';
  }
  if (
    code === 'CAM' ||
    code === 'AM' ||
    code === 'CDM' ||
    code === 'DM' ||
    code === 'CM' ||
    code === 'LM' ||
    code === 'RM' ||
    code === 'MID' ||
    code === 'M' ||
    code.includes('MID')
  ) {
    return 'midfield';
  }
  if (
    code === 'LB' ||
    code === 'LWB' ||
    code === 'RB' ||
    code === 'RWB' ||
    code === 'FB' ||
    code === 'WB' ||
    code.includes('BACK')
  ) {
    return 'fullback';
  }
  // Single-letter "D" is a generic defender — treat as CB bucket (same as Defense tab).
  if (code === 'CB' || code === 'DEF' || code === 'D' || code.includes('DEFEN')) return 'cb';
  return null;
}

function pickOpponent(rows: OpponentRow[], opponentName: string | null | undefined): OpponentRow | null {
  if (!rows.length) return null;
  const target = normalizeOpponentName(opponentName);
  if (!target && !opponentName) return null;
  return (
    rows.find((row) => soccerTeamsMatch(row.name, opponentName)) ??
    rows.find((row) => {
      const name = normalizeOpponentName(row.name);
      return Boolean(name && target && (name.includes(target) || target.includes(name)));
    }) ??
    null
  );
}

function fromMetric(row: SoccerDvpMetricRow | undefined): SoccerPropDvp {
  if (!row || row.rank == null || row.rank <= 0) return EMPTY;
  return {
    dvpRating: row.rank,
    dvpStatValue:
      row.perGame != null && Number.isFinite(row.perGame) ? Math.round(row.perGame * 100) / 100 : null,
    dvpFieldSize: row.rankedSize > 0 ? row.rankedSize : null,
  };
}

/** Opponent Breakdown “Goals Allowed” — season STE allowed goals rank/value. */
function lookupSteGoalsAllowed(
  payload: SoccerSteStatsPayload | undefined,
  opponentName: string | null | undefined
): SoccerPropDvp {
  if (!payload?.metrics?.goals) return EMPTY;
  const code = resolveSoccerSteTeamCode(opponentName, payload);
  if (!code) return EMPTY;
  const rank = payload.metrics.goals.ranks?.[code];
  if (rank == null || !Number.isFinite(rank) || rank <= 0) return EMPTY;
  const fromValues = payload.metrics.goals.values?.[code];
  const fromTeam = payload.teams?.find((t) => t.code === code)?.allowed?.goals;
  const raw =
    typeof fromValues === 'number' && Number.isFinite(fromValues)
      ? fromValues
      : typeof fromTeam === 'number' && Number.isFinite(fromTeam)
        ? fromTeam
        : null;
  const fieldSize = Math.max(
    Number(payload.teamCount) || 0,
    Object.keys(payload.metrics.goals.ranks || {}).length,
    Array.isArray(payload.teams) ? payload.teams.length : 0
  );
  return {
    dvpRating: Math.trunc(rank),
    dvpStatValue: raw != null ? Math.round(raw * 100) / 100 : null,
    dvpFieldSize: fieldSize > 0 ? fieldSize : null,
  };
}

/**
 * Load season DVP matrices + STE goals-allowed boards for the leagues on the props slate.
 * Request paths must pass `allowRebuild: false` — rebuilding from AF on a props GET
 * is what made `/props` sit on the skeleton for multiple seconds.
 */
export async function buildSoccerPropDvpIndex(
  leagueIds: number[],
  opts?: { allowRebuild?: boolean }
): Promise<SoccerPropDvpIndex> {
  const allowRebuild = opts?.allowRebuild === true;
  const unique = [...new Set(leagueIds.filter((id) => Number.isFinite(id) && id > 0))];
  const season = currentSoccerClubSeasonYear();
  const matrices = new Map<number, LeagueMatrix>();
  const steByLeague = new Map<number, SoccerSteStatsPayload>();

  await Promise.all(
    unique.map(async (leagueId) => {
      await Promise.all([
        (async () => {
          const league = soccerClubLeagueById(leagueId);
          for (const seasonYear of [season, season - 1]) {
            let cached = await readSoccerAfDvpMatrix(leagueId, seasonYear, 'season');
            if (!cached?.opponentRows?.length && allowRebuild) {
              // Cron / refresh only — never on the props paint request path.
              const built = await buildSoccerLeagueDvpMatrixFromAf({
                leagueId,
                seasonYear,
                timeframe: 'season',
                competitionName: league?.name || 'League',
                competitionCountry: league?.country || null,
              });
              if (!built.opponentRows.length) continue;
              cached = {
                fetchedAt: new Date().toISOString(),
                leagueId,
                seasonYear,
                timeframe: 'season',
                competitionName: league?.name || 'League',
                competitionCountry: league?.country || null,
                competitionLabel: built.competitionLabel,
                opponentsSampled: built.opponentsSampled,
                opponents: built.opponents,
                roles: built.roles,
                opponentRows: built.opponentRows,
                note: built.note,
              };
              await writeSoccerAfDvpMatrix(cached);
            }
            if (!cached?.opponentRows?.length) continue;
            matrices.set(leagueId, {
              leagueId,
              seasonYear,
              opponents: cached.opponentRows.map((row) => ({
                name: row.name,
                rowsByRole: row.rowsByRole as Partial<
                  Record<SoccerDvpRoleId, SoccerDvpMetricRow[]>
                >,
              })),
            });
            break;
          }
        })(),
        (async () => {
          for (const seasonYear of [season, season - 1]) {
            const ste = await readSoccerAfSteStats(leagueId, seasonYear, 0);
            if (!ste?.metrics?.goals) continue;
            steByLeague.set(leagueId, ste);
            break;
          }
        })(),
      ]);
    })
  );

  return {
    roleFor: soccerDvpRoleFromPosition,
    lookup: ({ leagueId, opponentName, role, stat }) => {
      // Goals → Opponent Breakdown goals allowed (team STE), not position DVP.
      if (stat === 'goals') {
        if (!leagueId) return EMPTY;
        return lookupSteGoalsAllowed(steByLeague.get(leagueId), opponentName);
      }
      if (!leagueId || !role) return EMPTY;
      const metric = STAT_TO_DVP_METRIC[stat];
      if (!metric) return EMPTY;
      const matrix = matrices.get(leagueId);
      if (!matrix) return EMPTY;
      const opponent = pickOpponent(matrix.opponents, opponentName);
      if (!opponent) return EMPTY;
      const rows = opponent.rowsByRole[role] || [];
      const hit = rows.find((row) => row.statKey === metric);
      return fromMetric(hit);
    },
  };
}

export function resolveSoccerLeagueId(
  leagueKey: string | null | undefined,
  leagueId?: number | null
): number | null {
  if (leagueId != null && Number.isFinite(leagueId) && leagueId > 0) {
    return soccerClubLeagueById(leagueId)?.leagueId ?? leagueId;
  }
  const key = String(leagueKey || '')
    .trim()
    .toLowerCase();
  return soccerClubLeagueByKey(key)?.leagueId ?? null;
}
