import type { AfStandingRow, AfStandingSideStats } from '@/lib/soccer/apiFootball';
import type { SoccerAfStandingTeamRow } from '@/lib/soccer/clubTypes';

function mapStandingSide(side: AfStandingSideStats | undefined) {
  if (!side) return undefined;
  return {
    played: side.played ?? 0,
    win: side.win ?? 0,
    draw: side.draw ?? 0,
    loss: side.lose ?? 0,
    goals_for: side.goals?.for ?? 0,
    goals_against: side.goals?.against ?? 0,
  };
}

export function flattenAfStandings(raw: AfStandingRow[][] | AfStandingRow[] | unknown): AfStandingRow[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length === 0) return [];
  if (Array.isArray(raw[0])) {
    return (raw as AfStandingRow[][]).flat().filter(Boolean);
  }
  return raw as AfStandingRow[];
}

export function mapAfStandingsToRows(rows: AfStandingRow[]): SoccerAfStandingTeamRow[] {
  return rows
    .filter((r) => r?.team?.id)
    .map((r) => ({
      pos: r.rank,
      teamId: r.team.id,
      team: r.team.name,
      teamLogo: r.team.logo || null,
      played: r.all?.played ?? 0,
      win: r.all?.win ?? 0,
      draw: r.all?.draw ?? 0,
      loss: r.all?.lose ?? 0,
      goals_for: r.all?.goals?.for ?? 0,
      goals_against: r.all?.goals?.against ?? 0,
      goal_diff: r.goalsDiff ?? (r.all?.goals?.for ?? 0) - (r.all?.goals?.against ?? 0),
      points: r.points ?? 0,
      form: r.form ?? null,
      group: r.group ?? null,
      home: mapStandingSide(r.home),
      away: mapStandingSide(r.away),
    }))
    .sort((a, b) => a.pos - b.pos || b.points - a.points);
}
