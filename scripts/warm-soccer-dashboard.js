#!/usr/bin/env node
/**
 * Pre-hit soccer dashboard APIs for every props-list player/team (NBA warm-nba-dashboard parity).
 *
 *   node scripts/warm-soccer-dashboard.js
 *   PROD_URL=https://www.stattrackr.co CRON_SECRET=... node scripts/warm-soccer-dashboard.js
 */

const fs = require('fs');
const path = require('path');

function loadEnvFile(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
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
  } catch {
    /* missing */
  }
}

loadEnvFile(path.join(process.cwd(), '.env.local'));
loadEnvFile(path.join(process.cwd(), '.env'));

const baseUrl = String(process.env.PROD_URL || 'http://localhost:3000').trim().replace(/\/+$/, '');
const cronSecret = String(process.env.CRON_SECRET || '').trim();

async function main() {
  const headers = { Accept: 'application/json' };
  if (cronSecret) {
    headers.Authorization = `Bearer ${cronSecret}`;
    headers['X-Cron-Secret'] = cronSecret;
  }

  const url = `${baseUrl}/api/cron/warm-soccer-dashboard`;
  console.log(`[Soccer Dashboard Warm] GET ${url}`);
  const response = await fetch(url, { headers });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    console.error('[Soccer Dashboard Warm] Failed:', payload?.error || `HTTP ${response.status}`);
    process.exit(1);
  }
  console.log(JSON.stringify(payload, null, 2));
  if (payload && payload.success === false) process.exitCode = 1;
}

main().catch((error) => {
  console.error(
    '[Soccer Dashboard Warm] Unexpected failure:',
    error instanceof Error ? error.message : String(error)
  );
  process.exit(1);
});
