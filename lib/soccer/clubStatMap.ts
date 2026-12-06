/**
 * Map API-Football /fixtures/players stats → soccerPlayerStatCatalog keys
 * (and extras the chart can still surface).
 */

import type { AfPlayerStatBlock } from '@/lib/soccer/apiFootball';
import type { PlayerMatchStats, PlayerStatCategory, PlayerStatRow } from '@/lib/soccerPlayerStatsScrape';
import type { SoccerAfPlayerGameLog } from '@/lib/soccer/clubTypes';

function n(value: number | null | undefined): number {
  return Number.isFinite(value as number) ? Number(value) : 0;
}

function passAccuracyNumber(raw: number | string | null | undefined): number {
  if (raw == null) return 0;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const cleaned = String(raw).replace('%', '').trim();
  const v = Number.parseFloat(cleaned);
  return Number.isFinite(v) ? v : 0;
}

/** Flat stats object used in AF player game logs. */
export function mapAfPlayerBlockToCatalogStats(stat: AfPlayerStatBlock | null | undefined): Record<string, number> {
  if (!stat) return {};
  const passesTotal = n(stat.passes?.total);
  const passAccuracyPct = passAccuracyNumber(stat.passes?.accuracy);
  const passesAccurate =
    passesTotal > 0 && passAccuracyPct > 0 ? Math.round((passesTotal * passAccuracyPct) / 100) : 0;

  const position = String(stat.games?.position || '')
    .trim()
    .toLowerCase();
  const isGoalkeeper =
    position === 'g' || position === 'gk' || position.startsWith('goalkeeper') || position.startsWith('keeper');

  const out: Record<string, number> = {
    minutes_played: n(stat.games?.minutes),
    goals: n(stat.goals?.total),
    assists: n(stat.goals?.assists),
    total_shots: n(stat.shots?.total),
    shots_on_target: n(stat.shots?.on),
    accurate_passes: passesAccurate,
    passes_total: passesTotal,
    key_passes: n(stat.passes?.key),
    pass_accuracy_pct: passAccuracyPct,
    tackles_won: n(stat.tackles?.total),
    blocks: n(stat.tackles?.blocks),
    interceptions: n(stat.tackles?.interceptions),
    duels_won: n(stat.duels?.won),
    duels_total: n(stat.duels?.total),
    successful_dribbles: n(stat.dribbles?.success),
    dribbles_attempted: n(stat.dribbles?.attempts),
    fouls_committed: n(stat.fouls?.committed),
    fouls_suffered: n(stat.fouls?.drawn),
    yellow_cards: n(stat.cards?.yellow),
    red_cards: n(stat.cards?.red),
    offsides: n(stat.offsides),
    penalty_scored: n(stat.penalty?.scored),
    penalty_missed: n(stat.penalty?.missed),
    penalty_saved: n(stat.penalty?.saved),
    rating: stat.games?.rating ? Number(stat.games.rating) || 0 : 0,
  };

  // Never coerce missing keeper fields to 0 for outfield players — that flips the chart into GK mode.
  if (isGoalkeeper || stat.goals?.saves != null) {
    out.goalkeeper_saves = n(stat.goals?.saves);
  }
  if (isGoalkeeper || stat.goals?.conceded != null) {
    out.goals_conceded = n(stat.goals?.conceded);
  }

  return out;
}

export function mapAfTeamStatRows(
  rows: Array<{ type: string; value: number | string | null }>
): Record<string, number | null> {
  const byType = new Map<string, number | null>();
  for (const s of rows) {
    const label = String(s.type || '')
      .trim()
      .toLowerCase();
    if (!label) continue;
    if (typeof s.value === 'number') {
      byType.set(label, Number.isFinite(s.value) ? s.value : null);
      continue;
    }
    if (s.value == null) {
      byType.set(label, null);
      continue;
    }
    const cleaned = String(s.value).replace('%', '').trim();
    const num = Number.parseFloat(cleaned);
    byType.set(label, Number.isFinite(num) ? num : null);
  }
  const get = (...labels: string[]) => {
    for (const label of labels) {
      const v = byType.get(label.toLowerCase());
      if (v != null) return v;
    }
    return null;
  };
  return {
    shots_total: get('total shots'),
    shots_on_target: get('shots on goal'),
    shots_off_target: get('shots off goal'),
    shots_blocked: get('blocked shots'),
    shots_inside_box: get('shots insidebox'),
    shots_outside_box: get('shots outsidebox'),
    corners: get('corner kicks'),
    offsides: get('offsides'),
    fouls: get('fouls'),
    yellow_cards: get('yellow cards'),
    red_cards: get('red cards'),
    saves: get('goalkeeper saves'),
    possession_pct: get('ball possession'),
    passes_total: get('total passes'),
    passes_accurate: get('passes accurate'),
  };
}

function toStatStrings(stats: Record<string, number>): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [key, value] of Object.entries(stats)) {
    if (!Number.isFinite(value)) continue;
    out[key] = String(value);
  }
  return out;
}

function makeRow(stats: Record<string, number>, position: string | null | undefined): PlayerStatRow {
  return {
    player: null,
    rawCells: [],
    stats: toStatStrings(stats),
    position: position ?? null,
    positionRaw: position ?? null,
  };
}

function statsToCategoryRows(
  stats: Record<string, number>,
  position: string | null | undefined
): Partial<Record<PlayerStatCategory, PlayerStatRow>> {
  // Chart scans categories in order; put the full flat map under `top` / `general`.
  const full = makeRow(stats, position);
  return {
    top: full,
    shots: makeRow(
      {
        total_shots: stats.total_shots,
        shots_on_target: stats.shots_on_target,
      },
      position
    ),
    attack: makeRow(
      {
        goals: stats.goals,
        assists: stats.assists,
        total_shots: stats.total_shots,
        shots_on_target: stats.shots_on_target,
        successful_dribbles: stats.successful_dribbles,
        fouls_suffered: stats.fouls_suffered,
      },
      position
    ),
    passes: makeRow(
      {
        accurate_passes: stats.accurate_passes,
        passes_total: stats.passes_total,
        key_passes: stats.key_passes,
      },
      position
    ),
    defense: makeRow(
      {
        tackles_won: stats.tackles_won,
        interceptions: stats.interceptions,
        duels_won: stats.duels_won,
        fouls_committed: stats.fouls_committed,
        fouls_suffered: stats.fouls_suffered,
        yellow_cards: stats.yellow_cards,
        red_cards: stats.red_cards,
      },
      position
    ),
    goalkeeping: makeRow(
      {
        goalkeeper_saves: stats.goalkeeper_saves,
        goals_conceded: stats.goals_conceded,
        goals_prevented: stats.goals_prevented,
        xgot_faced: stats.xgot_faced,
        punches: stats.punches,
        throws: stats.throws,
        act_as_sweeper: stats.act_as_sweeper,
      },
      position
    ),
    general: full,
  };
}

/** Convert AF game logs into Soccerway-shaped PlayerMatchStats for existing chart UI. */
export function afGameLogsToPlayerMatchStats(games: SoccerAfPlayerGameLog[]): PlayerMatchStats[] {
  return games
    .filter((g) => (g.minutes ?? 0) > 0)
    .map((g) => ({
      matchId: String(g.fixtureId),
      summaryPath: '',
      kickoffUnix: g.kickoffUnix || null,
      opponent: g.opponentName,
      opponentLogoUrl: g.opponentLogoUrl,
      competitionName: g.leagueName,
      competitionCountry: null,
      venue: g.venue,
      scoreline: g.scoreline,
      result: g.result,
      position: g.position,
      positionRaw: g.position,
      categories: statsToCategoryRows(g.stats, g.position),
    }));
}
