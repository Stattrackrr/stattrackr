import { calculateImpliedProbabilities } from '@/lib/impliedProbability';

/**
 * The props board's default "best to worst" order, shared by the props page and the
 * plan page's "top prop today": a full last-10 sample first, then L10 hit rate, L5 hit
 * rate, opponent rank (lower = softer matchup) and finally the market's implied chance.
 * Client and server safe.
 */

type HitRate = { hits: number; total: number } | null | undefined;

type BookLine = { bookmaker: string; line: number; overOdds: string; underOdds: string };

export type RankableProp = {
  overOdds: string;
  underOdds: string;
  impliedOverProb?: number | null;
  impliedUnderProb?: number | null;
  last5HitRate?: HitRate;
  last10HitRate?: HitRate;
  dvpRating?: number | null;
  bookmakerLines?: BookLine[] | null;
};

export function hitRatePercent(hitRate?: HitRate): number | null {
  return hitRate && hitRate.total > 0 ? (hitRate.hits / hitRate.total) * 100 : null;
}

function parseAmericanOdds(oddsStr: string): number | null {
  if (!oddsStr || oddsStr === 'N/A') return null;
  const parsed = parseFloat(oddsStr.replace(/[^0-9.+-]/g, ''));
  return Number.isNaN(parsed) ? null : parsed;
}

function americanToImpliedProb(american: number): number {
  return american > 0 ? (100 / (american + 100)) * 100 : (Math.abs(american) / (Math.abs(american) + 100)) * 100;
}

function medianValue(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** Median implied over/under chance across books, falling back to the row's own odds. */
export function getConsensusImpliedProbabilities(
  prop: RankableProp,
  linesOverride?: BookLine[]
): { overProb: number | null; underProb: number | null } {
  const sourceLines =
    Array.isArray(linesOverride) && linesOverride.length > 0
      ? linesOverride
      : Array.isArray(prop.bookmakerLines)
        ? prop.bookmakerLines
        : [];

  const overValues: number[] = [];
  const underValues: number[] = [];
  for (const line of sourceLines) {
    const implied = calculateImpliedProbabilities(line.overOdds, line.underOdds);
    if (implied) {
      overValues.push(implied.overImpliedProb);
      underValues.push(implied.underImpliedProb);
      continue;
    }
    const overAmerican = parseAmericanOdds(line.overOdds);
    const underAmerican = parseAmericanOdds(line.underOdds);
    if (overAmerican !== null && underAmerican !== null) {
      overValues.push(americanToImpliedProb(overAmerican));
      underValues.push(americanToImpliedProb(underAmerican));
    }
  }

  const medianOver = medianValue(overValues);
  const medianUnder = medianValue(underValues);
  if (medianOver !== null && medianUnder !== null) {
    return { overProb: medianOver, underProb: medianUnder };
  }

  const implied = calculateImpliedProbabilities(prop.overOdds, prop.underOdds);
  const overAmerican = parseAmericanOdds(prop.overOdds);
  const underAmerican = parseAmericanOdds(prop.underOdds);
  let overProb: number | null = implied
    ? implied.overImpliedProb
    : overAmerican !== null
      ? americanToImpliedProb(overAmerican)
      : null;
  let underProb: number | null = implied
    ? implied.underImpliedProb
    : underAmerican !== null
      ? americanToImpliedProb(underAmerican)
      : null;
  if (overProb === null && underProb === null) {
    overProb = prop.impliedOverProb ?? null;
    underProb = prop.impliedUnderProb ?? null;
  }
  return { overProb, underProb };
}

/** Array.sort comparator: best prop first. */
export function compareDefaultPropRank(a: RankableProp, b: RankableProp): number {
  const aHasFullL10 = (a.last10HitRate?.total ?? 0) >= 10;
  const bHasFullL10 = (b.last10HitRate?.total ?? 0) >= 10;
  if (aHasFullL10 !== bHasFullL10) return aHasFullL10 ? -1 : 1;

  const l10Diff = (hitRatePercent(b.last10HitRate) ?? -1) - (hitRatePercent(a.last10HitRate) ?? -1);
  if (l10Diff !== 0) return l10Diff;

  const l5Diff = (hitRatePercent(b.last5HitRate) ?? -1) - (hitRatePercent(a.last5HitRate) ?? -1);
  if (l5Diff !== 0) return l5Diff;

  const aDvp = a.dvpRating != null && a.dvpRating > 0 ? a.dvpRating : null;
  const bDvp = b.dvpRating != null && b.dvpRating > 0 ? b.dvpRating : null;
  if (aDvp !== null || bDvp !== null) {
    const aRank = aDvp ?? 999;
    const bRank = bDvp ?? 999;
    if (aRank !== bRank) return aRank - bRank;
  }

  const aConsensus = getConsensusImpliedProbabilities(a);
  const bConsensus = getConsensusImpliedProbabilities(b);
  const aProb = Math.max(aConsensus.overProb ?? 0, aConsensus.underProb ?? 0);
  const bProb = Math.max(bConsensus.overProb ?? 0, bConsensus.underProb ?? 0);
  return bProb - aProb;
}
