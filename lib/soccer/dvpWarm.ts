/**
 * Warm Defense VS Position (DVP) matrices for every domestic league.
 * Builds from already-warmed soccer:af:v1 player logs (no AF API calls).
 */

import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  type SoccerClubLeague,
} from '@/lib/soccer/clubLeagues';
import {
  readSoccerAfDvpMatrix,
  writeSoccerAfDvpMatrix,
  type SoccerAfDvpTimeframe,
} from '@/lib/soccer/clubCache';
import { isPastDeadline } from '@/lib/soccer/warmPacing';
import { buildSoccerLeagueDvpMatrixFromAf, loadSoccerAfDvpRows } from '@/lib/soccerDvp';

export const SOCCER_DVP_WARM_TIMEFRAMES: SoccerAfDvpTimeframe[] = ['season', 'last10', 'last5'];

export type SoccerDvpWarmOptions = {
  scope?: string | null;
  seasons?: number[] | null;
  yearsBack?: number | null;
  timeframes?: SoccerAfDvpTimeframe[] | null;
  force?: boolean;
  /** Epoch ms after which no new league is started. */
  deadlineAt?: number | null;
};

export type SoccerDvpWarmSlotResult = {
  leagueId: number;
  key: string;
  name: string;
  season: number;
  timeframe: SoccerAfDvpTimeframe;
  opponents: number;
  ok: boolean;
  skipped?: boolean;
  error?: string;
};

export type SoccerDvpWarmResult = {
  ok: boolean;
  seasons: number[];
  timeframes: SoccerAfDvpTimeframe[];
  scope: string;
  slots: SoccerDvpWarmSlotResult[];
  warmed: number;
  skipped: number;
  failed: number;
  elapsedMs: number;
};

function resolveSeasons(options: SoccerDvpWarmOptions): number[] {
  if (Array.isArray(options.seasons) && options.seasons.length) {
    return [
      ...new Set(
        options.seasons
          .map((y) => Number(y))
          .filter((y) => Number.isFinite(y) && y >= 2015 && y <= 2100)
      ),
    ].sort((a, b) => b - a);
  }
  if (options.yearsBack != null && Number.isFinite(options.yearsBack) && options.yearsBack > 0) {
    const n = Math.min(3, Math.max(1, Math.floor(options.yearsBack)));
    const current = currentSoccerClubSeasonYear();
    return Array.from({ length: n }, (_, i) => current - i);
  }
  // Defense panel uses current season; warm current + prior for coverage.
  const current = currentSoccerClubSeasonYear();
  return [current, current - 1];
}

async function warmOneSlot(
  league: SoccerClubLeague,
  season: number,
  timeframe: SoccerAfDvpTimeframe,
  force: boolean,
  inputs: { rows?: Awaited<ReturnType<typeof loadSoccerAfDvpRows>> }
): Promise<SoccerDvpWarmSlotResult> {
  const slot: SoccerDvpWarmSlotResult = {
    leagueId: league.leagueId,
    key: league.key,
    name: league.name,
    season,
    timeframe,
    opponents: 0,
    ok: false,
  };

  if (!force) {
    const existing = await readSoccerAfDvpMatrix(league.leagueId, season, timeframe);
    if (existing?.opponentRows?.length) {
      slot.opponents = existing.opponentRows.length;
      slot.ok = true;
      slot.skipped = true;
      return slot;
    }
  }

  if (inputs.rows === undefined) {
    inputs.rows = await loadSoccerAfDvpRows(league.leagueId, season);
  }
  const matrix = await buildSoccerLeagueDvpMatrixFromAf({
    rows: inputs.rows,
    leagueId: league.leagueId,
    seasonYear: season,
    timeframe,
    competitionName: league.name,
    competitionCountry: league.country,
  });

  await writeSoccerAfDvpMatrix({
    fetchedAt: new Date().toISOString(),
    leagueId: league.leagueId,
    seasonYear: season,
    timeframe,
    competitionName: league.name,
    competitionCountry: league.country,
    competitionLabel: matrix.competitionLabel,
    opponentsSampled: matrix.opponentsSampled,
    opponents: matrix.opponents,
    roles: matrix.roles,
    opponentRows: matrix.opponentRows,
    note: matrix.note,
  });

  slot.opponents = matrix.opponentRows.length;
  slot.ok = true;
  return slot;
}

/**
 * Precompute + Redis-cache DVP matrices for Defense VS Position.
 * Covers all domestics × current/prior season × season/L10/L5.
 */
export async function warmSoccerDvpStats(
  options: SoccerDvpWarmOptions = {}
): Promise<SoccerDvpWarmResult> {
  const started = Date.now();
  const scope = String(options.scope || 'all').trim() || 'all';
  const seasons = resolveSeasons(options);
  const timeframes = (
    Array.isArray(options.timeframes) && options.timeframes.length
      ? options.timeframes
      : [...SOCCER_DVP_WARM_TIMEFRAMES]
  ).filter((t): t is SoccerAfDvpTimeframe => t === 'season' || t === 'last10' || t === 'last5');
  const uniqueTimeframes = [...new Set(timeframes.length ? timeframes : (['season'] as SoccerAfDvpTimeframe[]))];
  const leagues = resolveSoccerClubWarmLeagues(scope);
  const force = options.force === true;

  const slots: SoccerDvpWarmSlotResult[] = [];
  let warmed = 0;
  let skipped = 0;
  let failed = 0;

  for (const season of seasons) {
    for (const league of leagues) {
      if (isPastDeadline(options.deadlineAt)) break;
      // Lazy so a fully warm league reads no player logs. Never share across jobs.
      const inputs = {};
      for (const timeframe of uniqueTimeframes) {
        try {
          const slot = await warmOneSlot(league, season, timeframe, force, inputs);
          slots.push(slot);
          if (slot.skipped) skipped += 1;
          else if (slot.ok) warmed += 1;
        } catch (err) {
          failed += 1;
          slots.push({
            leagueId: league.leagueId,
            key: league.key,
            name: league.name,
            season,
            timeframe,
            opponents: 0,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  return {
    ok: failed === 0,
    seasons,
    timeframes: uniqueTimeframes,
    scope,
    slots,
    warmed,
    skipped,
    failed,
    elapsedMs: Date.now() - started,
  };
}
