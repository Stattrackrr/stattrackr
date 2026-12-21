#!/usr/bin/env tsx
/**
 * Fail the NBL refresh if any completed game is missing from dashboard caches.
 *
 * Usage: npx tsx scripts/verify-nbl-game-coverage.ts --year=2026
 */
import { checkNblGameCoverage } from '../lib/nbl/nblGameCoverage';
import { NBL_CURRENT_SEASON_YEAR } from '../lib/nblTeamCanonical';

const year = Number(
  process.argv.find((arg) => arg.startsWith('--year='))?.slice(7) || NBL_CURRENT_SEASON_YEAR
);

const report = checkNblGameCoverage(year);
console.log(
  `[nbl coverage] ${year}: ${report.completedGames} completed games, ${report.gaps.length} gaps`
);
if (report.gaps.length) {
  for (const gap of report.gaps.slice(0, 40)) {
    console.error(`  missing ${gap.kind}: ${gap.label} (${gap.gameId})`);
  }
  if (report.gaps.length > 40) {
    console.error(`  … ${report.gaps.length - 40} more`);
  }
  process.exit(1);
}
