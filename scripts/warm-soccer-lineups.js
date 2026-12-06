#!/usr/bin/env node
/**
 * Warm AF fixture lineups → map formation+grid roles → patch game logs → rebuild DVP.
 *
 *   node scripts/warm-soccer-lineups.js
 *   SOCCER_AF_SCOPE=epl SOCCER_AF_SEASON=2026 node scripts/warm-soccer-lineups.js
 *   SOCCER_LINEUPS_MAX_FIXTURES=400 SOCCER_LINEUPS_FORCE=1 node scripts/warm-soccer-lineups.js
 */

const baseUrl = String(process.env.PROD_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
const scope = String(process.env.SOCCER_AF_SCOPE || 'all').trim() || 'all';
const season = String(process.env.SOCCER_AF_SEASON || '').trim();
const maxFixtures = String(process.env.SOCCER_LINEUPS_MAX_FIXTURES || '250').trim();
const maxRequests = String(process.env.SOCCER_LINEUPS_MAX_REQUESTS || '400').trim();
const force = String(process.env.SOCCER_LINEUPS_FORCE || '0') === '1';
const rebuildDvp = String(process.env.SOCCER_LINEUPS_REBUILD_DVP || '1') !== '0';
const cronSecret = String(process.env.CRON_SECRET || '').trim();

async function main() {
  const params = new URLSearchParams({
    scope,
    maxFixtures,
    maxRequests,
    force: force ? '1' : '0',
    rebuildDvp: rebuildDvp ? '1' : '0',
  });
  if (season) params.set('season', season);

  const headers = { Accept: 'application/json' };
  if (cronSecret) {
    headers.Authorization = `Bearer ${cronSecret}`;
    headers['X-Cron-Secret'] = cronSecret;
  }

  const url = `${baseUrl}/api/cron/warm-soccer-lineups?${params.toString()}`;
  console.log(`[Soccer Lineups Warm] GET ${url}`);
  const response = await fetch(url, { headers });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    console.error('[Soccer Lineups Warm] Failed:', payload?.error || `HTTP ${response.status}`);
    process.exit(1);
  }
  console.log(JSON.stringify(payload, null, 2));
  if (payload && payload.success === false) process.exitCode = 1;
}

main().catch((error) => {
  console.error(
    '[Soccer Lineups Warm] Unexpected failure:',
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
});
