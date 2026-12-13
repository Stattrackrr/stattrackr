import { nblClosingLine } from '@/lib/aiPicks/grade/closing';
import { nbaClosingFromBoard } from '@/lib/aiPicks/grade/nbaClosing';
import { gradeSoccerLeg } from '@/lib/aiPicks/grade/soccer';
import { getNbaOddsCache } from '@/lib/nba/dash/odds';
import { gradeNblLeg, NblResultsSource } from '@/lib/aiPicks/grade/nbl';
import { gradeNbaLeg, NbaResultsSource } from '@/lib/aiPicks/grade/nba';
import type { LegGrade } from '@/lib/aiPicks/grade/rules';
import { gradeTennisLeg, loadTennisLogs, loadTennisLogsWithFreshResults } from '@/lib/aiPicks/grade/tennis';
import { writeLegClosing } from '@/lib/aiPicks/quotes/closingWrite';
import {
  finishRun,
  listLegsMissingClosing,
  listPendingLegsStartedBefore,
  listPendingPicks,
  listWatchRowsToGrade,
  saveLegGrade,
  savePickSettlement,
  saveWatchGrade,
  startRun,
  type WatchRow,
} from '@/lib/aiPicks/server';
import { readNblPlayerPropSnapshotByKeyAsync } from '@/lib/nbl/playerPropSnapshots';
import { settlePick } from '@/lib/aiPicks/settle';
import { isNblGameMarket } from '@/lib/aiPicks/markets';
import type { AiPickLeg } from '@/lib/aiPicks/types';

/** Shortest a leg can be in play before results are worth checking. Tennis finishes faster than NBA. */
const MIN_PLAY_MS = 75 * 60 * 1000;
/** Challenger matches can finish in ~70 minutes; start chasing results after 30. */
const TENNIS_MIN_PLAY_MS = 30 * 60 * 1000;
const CLOSING_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
/** The NBA board drops a game 6 hours after tip. */
const NBA_CLOSING_WINDOW_MS = 6 * 60 * 60 * 1000;

export type GradeRunSummary = {
  legsChecked: number;
  legsGraded: number;
  picksSettled: number;
  closingCaptured: number;
  watchGraded: number;
  errors: string[];
};

async function gradeLeg(
  leg: AiPickLeg,
  ctx: {
    nbl: NblResultsSource;
    nba: NbaResultsSource;
    tennisLogs: Awaited<ReturnType<typeof loadTennisLogs>>;
    tennisUnplayed?: Map<string, string>;
    nowMs: number;
  }
): Promise<LegGrade | null> {
  if (leg.sport === 'nbl') return gradeNblLeg(leg, ctx.nbl, ctx.nowMs);
  if (leg.sport === 'nba') return gradeNbaLeg(leg, ctx.nba, ctx.nowMs);
  if (leg.sport === 'tennis') return gradeTennisLeg(leg, ctx.tennisLogs, ctx.nowMs, ctx.tennisUnplayed);
  if (leg.sport === 'soccer') return gradeSoccerLeg(leg, ctx.nowMs);
  return null;
}

async function captureClosingLines(nowMs: number, summary: GradeRunSummary): Promise<void> {
  const legs = await listLegsMissingClosing(
    'nbl',
    new Date(nowMs - CLOSING_LOOKBACK_MS).toISOString(),
    new Date(nowMs - 10 * 60 * 1000).toISOString()
  );
  for (const leg of legs) {
    try {
      const snap = await readNblPlayerPropSnapshotByKeyAsync(leg.eventKey);
      const close = await nblClosingLine(leg);
      if (!close?.price || !snap?.capturedAt) continue;
      const result = await writeLegClosing(leg.id, {
        line: close.line,
        price: close.price,
        source: 'grade_backfill',
        oddsAt: snap.capturedAt,
      });
      if (result === 'saved') summary.closingCaptured += 1;
    } catch (e) {
      summary.errors.push(`closing ${leg.id}: ${(e as Error).message}`);
    }
  }

  // NBA: the board holds a started game's last pre-tip prices for 6 hours.
  const nbaLegs = await listLegsMissingClosing(
    'nba',
    new Date(nowMs - NBA_CLOSING_WINDOW_MS).toISOString(),
    new Date(nowMs - 10 * 60 * 1000).toISOString(),
    'closing_price'
  );
  if (!nbaLegs.length) return;
  const board = await getNbaOddsCache();
  const byId = new Map((board?.games ?? []).map((g) => [g.gameId, g]));
  // Only the board's own fetch time counts — never grade cron wall-clock.
  const boardAsOf = board?.oddsNetFetchedAt ?? board?.lastUpdated ?? null;
  if (!boardAsOf) return;
  for (const leg of nbaLegs) {
    try {
      const game = byId.get(leg.eventKey);
      const close = game ? nbaClosingFromBoard(leg, game) : null;
      if (!close?.price) continue;
      const result = await writeLegClosing(leg.id, {
        line: close.line,
        price: close.price,
        source: 'grade_backfill',
        oddsAt: boardAsOf,
      });
      if (result === 'saved') summary.closingCaptured += 1;
    } catch (e) {
      summary.errors.push(`closing ${leg.id}: ${(e as Error).message}`);
    }
  }
}

/** A watched play in leg form, so the same graders score it. */
export function watchAsLeg(row: WatchRow): AiPickLeg | null {
  if (!row.event_label) return null;
  if (!row.player_id && !((row.sport === 'nbl' || row.sport === 'nba') && isNblGameMarket(row.market))) return null;
  return {
    id: row.candidate_key,
    pickId: '',
    legIndex: 0,
    sport: row.sport,
    eventKey: row.event_key,
    eventLabel: row.event_label,
    startsAt: row.starts_at,
    market: row.market,
    marketKind: (row.market_kind ?? 'main') as AiPickLeg['marketKind'],
    player: row.player,
    playerId: row.player_id ?? null,
    team: row.team ?? null,
    side: row.side as AiPickLeg['side'],
    line: row.line == null ? null : Number(row.line),
    price: Number(row.best_price ?? 0),
    bookmaker: row.bookmaker ?? '',
    modelProb: row.model_prob == null ? null : Number(row.model_prob),
    status: 'pending',
    resultValue: null,
    resultNote: null,
    closingLine: null,
    closingPrice: null,
    gradedAt: null,
  };
}

/** Grade watched plays (posted or not) so learning sees every result, not just the posted few. */
async function gradeWatchlist(ctx: { nbl: NblResultsSource; nba: NbaResultsSource; nowMs: number }, summary: GradeRunSummary): Promise<void> {
  const rows = await listWatchRowsToGrade(new Date(ctx.nowMs - MIN_PLAY_MS).toISOString());
  const nowIso = new Date(ctx.nowMs).toISOString();
  const legs: AiPickLeg[] = [];
  for (const row of rows) {
    const leg = watchAsLeg(row);
    if (leg) legs.push(leg);
    // Rows without the ids to grade them (older rows) are closed out as void.
    else await saveWatchGrade(row.candidate_key, { status: 'void', value: null }, nowIso);
  }
  const tennisLogs = await loadTennisLogs(legs.filter((l) => l.sport === 'tennis'));
  for (const leg of legs) {
    try {
      const grade = await gradeLeg(leg, { nbl: ctx.nbl, nba: ctx.nba, tennisLogs, nowMs: ctx.nowMs });
      if (!grade) continue;
      await saveWatchGrade(leg.id, { status: grade.status, value: grade.value }, nowIso);
      summary.watchGraded += 1;
    } catch (e) {
      summary.errors.push(`watch ${leg.id}: ${(e as Error).message}`);
    }
  }
}

async function gradeAndSettleLegs(
  legs: AiPickLeg[],
  nowMs: number,
  summary: GradeRunSummary,
  opts: { settleAllPendingPicks: boolean; captureClosing: boolean; gradeWatch: boolean }
): Promise<void> {
  const nowIso = new Date(nowMs).toISOString();
  summary.legsChecked = legs.length;
  const tennis = await loadTennisLogsWithFreshResults(legs, nowMs);
  const ctx = {
    nbl: new NblResultsSource(),
    nba: new NbaResultsSource(),
    tennisLogs: tennis.logs,
    tennisUnplayed: tennis.unplayed,
    nowMs,
  };
  for (const leg of legs) {
    try {
      const grade = await gradeLeg(leg, ctx);
      if (!grade) continue;
      await saveLegGrade(leg.id, grade, nowIso);
      summary.legsGraded += 1;
    } catch (e) {
      summary.errors.push(`leg ${leg.id}: ${(e as Error).message}`);
    }
  }

  if (opts.settleAllPendingPicks) {
    for (const pick of await listPendingPicks()) {
      const settled = settlePick(pick, pick.legs);
      if (settled.status === 'pending') continue;
      await savePickSettlement(pick.id, settled.status, settled.profitUnits, nowIso);
      summary.picksSettled += 1;
    }
  } else {
    // Tennis-only: settle picks that include a tennis leg we may have just graded.
    const pickIds = new Set(legs.map((l) => l.pickId).filter(Boolean));
    for (const pick of await listPendingPicks()) {
      if (!pickIds.has(pick.id) && !pick.legs.some((l) => l.sport === 'tennis')) continue;
      const settled = settlePick(pick, pick.legs);
      if (settled.status === 'pending') continue;
      await savePickSettlement(pick.id, settled.status, settled.profitUnits, nowIso);
      summary.picksSettled += 1;
    }
  }

  if (opts.captureClosing) await captureClosingLines(nowMs, summary);
  if (opts.gradeWatch) {
    try {
      await gradeWatchlist({ nbl: ctx.nbl, nba: ctx.nba, nowMs }, summary);
    } catch (e) {
      summary.errors.push(`watchlist: ${(e as Error).message}`);
    }
  }
}

/**
 * Tennis-only fast grade: ESPN + DeepCourt + api-tennis for pending tennis legs.
 * Runs on a tighter cron than the full multi-sport grader.
 */
export async function gradeTennisAiPicks(nowMs = Date.now()): Promise<GradeRunSummary> {
  const summary: GradeRunSummary = { legsChecked: 0, legsGraded: 0, picksSettled: 0, closingCaptured: 0, watchGraded: 0, errors: [] };
  const runId = await startRun('grade', 'tennis');
  try {
    const legs = (await listPendingLegsStartedBefore(new Date(nowMs - TENNIS_MIN_PLAY_MS).toISOString()))
      .filter((leg) => leg.sport === 'tennis' && Date.parse(leg.startsAt) <= nowMs - TENNIS_MIN_PLAY_MS);
    await gradeAndSettleLegs(legs, nowMs, summary, {
      settleAllPendingPicks: false,
      captureClosing: false,
      gradeWatch: false,
    });
    await finishRun(runId, {
      considered: summary.legsChecked,
      graded: summary.legsGraded,
      summary: { ...summary },
      error: summary.errors.length ? summary.errors.slice(0, 5).join(' | ') : null,
    });
    return summary;
  } catch (e) {
    const message = (e as Error).message;
    summary.errors.push(message);
    await finishRun(runId, { considered: summary.legsChecked, graded: summary.legsGraded, summary: { ...summary }, error: message });
    return summary;
  }
}

/** Grade every started pending leg, settle picks whose legs are done, and log the run. */
export async function gradeAiPicks(nowMs = Date.now()): Promise<GradeRunSummary> {
  const summary: GradeRunSummary = { legsChecked: 0, legsGraded: 0, picksSettled: 0, closingCaptured: 0, watchGraded: 0, errors: [] };
  const runId = await startRun('grade');
  try {
    const legs = (await listPendingLegsStartedBefore(new Date(nowMs - TENNIS_MIN_PLAY_MS).toISOString())).filter((leg) => {
      const minAge = leg.sport === 'tennis' ? TENNIS_MIN_PLAY_MS : MIN_PLAY_MS;
      return Date.parse(leg.startsAt) <= nowMs - minAge;
    });
    await gradeAndSettleLegs(legs, nowMs, summary, {
      settleAllPendingPicks: true,
      captureClosing: true,
      gradeWatch: true,
    });
    await finishRun(runId, {
      considered: summary.legsChecked,
      graded: summary.legsGraded,
      summary: { ...summary },
      error: summary.errors.length ? summary.errors.slice(0, 5).join(' | ') : null,
    });
    return summary;
  } catch (e) {
    const message = (e as Error).message;
    summary.errors.push(message);
    await finishRun(runId, { considered: summary.legsChecked, graded: summary.legsGraded, summary: { ...summary }, error: message });
    return summary;
  }
}
