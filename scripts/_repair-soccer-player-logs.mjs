#!/usr/bin/env node
/**
 * Rebuild thin soccer AF player logs for EVERY domestic player.
 *
 * Root cause: fixtures were marked warmed while player-log merges were lost
 * (non-atomic Redis writes) and/or empty /fixtures/players responses. Charts
 * then capped at ~20 games on ALL.
 *
 *   1) resetWarmed clears the skip-set for each league×season
 *   2) force gives each league a full fixture budget
 *   3) loop until finished fixtures are re-ingested into player logs
 *
 *   PROD_URL=... CRON_SECRET=... node scripts/_repair-soccer-player-logs.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

function loadEnvFile(filePath) {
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

const baseUrl = String(process.env.PROD_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
const cronSecret = String(process.env.CRON_SECRET || '').trim();
const seasons = String(process.env.SOCCER_AF_SEASONS || '2026,2025,2024')
  .split(',')
  .map((p) => Number.parseInt(p.trim(), 10))
  .filter((n) => Number.isFinite(n) && n >= 2015);
const leagues = String(
  process.env.SOCCER_AF_LEAGUES ||
    'la-liga,epl,serie-a,bundesliga,ligue-1,championship,liga-portugal,belgian-pro-league,super-lig,mls,a-league,scottish-prem'
)
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const maxFixtures = Number(process.env.SOCCER_AF_MAX_FIXTURES || 80);
const maxRequests = Number(process.env.SOCCER_AF_MAX_REQUESTS || 400);
const maxPasses = Number(process.env.SOCCER_AF_PASSES_PER_SLOT || 40);

const headers = { Accept: 'application/json' };
if (cronSecret) {
  headers.Authorization = `Bearer ${cronSecret}`;
  headers['X-Cron-Secret'] = cronSecret;
}

async function warmOnce({ scope, season, resetWarmed }) {
  const params = new URLSearchParams({
    scope,
    season: String(season),
    force: '1',
    resetWarmed: resetWarmed ? '1' : '0',
    maxFixtures: String(maxFixtures),
    maxRequests: String(maxRequests),
    warmH2h: '0',
    warmSte: '0',
    refreshInjuries: '0',
    refreshNextGames: '0',
    refreshStandings: '0',
    refreshRoster: '0',
    includeTeamStats: '1',
  });
  const url = `${baseUrl}/api/cron/warm-soccer-af?${params}`;
  let lastErr = null;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      const response = await fetch(url, { headers });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || `HTTP ${response.status}`);
      }
      return payload;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      console.log(JSON.stringify({ retry: attempt, scope, season, error: msg }));
      await new Promise((r) => setTimeout(r, attempt * 5000));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function slotProgress(payload, scope) {
  const row =
    (payload.leagues || []).find((l) => l.key === scope) || (payload.leagues || [])[0] || null;
  if (!row) return { done: true, summary: { scope, missing: true } };
  const covered = Number(row.alreadyWarmed || 0) + Number(row.warmedThisRun || 0);
  const finished = Number(row.finishedFixtures || 0);
  const done =
    finished <= 0 ||
    covered >= finished ||
    (!row.skippedQuota && Number(row.warmedThisRun || 0) === 0);
  return {
    done,
    summary: {
      scope,
      season: row.season,
      finished,
      already: row.alreadyWarmed,
      thisRun: row.warmedThisRun,
      players: row.playersTouched,
      covered,
      skippedQuota: Boolean(row.skippedQuota),
      error: row.error || null,
    },
  };
}

async function repairSlot(scope, season) {
  console.log(`[repair] ${scope} ${season} start`);
  for (let pass = 1; pass <= maxPasses; pass += 1) {
    const payload = await warmOnce({ scope, season, resetWarmed: pass === 1 });
    const { done, summary } = slotProgress(payload, scope);
    console.log(
      JSON.stringify({
        pass: `${pass}/${maxPasses}`,
        ok: payload.success !== false,
        requestCount: payload.requestCount,
        elapsedMs: payload.elapsedMs,
        ...summary,
      })
    );
    if (summary.error) throw new Error(`${scope} ${season}: ${summary.error}`);
    if (done) {
      console.log(`[repair] ${scope} ${season} complete`);
      return;
    }
  }
  throw new Error(`${scope} ${season}: exceeded ${maxPasses} passes`);
}

async function probeAlvarez() {
  const r = await fetch(`${baseUrl}/api/soccer/af/player-game-logs?playerId=6009&season=all`);
  const j = await r.json().catch(() => ({}));
  const by = {};
  for (const g of j.games || []) by[g.season] = (by[g.season] || 0) + 1;
  console.log(
    JSON.stringify({
      probe: 'Julián Alvarez',
      count: (j.games || []).length,
      by,
      fetchedAt: j.fetchedAt,
    })
  );
}

async function main() {
  console.log('[repair] leagues', leagues);
  console.log('[repair] seasons', seasons);
  console.log('[repair] chunk', { maxFixtures, maxRequests, maxPasses });
  await probeAlvarez();
  // League-outer so one club's 3-season history refills before the next league.
  for (const scope of leagues) {
    for (const season of seasons) {
      await repairSlot(scope, season);
      await probeAlvarez();
    }
  }
  console.log('[repair] all slots complete');
  await probeAlvarez();
}

main().catch((err) => {
  console.error('[repair] failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
