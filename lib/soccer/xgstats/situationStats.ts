import { isGoalOutcome, isSotOutcome } from '@/lib/soccer/xgstats/zones';
import type { SoccerShotChartPoint } from '@/lib/soccer/xgstats/types';
import type { XgstatsShot } from '@/lib/soccer/xgstats/types';

export const SOCCER_SHOT_SITUATIONS = [
  'open_play',
  'fast_break',
  'set_piece',
  'corner',
  'free_kick',
  'penalty',
  'throw_in',
] as const;

export type SoccerShotSituation = (typeof SOCCER_SHOT_SITUATIONS)[number];

export const SOCCER_SHOT_SITUATION_LABELS: Record<SoccerShotSituation, string> = {
  open_play: 'Open Play',
  fast_break: 'Fast Break',
  set_piece: 'Set Piece',
  corner: 'Corner',
  free_kick: 'Free Kick',
  penalty: 'Penalty',
  throw_in: 'Throw-In',
};

export type SituationBucket = { shots: number; sot: number; goals: number; xgSum: number };

export function normalizeSituation(raw: string | null | undefined): string {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return s || 'unknown';
}

export function situationLabel(type: string): string {
  if (type in SOCCER_SHOT_SITUATION_LABELS) {
    return SOCCER_SHOT_SITUATION_LABELS[type as SoccerShotSituation];
  }
  return type
    .split('_')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function emptyBucket(): SituationBucket {
  return { shots: 0, sot: 0, goals: 0, xgSum: 0 };
}

export function aggregateSituations(
  points: Array<Pick<SoccerShotChartPoint, 'situation' | 'outcome' | 'xg'> | XgstatsShot>
): Map<string, SituationBucket> {
  const map = new Map<string, SituationBucket>();
  for (const p of points) {
    const key = normalizeSituation(p.situation);
    const b = map.get(key) || emptyBucket();
    b.shots += 1;
    if (isSotOutcome(p.outcome)) b.sot += 1;
    if (isGoalOutcome(p.outcome)) b.goals += 1;
    b.xgSum += Number(p.xg) || 0;
    map.set(key, b);
  }
  return map;
}

/** Rank clubs by shots allowed in each situation. #1 = fewest allowed (toughest D). */
export function buildLeagueSituationDefenseRanks(
  shotsByTeam: Map<string, XgstatsShot[]>,
  teamNorm: string
): Array<{
  type: string;
  label: string;
  attempts: number;
  rank: number | null;
  teamsCompared: number;
  leagueAvg: number | null;
}> {
  const attemptsBySituation = new Map<string, Map<string, number>>();
  for (const [team, shots] of shotsByTeam) {
    for (const shot of shots) {
      const sit = normalizeSituation(shot.situation);
      const byTeam = attemptsBySituation.get(sit) || new Map<string, number>();
      byTeam.set(team, (byTeam.get(team) || 0) + 1);
      attemptsBySituation.set(sit, byTeam);
    }
  }

  const rows: Array<{
    type: string;
    label: string;
    attempts: number;
    rank: number | null;
    teamsCompared: number;
    leagueAvg: number | null;
  }> = [];

  for (const [sit, byTeam] of attemptsBySituation) {
    const scored = [...byTeam.entries()]
      .map(([key, attempts]) => ({ key, attempts }))
      .filter((x) => x.attempts > 0)
      .sort((a, b) => a.attempts - b.attempts);

    const rankByKey = new Map<string, number>();
    let pos = 0;
    while (pos < scored.length) {
      let end = pos;
      while (end + 1 < scored.length && scored[end + 1]!.attempts === scored[pos]!.attempts) {
        end += 1;
      }
      const rank = pos + 1;
      for (let i = pos; i <= end; i += 1) rankByKey.set(scored[i]!.key, rank);
      pos = end + 1;
    }

    const attempts = byTeam.get(teamNorm) || 0;
    const sum = scored.reduce((acc, x) => acc + x.attempts, 0);
    const leagueAvg =
      scored.length > 0 ? Math.round((sum / scored.length) * 10) / 10 : null;
    rows.push({
      type: sit,
      label: situationLabel(sit),
      attempts,
      rank: attempts > 0 ? rankByKey.get(teamNorm) ?? null : null,
      teamsCompared: scored.length,
      leagueAvg,
    });
  }

  return rows.sort((a, b) => b.attempts - a.attempts || a.label.localeCompare(b.label));
}
