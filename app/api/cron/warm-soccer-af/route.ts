import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import {
  reconcileSoccerTeamResultsFromWarmed,
  warmSoccerAfClubCache,
  warmSoccerAfCupCache,
  warmSoccerBoardH2hHistory,
} from '@/lib/soccer/clubWarm';
import {
  currentSoccerClubSeasonYear,
  SOCCER_CHART_HISTORY_YEARS_COUNT,
} from '@/lib/soccer/clubLeagues';
import { warmSoccerSteStats } from '@/lib/soccer/steWarm';
import { warmSoccerDvpStats } from '@/lib/soccer/dvpWarm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * When each step stops starting API-Football work, measured from the start of the run. Every step
 * keeps a share, and the boards built from the results still run inside maxDuration.
 */
const PRODUCT_BUDGET_MS = 125_000;
const FEEDER_BUDGET_MS = 155_000;
const CUP_BUDGET_MS = 185_000;
const H2H_BUDGET_MS = 195_000;
/** Stop starting new board builds here. Whatever is left is picked up by the next run. */
const BUILD_BUDGET_MS = 255_000;

/**
 * Incremental API-Football club warm → soccer:af:v1:* Redis.
 *
 * Default: all 11 domestics × 3 chart-history seasons (chips away pending fixtures).
 *
 * Query:
 *   scope=all|domestics|big5|feeders|with-feeders|<league-key>|<leagueId>
 *   season=2025                         (single season)
 *   seasons=2025,2024,2023              (explicit list)
 *   yearsBack=3                         (default: chart history depth)
 *   maxFixtures=180
 *   maxRequests=700
 *   refreshRoster=1|0
 *   refreshNextGames=1|0
 *   refreshInjuries=1|0
 *   refreshStandings=1|0
 *   includeTeamStats=1|0
 *   force=1 — full per-league fixture budget (no fair-share starve)
 *   resetWarmed=1 — clear warmed-fixture IDs then re-ingest (repairs thin player logs)
 *   warmH2h=1|0 (default 1) — also warm prior-season board head-to-heads for props H2H
 *   h2hMaxFixtures=80  h2hMaxRequests=400
 *   warmFeeders=1|0 (default 1 when scope=all) — UEFA feeder domestics for opponent DVP
 *   warmCups=1|0 (default 1) — cup/UEFA fixtures merged into player logs
 *   cupScope=all|uefa|domestic-cups|<cup-key>
 *   cupMaxFixtures=80  cupMaxRequests=400
 *   feederMaxFixtures=120  feederMaxRequests=500
 */
async function handle(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const auth = authorizeCronRequest(request);
    if (!auth.authorized) return auth.response;
  }

  const startedAt = Date.now();
  const buildDeadlineAt = startedAt + BUILD_BUDGET_MS;

  const sp = request.nextUrl.searchParams;
  const parseBool = (key: string, defaultValue: boolean) => {
    const raw = sp.get(key);
    if (raw == null) return defaultValue;
    return raw === '1' || raw === 'true';
  };

  const seasonsRaw = String(sp.get('seasons') || '')
    .split(',')
    .map((p) => Number.parseInt(p.trim(), 10))
    .filter((n) => Number.isFinite(n) && n >= 2015);
  const yearsBackRaw = sp.get('yearsBack');
  const seasonRaw = sp.get('season');

  try {
    const scope = sp.get('scope') || 'all';
    const yearsBack =
      !seasonsRaw.length && !seasonRaw
        ? yearsBackRaw
          ? Number.parseInt(String(yearsBackRaw), 10)
          : SOCCER_CHART_HISTORY_YEARS_COUNT
        : yearsBackRaw
          ? Number.parseInt(String(yearsBackRaw), 10)
          : null;
    const seasons = seasonsRaw.length ? seasonsRaw : null;
    const season = !seasonsRaw.length && seasonRaw ? Number.parseInt(String(seasonRaw), 10) : null;
    const warmSte = parseBool('warmSte', true);

    const result = await warmSoccerAfClubCache({
      // Cron default: every domestic in SOCCER_CLUB_LEAGUES (fair per-league × season budget).
      scope,
      seasons,
      season,
      yearsBack,
      maxFixtures: sp.get('maxFixtures') ? Number.parseInt(String(sp.get('maxFixtures')), 10) : 180,
      maxRequests: sp.get('maxRequests') ? Number.parseInt(String(sp.get('maxRequests')), 10) : 700,
      refreshRoster: parseBool('refreshRoster', true),
      refreshNextGames: parseBool('refreshNextGames', true),
      refreshInjuries: parseBool('refreshInjuries', true),
      refreshStandings: parseBool('refreshStandings', true),
      includeTeamStats: parseBool('includeTeamStats', true),
      force: parseBool('force', false),
      resetWarmed: parseBool('resetWarmed', false),
      deadlineAt: startedAt + PRODUCT_BUDGET_MS,
    });

    const scopeLower = String(scope || 'all').trim().toLowerCase();
    const defaultFeeders =
      scopeLower === 'all' || scopeLower === 'domestics' || scopeLower === 'domestic';
    const warmFeeders = parseBool('warmFeeders', defaultFeeders);
    const feederWarm = warmFeeders
      ? await warmSoccerAfClubCache({
          scope: 'feeders',
          seasons,
          season,
          yearsBack,
          maxFixtures: sp.get('feederMaxFixtures')
            ? Number.parseInt(String(sp.get('feederMaxFixtures')), 10)
            : 120,
          maxRequests: sp.get('feederMaxRequests')
            ? Number.parseInt(String(sp.get('feederMaxRequests')), 10)
            : 500,
          refreshRoster: parseBool('refreshRoster', true),
          refreshNextGames: false,
          refreshInjuries: false,
          refreshStandings: true,
          includeTeamStats: parseBool('includeTeamStats', true),
          force: parseBool('force', false),
          resetWarmed: parseBool('resetWarmed', false),
          deadlineAt: startedAt + FEEDER_BUDGET_MS,
        })
      : null;

    const warmCups = parseBool('warmCups', true);
    const cupWarm = warmCups
      ? await warmSoccerAfCupCache({
          scope: sp.get('cupScope') || 'all',
          seasons: result.seasons,
          yearsBack: null,
          maxFixtures: sp.get('cupMaxFixtures')
            ? Number.parseInt(String(sp.get('cupMaxFixtures')), 10)
            : 80,
          maxRequests: sp.get('cupMaxRequests')
            ? Number.parseInt(String(sp.get('cupMaxRequests')), 10)
            : 400,
          includeTeamStats: parseBool('includeTeamStats', true),
          force: parseBool('force', false),
          resetWarmed: parseBool('resetWarmed', false),
          deadlineAt: startedAt + CUP_BUDGET_MS,
        })
      : null;

    const pendingSlots = result.leagues.filter(
      (row) => row.skippedQuota || row.warmedThisRun > 0 || row.alreadyWarmed < row.finishedFixtures
    ).length;

    const h2h = parseBool('warmH2h', true)
      ? await warmSoccerBoardH2hHistory({
          maxFixtures: sp.get('h2hMaxFixtures')
            ? Number.parseInt(String(sp.get('h2hMaxFixtures')), 10)
            : 120,
          maxRequests: sp.get('h2hMaxRequests')
            ? Number.parseInt(String(sp.get('h2hMaxRequests')), 10)
            : 500,
          // Props H2H needs deeper history than the 3-year chart window.
          yearsBack: sp.get('h2hYearsBack')
            ? Number.parseInt(String(sp.get('h2hYearsBack')), 10)
            : Math.max(5, yearsBack ?? SOCCER_CHART_HISTORY_YEARS_COUNT),
          deadlineAt: startedAt + H2H_BUDGET_MS,
        })
      : null;

    // DVP/STE cover product domestics + UEFA feeders (never cups).
    const dvpSteScope =
      scopeLower === 'all' ||
      scopeLower === 'domestics' ||
      scopeLower === 'domestic' ||
      scopeLower === 'with-feeders' ||
      scopeLower === 'dvp'
        ? 'with-feeders'
        : scopeLower === 'feeders' || scopeLower === 'feeder'
          ? 'feeders'
          : scope;

    // Heal orphaned teamstats → team-results so STE isn't empty after parallel warms.
    const reconcile = warmSte
      ? await reconcileSoccerTeamResultsFromWarmed({
          scope: dvpSteScope,
          seasons: result.seasons,
          deadlineAt: buildDeadlineAt,
        })
      : null;

    // Opponent Breakdown + Team Matchup boards (Redis STE) for every league × season × window.
    const ste = warmSte
      ? await warmSoccerSteStats({
          scope: dvpSteScope,
          seasons: result.seasons,
          force: parseBool('forceSte', false) || Boolean(reconcile && reconcile.repaired > 0),
          deadlineAt: buildDeadlineAt,
        })
      : null;

    // Defense VS Position (DVP) for every domestic + feeder — not Prem-only JSON files.
    const warmDvp = parseBool('warmDvp', true);
    const dvpSeason = currentSoccerClubSeasonYear();
    const dvp = warmDvp
      ? await warmSoccerDvpStats({
          scope: dvpSteScope,
          seasons: [dvpSeason, dvpSeason - 1],
          force: parseBool('forceDvp', false),
          deadlineAt: buildDeadlineAt,
        })
      : null;

    return NextResponse.json({
      success:
        result.ok &&
        (feederWarm ? feederWarm.ok : true) &&
        (cupWarm ? cupWarm.ok : true) &&
        (ste ? ste.ok : true) &&
        (dvp ? dvp.ok : true),
      ...result,
      chartHistoryYears: result.seasons,
      pendingLeagueSeasonSlots: pendingSlots,
      feederWarm,
      cupWarm,
      h2hWarm: h2h,
      reconcile,
      ste,
      dvp,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export const GET = withRedisReadMetrics('warm-soccer-af', handle);
