#!/usr/bin/env node
/**
 * Warm Opponent Breakdown + Team Matchup STE boards
 * (all domestics × history seasons × L5/L10/season windows).
 * Pure Redis rebuild — no API-Football quota.
 *
 *   node scripts/warm-soccer-ste.js
 *   SOCCER_AF_SCOPE=epl SOCCER_AF_YEARS_BACK=3 node scripts/warm-soccer-ste.js
 *   SOCCER_STE_FORCE=1 node scripts/warm-soccer-ste.js
 */

const baseUrl = String(process.env.PROD_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
const scope = String(process.env.SOCCER_AF_SCOPE || 'all').trim() || 'all';
const yearsBack = String(process.env.SOCCER_AF_YEARS_BACK || '3').trim();
const seasons = String(process.env.SOCCER_AF_SEASONS || '').trim();
const force = String(process.env.SOCCER_STE_FORCE || '0') === '1';
const cronSecret = String(process.env.CRON_SECRET || '').trim();

async function main() {
  const params = new URLSearchParams({
    scope,
    force: force ? '1' : '0',
  });
  if (seasons) params.set('seasons', seasons);
  else if (yearsBack) params.set('yearsBack', yearsBack);

  const headers = { Accept: 'application/json' };
  if (cronSecret) {
    headers.Authorization = `Bearer ${cronSecret}`;
    headers['X-Cron-Secret'] = cronSecret;
  }

  const url = `${baseUrl}/api/cron/warm-soccer-ste?${params.toString()}`;
  console.log(`[Soccer STE Warm] GET ${url}`);
  const response = await fetch(url, { headers });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    console.error('[Soccer STE Warm] Failed:', payload?.error || `HTTP ${response.status}`);
    process.exit(1);
  }
  console.log(JSON.stringify(payload, null, 2));
  if (payload && payload.success === false) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[Soccer STE Warm] Unexpected failure:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});
