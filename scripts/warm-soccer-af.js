#!/usr/bin/env node
/**
 * Trigger incremental API-Football club warm (soccer:af:v1:*).
 * Defaults to every domestic league × 3 chart-history seasons.
 *
 *   node scripts/warm-soccer-af.js
 *   SOCCER_AF_YEARS_BACK=3 SOCCER_AF_MAX_FIXTURES=200 node scripts/warm-soccer-af.js
 *   SOCCER_AF_SCOPE=epl SOCCER_AF_SEASON=2023 node scripts/warm-soccer-af.js
 *   SOCCER_AF_SEASONS=2025,2024,2023 node scripts/warm-soccer-af.js
 *   PROD_URL=https://your-app.vercel.app CRON_SECRET=... node scripts/warm-soccer-af.js
 */

const baseUrl = String(process.env.PROD_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
const scope = String(process.env.SOCCER_AF_SCOPE || 'all').trim() || 'all';
const maxFixtures = String(process.env.SOCCER_AF_MAX_FIXTURES || '180').trim();
const maxRequests = String(process.env.SOCCER_AF_MAX_REQUESTS || '700').trim();
const season = String(process.env.SOCCER_AF_SEASON || '').trim();
const seasons = String(process.env.SOCCER_AF_SEASONS || '').trim();
const yearsBack = String(process.env.SOCCER_AF_YEARS_BACK || '3').trim();
const refreshInjuries = String(process.env.SOCCER_AF_REFRESH_INJURIES || '1') !== '0';
const refreshStandings = String(process.env.SOCCER_AF_REFRESH_STANDINGS || '1') !== '0';
const force = String(process.env.SOCCER_AF_FORCE || '0') === '1';
const resetWarmed = String(process.env.SOCCER_AF_RESET_WARMED || '0') === '1';
const cronSecret = String(process.env.CRON_SECRET || '').trim();

async function main() {
  const params = new URLSearchParams({
    scope,
    maxFixtures,
    maxRequests,
    refreshRoster: '1',
    refreshNextGames: '1',
    includeTeamStats: '1',
    refreshInjuries: refreshInjuries ? '1' : '0',
    refreshStandings: refreshStandings ? '1' : '0',
    force: force ? '1' : '0',
    resetWarmed: resetWarmed ? '1' : '0',
  });
  if (seasons) {
    params.set('seasons', seasons);
  } else if (season) {
    params.set('season', season);
  } else if (yearsBack) {
    params.set('yearsBack', yearsBack);
  }

  const headers = { Accept: 'application/json' };
  if (cronSecret) {
    headers.Authorization = `Bearer ${cronSecret}`;
    headers['X-Cron-Secret'] = cronSecret;
  }

  const url = `${baseUrl}/api/cron/warm-soccer-af?${params.toString()}`;
  console.log(`[Soccer AF Warm] GET ${url}`);
  const response = await fetch(url, { headers });
  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    console.error('[Soccer AF Warm] Failed:', payload?.error || `HTTP ${response.status}`);
    process.exit(1);
  }

  console.log(JSON.stringify(payload, null, 2));
  if (payload && payload.success === false) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('[Soccer AF Warm] Unexpected failure:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
