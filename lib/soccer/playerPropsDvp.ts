/**
 * Props-page soccer Defence: same Defense VS Position ranks as the soccer dashboard
 * (API-Football season DVP matrix by role × opponent × metric).
 */

import { readSoccerAfDvpMatrix } from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerClubLeagueById,
  soccerClubLeagueByKey,
} from '@/lib/soccer/clubLeagues';
import type { SoccerDvpMetricRow, SoccerDvpRoleId } from '@/lib/soccerDvp';
import { normalizeSoccerOpponentKey } from '@/lib/soccer/teamNameMatch';

export type SoccerPropDvp = {
  dvpRating: number | null;
  dvpStatValue: number | null;
  dvpFieldSize: number | null;
};

const EMPTY: SoccerPropDvp = { dvpRating: null, dvpStatValue: null, dvpFieldSize: null };

/** Prop market → Defense-tab DVP metric (null = no Defence column for that market). */
const STAT_TO_DVP_METRIC: Record<string, string | null> = {
  total_shots: 'total_shots',
  shots_on_target: 'shots_on_target',
  goals: 'goals',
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
  if (
    code === 'ST' ||
    code === 'FWD' ||
    code === 'FW' ||
    code === 'CF' ||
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
  if (code === 'CB' || code === 'DEF' || code === 'D' || code.includes('DEFEN')) return 'cb';
  return null;
}

function pickOpponent(rows: OpponentRow[], opponentName: string | null | undefined): OpponentRow | null {
  const target = normalizeOpponentName(opponentName);
  if (!target || !rows.length) return null;
  return (
    rows.find((row) => normalizeOpponentName(row.name) === target) ??
    rows.find((row) => {
      const name = normalizeOpponentName(row.name);
      return Boolean(name && (name.includes(target) || target.includes(name)));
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

/**
 * Load season DVP matrices for the leagues on the props slate (current + prior season).
 */
export async function buildSoccerPropDvpIndex(leagueIds: number[]): Promise<SoccerPropDvpIndex> {
  const unique = [...new Set(leagueIds.filter((id) => Number.isFinite(id) && id > 0))];
  const season = currentSoccerClubSeasonYear();
  const matrices = new Map<number, LeagueMatrix>();

  await Promise.all(
    unique.map(async (leagueId) => {
      for (const seasonYear of [season, season - 1]) {
        const cached = await readSoccerAfDvpMatrix(leagueId, seasonYear, 'season');
        if (!cached?.opponentRows?.length) continue;
        matrices.set(leagueId, {
          leagueId,
          seasonYear,
          opponents: cached.opponentRows.map((row) => ({
            name: row.name,
            rowsByRole: row.rowsByRole as Partial<Record<SoccerDvpRoleId, SoccerDvpMetricRow[]>>,
          })),
        });
        break;
      }
    })
  );

  return {
    roleFor: soccerDvpRoleFromPosition,
    lookup: ({ leagueId, opponentName, role, stat }) => {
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
