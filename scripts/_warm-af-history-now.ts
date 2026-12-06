/**
 * In-process AF club warm for chart history.
 * Warms one season at a time (faster than splitting budget across 36 slots).
 */
import fs from 'node:fs';
import path from 'node:path';
import { warmSoccerAfClubCache } from '../lib/soccer/clubWarm';
import {
  SOCCER_CHART_HISTORY_YEARS_COUNT,
  soccerClubChartHistoryYears,
} from '../lib/soccer/clubLeagues';

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvFile(path.join(process.cwd(), '.env.local'));
loadEnvFile(path.join(process.cwd(), '.env'));

function resolveSeasons(): number[] {
  const raw = String(process.env.SOCCER_AF_SEASONS || '').trim();
  if (raw) {
    return [
      ...new Set(
        raw
          .split(',')
          .map((p) => Number.parseInt(p.trim(), 10))
          .filter((n) => Number.isFinite(n) && n >= 2015)
      ),
    ];
  }
  const yearsBack = Number(process.env.SOCCER_AF_YEARS_BACK || SOCCER_CHART_HISTORY_YEARS_COUNT);
  return soccerClubChartHistoryYears().slice(0, Math.max(1, yearsBack));
}

async function warmSeason(season: number) {
  const maxFixtures = Number(process.env.SOCCER_AF_MAX_FIXTURES || 500);
  const maxRequests = Number(process.env.SOCCER_AF_MAX_REQUESTS || 2000);
  const scope = String(process.env.SOCCER_AF_SCOPE || 'all');
  const maxPasses = Math.max(1, Math.min(40, Number(process.env.SOCCER_AF_PASSES_PER_SEASON || 20)));
  const force = String(process.env.SOCCER_AF_FORCE || '0') === '1';
  const resetWarmed = String(process.env.SOCCER_AF_RESET_WARMED || (force ? '1' : '0')) === '1';

  console.log(`[warm] season ${season} start`, {
    scope,
    maxFixtures,
    maxRequests,
    maxPasses,
    force,
    resetWarmed,
  });

  for (let pass = 1; pass <= maxPasses; pass += 1) {
    const result = await warmSoccerAfClubCache({
      scope,
      seasons: [season],
      maxFixtures,
      maxRequests,
      refreshRoster: pass === 1,
      refreshNextGames: false,
      refreshInjuries: false,
      refreshStandings: false,
      includeTeamStats: true,
      force,
      // Only clear on pass 1 — later passes must continue through older fixtures.
      resetWarmed: resetWarmed && pass === 1,
    });

    const warmed = result.leagues.reduce((s, r) => s + r.warmedThisRun, 0);
    const players = result.leagues.reduce((s, r) => s + r.playersTouched, 0);
    const pending = result.leagues.filter(
      (r) =>
        Boolean(r.error) ||
        (r.finishedFixtures > 0 && r.alreadyWarmed + r.warmedThisRun < r.finishedFixtures)
    );
    const errors = result.leagues.filter((r) => r.error).map((r) => `${r.key}:${String(r.error).slice(0, 80)}`);

    console.log(
      JSON.stringify({
        season,
        pass: `${pass}/${maxPasses}`,
        ok: result.ok,
        requestCount: result.requestCount,
        elapsedMs: result.elapsedMs,
        warmedThisRun: warmed,
        playersTouched: players,
        pendingSlots: pending.length,
        progress: result.leagues.map((r) => ({
          key: r.key,
          already: r.alreadyWarmed,
          thisRun: r.warmedThisRun,
          finished: r.finishedFixtures,
          left: Math.max(0, r.finishedFixtures - r.alreadyWarmed - r.warmedThisRun),
        })),
        errors: errors.slice(0, 2),
      })
    );

    if (errors.some((e) => /request limit for the day/i.test(e))) {
      console.log(`[warm] season ${season} hit daily quota — stop`);
      return { season, done: false, quota: true };
    }
    if (warmed === 0 && pending.length === 0) {
      console.log(`[warm] season ${season} complete`);
      return { season, done: true, quota: false };
    }
    if (warmed === 0) {
      console.log(`[warm] season ${season} no progress — stop`);
      return { season, done: false, quota: false };
    }
  }

  console.log(`[warm] season ${season} pass budget exhausted — re-run later`);
  return { season, done: false, quota: false };
}

async function main() {
  // Oldest first so ALL charts gain prior-year depth sooner.
  const seasons = resolveSeasons().sort((a, b) => a - b);
  console.log('[warm] seasons', seasons);
  for (const season of seasons) {
    const r = await warmSeason(season);
    if (r.quota) {
      process.exitCode = 1;
      break;
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
