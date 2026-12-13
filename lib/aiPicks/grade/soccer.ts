/**
 * Grade soccer shadow legs from AF finished player game logs (shots / SOT).
 */

import { isSoccerPropMarket } from '@/lib/aiPicks/markets';
import type { LegGrade } from '@/lib/aiPicks/grade/rules';
import type { AiPickLeg } from '@/lib/aiPicks/types';
import { readSoccerAfPlayerLogs } from '@/lib/soccer/clubCache';

const MIN_PLAY_MS = 70 * 60 * 1000;

function resultValue(leg: AiPickLeg, stats: Record<string, number>): number | null {
  if (!isSoccerPropMarket(leg.market)) return null;
  const v = stats[leg.market];
  return Number.isFinite(v) ? Number(v) : null;
}

function gradeOu(side: string, line: number | null, value: number): LegGrade {
  if (line == null) return { status: 'void', value, note: 'No line' };
  if (value === line) return { status: 'push', value, note: `Hit ${value} = ${line}` };
  const won = side === 'over' ? value > line : value < line;
  return {
    status: won ? 'win' : 'loss',
    value,
    note: `${value} vs ${side} ${line}`,
  };
}

/**
 * Grade one soccer leg if the player's finished log for this fixture is present.
 * event_key is oddsnet id — we match by kickoff window + opponent/team when AF fixture id differs.
 */
export async function gradeSoccerLeg(leg: AiPickLeg, nowMs: number): Promise<LegGrade | null> {
  if (leg.sport !== 'soccer' || !isSoccerPropMarket(leg.market)) return null;
  if (!leg.playerId) return { status: 'void', value: null, note: 'Missing player id' };
  const startMs = Date.parse(leg.startsAt);
  if (!Number.isFinite(startMs) || nowMs < startMs + MIN_PLAY_MS) return null;

  const logs = await readSoccerAfPlayerLogs(leg.playerId);
  if (!logs?.games?.length) return null;

  // Oddsnet event_key ≠ AF fixture id — match finished log by tip (±3h), else calendar day.
  const day = leg.startsAt.slice(0, 10);
  const game =
    logs.games.find((g) => Math.abs(g.kickoffUnix * 1000 - startMs) <= 3 * 60 * 60 * 1000) ||
    logs.games.find((g) => g.date?.startsWith(day));
  if (!game) return null;
  if (game.minutes <= 0) {
    return { status: 'void', value: 0, note: 'Did not play' };
  }

  const value = resultValue(leg, game.stats || {});
  if (value == null) return null;
  if (leg.side === 'over' || leg.side === 'under') return gradeOu(leg.side, leg.line, value);
  return { status: 'void', value, note: `Unsupported side ${leg.side}` };
}
