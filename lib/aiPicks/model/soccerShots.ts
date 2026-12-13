/**
 * Soccer shots / SOT projection for shadow: NegBin from per-90 × expected minutes,
 * with recent weighting, home/away, and accuracy shrinkage for SOT.
 */

import { clamp, countSideProbs, median, type SideProbs } from '@/lib/aiPicks/model/math';
import type { SoccerShotMarket } from '@/lib/aiPicks/soccer/leagues';
import type { SoccerAfPlayerGameLog } from '@/lib/soccer/clubTypes';

const RECENT_N = 8;
const PRIOR_N = 20;
const RECENT_WEIGHT = 0.65;
const MIN_MINUTES = 15;
const DEFAULT_DISP = 1.35;
const LEAGUE_SOT_ACCURACY = 0.32;

export type SoccerShotProjection = {
  mean: number;
  variance: number;
  dispersion: number;
  expectedMinutes: number;
  per90: number;
  sotAccuracy: number | null;
  gamesUsed: number;
};

function statOf(g: SoccerAfPlayerGameLog, market: SoccerShotMarket): number {
  const v = g.stats?.[market];
  return Number.isFinite(v) ? Number(v) : 0;
}

function eligible(g: SoccerAfPlayerGameLog): boolean {
  return Number(g.minutes) >= MIN_MINUTES;
}

function weightedPer90(games: SoccerAfPlayerGameLog[], market: SoccerShotMarket): { per90: number; n: number } {
  let shots = 0;
  let mins = 0;
  let n = 0;
  for (const g of games) {
    if (!eligible(g)) continue;
    shots += statOf(g, market);
    mins += g.minutes;
    n += 1;
  }
  if (mins < 90) return { per90: 0, n };
  return { per90: (shots / mins) * 90, n };
}

function expectedMinutes(games: SoccerAfPlayerGameLog[]): number {
  const recent = games.filter(eligible).slice(-RECENT_N);
  if (!recent.length) return 0;
  const avg = recent.reduce((s, g) => s + g.minutes, 0) / recent.length;
  return clamp(avg, 0, 95);
}

function sotAccuracy(games: SoccerAfPlayerGameLog[]): number {
  let shots = 0;
  let sot = 0;
  for (const g of games.filter(eligible).slice(-PRIOR_N)) {
    shots += statOf(g, 'total_shots');
    sot += statOf(g, 'shots_on_target');
  }
  if (shots < 8) return LEAGUE_SOT_ACCURACY;
  const raw = sot / shots;
  // Shrink toward league average.
  const n = Math.min(shots, 40);
  return (n / (n + 20)) * raw + (20 / (n + 20)) * LEAGUE_SOT_ACCURACY;
}

export type SoccerShotContext = {
  /** Multiplier on projected shots (team attack × opponent concede × home). */
  rateMult?: number;
  /** Override expected minutes when lineup role is known. */
  minutesOverride?: number | null;
};

/**
 * Project mean shots or SOT for a player from finished game logs only (as-of before match).
 */
export function projectSoccerShots(
  gamesAsc: SoccerAfPlayerGameLog[],
  market: SoccerShotMarket,
  ctx: SoccerShotContext = {}
): SoccerShotProjection | null {
  const games = [...gamesAsc].sort((a, b) => a.kickoffUnix - b.kickoffUnix);
  const recent = games.slice(-RECENT_N);
  const prior = games.slice(-(RECENT_N + PRIOR_N), -RECENT_N);
  const r = weightedPer90(recent, market === 'shots_on_target' ? 'total_shots' : market);
  const p = weightedPer90(prior.length ? prior : recent, market === 'shots_on_target' ? 'total_shots' : market);
  if (r.n + p.n < 3) return null;

  let per90 = r.n && p.n ? RECENT_WEIGHT * r.per90 + (1 - RECENT_WEIGHT) * p.per90 : r.per90 || p.per90;
  per90 *= ctx.rateMult ?? 1;

  const mins = ctx.minutesOverride != null && ctx.minutesOverride > 0 ? ctx.minutesOverride : expectedMinutes(games);
  if (!(mins > 0) || !(per90 >= 0)) return null;

  let mean = (per90 * mins) / 90;
  let accuracy: number | null = null;
  if (market === 'shots_on_target') {
    accuracy = sotAccuracy(games);
    mean *= accuracy;
  }

  const dispersion = DEFAULT_DISP;
  const variance = Math.max(mean * dispersion, mean * 1.05);
  return {
    mean,
    variance,
    dispersion,
    expectedMinutes: mins,
    per90,
    sotAccuracy: accuracy,
    gamesUsed: r.n + p.n,
  };
}

export function soccerShotSideProbs(proj: SoccerShotProjection, line: number): SideProbs {
  return countSideProbs(proj.mean, proj.variance, line);
}

/** League-level median shots per 90 among sample games (for diagnostics). */
export function leagueMedianShotsPer90(games: SoccerAfPlayerGameLog[], market: SoccerShotMarket): number | null {
  const rates: number[] = [];
  for (const g of games) {
    if (!eligible(g)) continue;
    rates.push((statOf(g, market) / g.minutes) * 90);
  }
  return median(rates);
}
