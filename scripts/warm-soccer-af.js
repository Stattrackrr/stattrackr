#!/usr/bin/env node
/**
 * Trigger incremental API-Football club warm (soccer:af:v1:*).
 *
 *   node scripts/warm-soccer-af.js
 *   SOCCER_AF_SCOPE=all SOCCER_AF_MAX_FIXTURES=80 node scripts/warm-soccer-af.js
 *   SOCCER_AF_SCOPE=epl PROD_URL=https://your-app.vercel.app CRON_SECRET=... node scripts/warm-soccer-af.js
 */

const baseUrl = String(process.env.PROD_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
const scope = String(process.env.SOCCER_AF_SCOPE || 'big5').trim() || 'big5';
const maxFixtures = String(process.env.SOCCER_AF_MAX_FIXTURES || '40').trim();
const maxRequests = String(process.env.SOCCER_AF_MAX_REQUESTS || '700').trim();
const season = String(process.env.SOCCER_AF_SEASON || '').trim();
const refreshInjuries = String(process.env.SOCCER_AF_REFRESH_INJURIES || '0') === '1';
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
  });
  if (season) params.set('season', season);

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
