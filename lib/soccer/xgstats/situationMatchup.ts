import {
  loadSoccerDefenseShotChart,
  loadSoccerPlayerShotChart,
} from '@/lib/soccer/xgstats/shotChart';
import { xgstatsSeasonLabel } from '@/lib/soccer/xgstats/leagues';
import {
  SOCCER_SHOT_SITUATIONS,
  aggregateSituations,
  normalizeSituation,
  situationLabel,
  type SoccerShotSituation,
} from '@/lib/soccer/xgstats/situationStats';

export type { SoccerShotSituation } from '@/lib/soccer/xgstats/situationStats';
export { SOCCER_SHOT_SITUATIONS, SOCCER_SHOT_SITUATION_LABELS } from '@/lib/soccer/xgstats/situationStats';

export type SoccerSituationMatchupRow = {
  type: string;
  label: string;
  shots: number;
  sot: number;
  goals: number;
  xgSum: number;
  shotsPct: number | null;
  /** Shots allowed by opponent in this situation (season). */
  oppAllowed: number | null;
  /** 1 = allows fewest (toughest), N = most (easiest). */
  oppRank: number | null;
  leagueAvgAllowed: number | null;
  teamsCompared: number;
};

export type SoccerSituationMatchupPayload = {
  success: true;
  seasonLabel: string;
  playerName: string;
  teamName: string | null;
  leagueSlug: string | null;
  opponentName: string | null;
  opponentCode: string | null;
  teamsRanked: number;
  shotCount: number;
  rows: SoccerSituationMatchupRow[];
  empty?: boolean;
  message?: string;
};

function opponentCode(name: string | null | undefined): string | null {
  const n = String(name || '').trim();
  if (!n) return null;
  const words = n.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0]!.slice(0, 3).toUpperCase();
  const last = words[words.length - 1]!;
  if (last.length <= 3) return last.toUpperCase();
  return last.slice(0, 3).toUpperCase();
}

export async function loadSoccerSituationMatchup(opts: {
  playerName: string;
  teamName?: string | null;
  opponentTeam?: string | null;
  leagueId?: number | null;
  leagueName?: string | null;
  leagueSlug?: string | null;
}): Promise<SoccerSituationMatchupPayload> {
  const playerName = String(opts.playerName || '').trim();
  const opponentTeam = String(opts.opponentTeam || '').trim() || null;

  const playerChart = await loadSoccerPlayerShotChart({
    playerName,
    teamName: opts.teamName,
    leagueId: opts.leagueId,
    leagueName: opts.leagueName,
    leagueSlug: opts.leagueSlug,
  });

  const seasonLabel = playerChart.seasons?.[0] || xgstatsSeasonLabel() || '';

  const base = {
    success: true as const,
    seasonLabel,
    playerName: playerChart.playerName || playerName,
    teamName: playerChart.teamName,
    leagueSlug: playerChart.leagueSlug,
    opponentName: opponentTeam,
    opponentCode: opponentCode(opponentTeam),
    teamsRanked: 0,
    shotCount: playerChart.shotCount,
  };

  if (playerChart.empty || !playerChart.points.length) {
    return {
      ...base,
      rows: [],
      empty: true,
      message: playerChart.message || 'No situation data for this player.',
    };
  }

  const playerBuckets = aggregateSituations(playerChart.points);
  const totalShots = playerChart.points.length || 1;

  const oppBySit = new Map<
    string,
    { rank: number | null; teamsCompared: number; allowed: number; leagueAvg: number | null }
  >();
  let teamsRanked = 0;

  if (opponentTeam) {
    const defense = await loadSoccerDefenseShotChart({
      teamName: opponentTeam,
      leagueId: opts.leagueId,
      leagueName: opts.leagueName,
      leagueSlug: opts.leagueSlug ?? playerChart.leagueSlug,
    });
    teamsRanked = defense.teamsCompared || 0;

    if (Array.isArray(defense.situationRanks) && defense.situationRanks.length) {
      const compared = Math.max(
        teamsRanked,
        ...defense.situationRanks.map((r) => r.teamsCompared || 0)
      );
      teamsRanked = compared || teamsRanked;
      for (const r of defense.situationRanks) {
        const type = normalizeSituation(r.type);
        oppBySit.set(type, {
          rank: r.rank,
          teamsCompared: r.teamsCompared || compared,
          allowed: r.attempts,
          leagueAvg: r.leagueAvg ?? null,
        });
      }
    } else {
      // Cache miss / unsupported league — still surface allowed volume but no rank (NBA = N/A).
      const oppBuckets = aggregateSituations(defense.points || []);
      for (const [type, b] of oppBuckets) {
        oppBySit.set(type, {
          rank: null,
          teamsCompared: teamsRanked,
          allowed: b.shots,
          leagueAvg: null,
        });
      }
    }
  }

  const knownOrder = new Map(SOCCER_SHOT_SITUATIONS.map((s, i) => [s, i]));
  const rows: SoccerSituationMatchupRow[] = [...playerBuckets.entries()]
    .filter(([, b]) => b.shots > 0)
    .map(([type, b]) => {
      const opp = oppBySit.get(type);
      return {
        type,
        label: situationLabel(type),
        shots: b.shots,
        sot: b.sot,
        goals: b.goals,
        xgSum: Math.round(b.xgSum * 1000) / 1000,
        shotsPct: Math.round((b.shots / totalShots) * 1000) / 10,
        oppAllowed: opp?.allowed ?? null,
        oppRank: opp?.rank ?? null,
        leagueAvgAllowed: opp?.leagueAvg ?? null,
        teamsCompared: opp?.teamsCompared ?? 0,
      };
    })
    .sort((a, b) => {
      if (b.shots !== a.shots) return b.shots - a.shots;
      return (
        (knownOrder.get(a.type as SoccerShotSituation) ?? 99) -
        (knownOrder.get(b.type as SoccerShotSituation) ?? 99)
      );
    });

  return {
    ...base,
    teamsRanked,
    rows,
    empty: rows.length === 0,
    message: rows.length === 0 ? 'No situation data for this player.' : undefined,
  };
}
