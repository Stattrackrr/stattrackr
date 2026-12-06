/**
 * Soccer STE (Opponent Breakdown / Team Matchup) — client-safe shared types.
 * Mirrors NBA `teamSteStatsShared` with AF team-stat keys.
 */

export const SOCCER_STE_STAT_KEYS = [
  'goals',
  'shots_total',
  'shots_on_target',
  'shots_inside_box',
  'corners',
  'possession_pct',
  'passes_accurate',
  'fouls',
] as const;

export type SoccerSteStatKey = (typeof SOCCER_STE_STAT_KEYS)[number];

/** Keys shown on Team Matchup / Opponent Breakdown cards. */
export const SOCCER_STE_CARD_STAT_KEYS: readonly SoccerSteStatKey[] = [
  'goals',
  'shots_total',
  'shots_on_target',
  'shots_inside_box',
  'corners',
  'possession_pct',
  'passes_accurate',
  'fouls',
];

export const SOCCER_STE_STAT_LABELS: Record<SoccerSteStatKey, string> = {
  goals: 'Goals',
  shots_total: 'Shots',
  shots_on_target: 'Shots On Target',
  shots_inside_box: 'Shots In Box',
  corners: 'Corners',
  possession_pct: 'Possession %',
  passes_accurate: 'Accurate Passes',
  fouls: 'Fouls',
};

/** Lower is better for defense ranks (hardest = allows least). */
export const SOCCER_STE_ALLOWED_LOWER_IS_BETTER: Record<SoccerSteStatKey, boolean> = {
  goals: true,
  shots_total: true,
  shots_on_target: true,
  shots_inside_box: true,
  corners: true,
  possession_pct: true,
  passes_accurate: true,
  fouls: true,
};

/** Higher is better for offense ranks. */
export const SOCCER_STE_FOR_HIGHER_IS_BETTER: Record<SoccerSteStatKey, boolean> = {
  goals: true,
  shots_total: true,
  shots_on_target: true,
  shots_inside_box: true,
  corners: true,
  possession_pct: true,
  passes_accurate: true,
  fouls: false,
};

export type SoccerSteAverages = Record<SoccerSteStatKey, number>;

export type SoccerSteTeamSlice = {
  code: string;
  teamId: number;
  name: string;
  logo: string | null;
  games: number;
  offense: SoccerSteAverages;
  allowed: SoccerSteAverages;
};

export type SoccerSteMetricBlock = {
  values: Record<string, number>;
  ranks: Record<string, number>;
};

export type SoccerSteStatsPayload = {
  year: number;
  seasonLabel: string;
  window: number;
  leagueId: number;
  leagueName: string;
  generatedAt: string;
  source: string;
  teamCount: number;
  names: Record<string, string>;
  games: Record<string, number>;
  totalGames: Record<string, number>;
  metrics: Record<SoccerSteStatKey, SoccerSteMetricBlock>;
  forMetrics: Record<SoccerSteStatKey, SoccerSteMetricBlock>;
  teams: SoccerSteTeamSlice[];
};

export function soccerSteTeamCode(teamId: number | string | null | undefined): string {
  const n = Number(teamId);
  return Number.isFinite(n) && n > 0 ? String(Math.trunc(n)) : '';
}

export function normalizeSoccerSteTeamName(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|afc|cf|sc)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveSoccerSteTeamCode(
  nameOrId: string | number | null | undefined,
  payload?: Pick<SoccerSteStatsPayload, 'names' | 'teams'> | null
): string | null {
  if (nameOrId == null) return null;
  if (typeof nameOrId === 'number' || /^\d+$/.test(String(nameOrId).trim())) {
    const code = soccerSteTeamCode(nameOrId);
    return code || null;
  }
  const want = normalizeSoccerSteTeamName(String(nameOrId));
  if (!want) return null;
  if (payload?.teams?.length) {
    const exact = payload.teams.find((t) => normalizeSoccerSteTeamName(t.name) === want);
    if (exact) return exact.code;
    const soft = payload.teams.find((t) => {
      const n = normalizeSoccerSteTeamName(t.name);
      return n.includes(want) || want.includes(n);
    });
    if (soft) return soft.code;
  }
  if (payload?.names) {
    for (const [code, name] of Object.entries(payload.names)) {
      const n = normalizeSoccerSteTeamName(name);
      if (n === want || n.includes(want) || want.includes(n)) return code;
    }
  }
  return null;
}

/** Plain-language side labels for Team Matchup (NBA World Cup style). */
export function soccerSteMatchupSideLabels(statKey: SoccerSteStatKey): {
  team: string;
  opponent: string;
} {
  switch (statKey) {
    case 'goals':
      return { team: 'Scores', opponent: 'Concedes' };
    case 'shots_total':
      return { team: 'Takes', opponent: 'Allows' };
    case 'shots_on_target':
      return { team: 'On target', opponent: 'Allows' };
    case 'shots_inside_box':
      return { team: 'In box', opponent: 'Allows' };
    case 'corners':
      return { team: 'Wins', opponent: 'Allows' };
    case 'possession_pct':
      return { team: 'Holds', opponent: 'Allows' };
    case 'passes_accurate':
      return { team: 'Completes', opponent: 'Allows' };
    case 'fouls':
      return { team: 'Commits', opponent: 'Draws' };
    default:
      return { team: 'For', opponent: 'Faces' };
  }
}
