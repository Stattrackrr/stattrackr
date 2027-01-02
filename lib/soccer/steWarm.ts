/**
 * Warm Opponent Breakdown + Team Matchup STE boards for every domestic league.
 * Builds from already-warmed soccer:af:v1:team-results (no AF API calls).
 */

import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  soccerClubChartHistoryYears,
} from '@/lib/soccer/clubLeagues';
import { buildSoccerSteStatsPayload } from '@/lib/soccer/teamSteStats';
import { isPastDeadline } from '@/lib/soccer/warmPacing';

/** Windows used by Team Matchup (L5 / L10 / season) + Opponent Breakdown (season). */
export const SOCCER_STE_WARM_WINDOWS = [0, 5, 10] as const;

export type SoccerSteWarmOptions = {
  scope?: string | null;
  /** Season years to warm (default: chart history years). */
  seasons?: number[] | null;
  yearsBack?: number | null;
  /** Epoch ms after which no new league is started. */
  deadlineAt?: number | null;
  windows?: number[] | null;
  force?: boolean;
};

export type SoccerSteWarmSlotResult = {
  leagueId: number;
  key: string;
  name: string;
  season: number;
  window: number;
  teamCount: number;
  teamsWithGames: number;
  ok: boolean;
  error?: string;
};

export type SoccerSteWarmResult = {
  ok: boolean;
  seasons: number[];
  windows: number[];
  scope: string;
  slots: SoccerSteWarmSlotResult[];
  warmed: number;
  failed: number;
  elapsedMs: number;
};

function resolveSeasons(options: SoccerSteWarmOptions): number[] {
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
    const n = Math.min(6, Math.max(1, Math.floor(options.yearsBack)));
    const current = currentSoccerClubSeasonYear();
    return Array.from({ length: n }, (_, i) => current - i);
  }
  return soccerClubChartHistoryYears();
}

/**
 * Precompute + Redis-cache STE payloads for Opponent Breakdown / Team Matchup.
 * Covers all 11 domestics × history seasons × L5/L10/season windows.
 */
export async function warmSoccerSteStats(
  options: SoccerSteWarmOptions = {}
): Promise<SoccerSteWarmResult> {
  const started = Date.now();
  const scope = String(options.scope || 'all').trim() || 'all';
  const seasons = resolveSeasons(options);
  const windows = (
    Array.isArray(options.windows) && options.windows.length
      ? options.windows
      : [...SOCCER_STE_WARM_WINDOWS]
  )
    .map((w) => Math.max(0, Math.trunc(Number(w))))
    .filter((w) => Number.isFinite(w));
  const uniqueWindows = [...new Set(windows.length ? windows : [0])];
  const leagues = resolveSoccerClubWarmLeagues(scope);
  const force = options.force === true;

  const slots: SoccerSteWarmSlotResult[] = [];
  let warmed = 0;
  let failed = 0;

  for (const season of seasons) {
    for (const league of leagues) {
      if (isPastDeadline(options.deadlineAt)) break;
      for (const window of uniqueWindows) {
        const slot: SoccerSteWarmSlotResult = {
          leagueId: league.leagueId,
          key: league.key,
          name: league.name,
          season,
          window,
          teamCount: 0,
          teamsWithGames: 0,
          ok: false,
        };
        try {
          const payload = await buildSoccerSteStatsPayload({
            leagueId: league.leagueId,
            seasonYear: season,
            window,
            force,
          });
          slot.teamCount = payload.teamCount;
          slot.teamsWithGames = payload.teams.filter((t) => t.games > 0).length;
          slot.ok = true;
          warmed += 1;
        } catch (err) {
          slot.error = err instanceof Error ? err.message : String(err);
          failed += 1;
        }
        slots.push(slot);
      }
    }
  }

  return {
    ok: failed === 0,
    seasons,
    windows: uniqueWindows,
    scope,
    slots,
    warmed,
    failed,
    elapsedMs: Date.now() - started,
  };
}
