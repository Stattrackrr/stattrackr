/**
 * Box-score usage, used when the advanced row is missing.
 * USG% = 100 × ((FGA + 0.44×FTA + TOV) × (Tm MP / 5)) / (MP × (Tm FGA + 0.44×Tm FTA + Tm TOV))
 */

const FT_WEIGHT = 0.44;

export type NbaUsageTeamTotals = {
  minutes: number;
  fga: number;
  fta: number;
  tov: number;
};

const finite = (n: number) => Number.isFinite(n);

export function nbaUsagePct(input: {
  mp: number;
  fga: number;
  fta: number;
  tov: number;
  teamMp: number;
  teamFga: number;
  teamFta: number;
  teamTov: number;
}): number | null {
  const { mp, fga, fta, tov, teamMp, teamFga, teamFta, teamTov } = input;
  if (![mp, fga, fta, tov, teamMp, teamFga, teamFta, teamTov].every(finite)) return null;
  if (mp <= 0 || teamMp <= 0) return null;
  const playerPlays = fga + FT_WEIGHT * fta + tov;
  const teamPlays = teamFga + FT_WEIGHT * teamFta + teamTov;
  if (teamPlays <= 0) return null;
  return (100 * playerPlays * (teamMp / 5)) / (mp * teamPlays);
}

export function nbaUsageFromBox(
  row: {
    minutes?: number | null;
    fgAttempted?: number | null;
    ftAttempted?: number | null;
    turnovers?: number | null;
  },
  team: NbaUsageTeamTotals | undefined
): number | null {
  if (!team) return null;
  const usage = nbaUsagePct({
    mp: Number(row.minutes),
    fga: Number(row.fgAttempted),
    fta: Number(row.ftAttempted),
    tov: Number(row.turnovers),
    teamMp: team.minutes,
    teamFga: team.fga,
    teamFta: team.fta,
    teamTov: team.tov,
  });
  return usage == null ? null : Math.round(usage * 10) / 10;
}
