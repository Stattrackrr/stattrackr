#!/usr/bin/env npx tsx

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from 'dotenv';

config({ path: '.env.local' });

const seasonArg = process.argv.find((arg) => arg.startsWith('--season='));
const competitionName = 'Premier League';
const competitionCountry = 'England';
const leagueId = 39;
const timeframes = ['season', 'last10', 'last5'] as const;

async function main() {
  const { buildSoccerLeagueDvpMatrixFromAf } = await import('../lib/soccerDvp');
  const { currentSoccerClubSeasonYear } = await import('../lib/soccer/clubLeagues');
  const seasonYear = seasonArg
    ? Number.parseInt(seasonArg.split('=')[1] || '', 10)
    : currentSoccerClubSeasonYear();

  if (!Number.isFinite(seasonYear) || seasonYear <= 0) {
    throw new Error(`Invalid season year: ${String(seasonYear)}`);
  }

  await mkdir(path.join(process.cwd(), 'data'), { recursive: true });
  for (const timeframe of timeframes) {
    console.log(
      `[soccer-dvp] building AF ${competitionCountry} ${competitionName} league=${leagueId} season=${seasonYear} timeframe=${timeframe}`
    );
    const matrix = await buildSoccerLeagueDvpMatrixFromAf({
      leagueId,
      seasonYear,
      timeframe,
      competitionName,
      competitionCountry,
    });
    const output = {
      generatedAt: new Date().toISOString(),
      source: 'api-football player logs cache',
      competitionCountry,
      competitionName,
      leagueId,
      seasonYear,
      timeframe,
      opponentsSampled: matrix.opponentsSampled,
      roles: matrix.roles,
      opponents: matrix.opponentRows,
      note: matrix.note,
    };

    const suffix = timeframe === 'last5' ? '-last5' : timeframe === 'last10' ? '-last10' : '';
    const outPath = path.join(process.cwd(), 'data', `soccer-dvp-premier-league-${seasonYear}${suffix}.json`);
    await writeFile(outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
    console.log(`[soccer-dvp] wrote ${outPath}`);
    console.log(`[soccer-dvp] opponents=${output.opponents.length} roles=${output.roles.length}`);
    const sample = output.opponents[0]?.rowsByRole?.striker ?? [];
    console.log(
      `[soccer-dvp] sample striker stats`,
      sample.map((r) => `${r.statKey}:${r.perGame == null ? 'null' : r.perGame.toFixed(2)}`).join(', ')
    );
  }
}

main().catch((error) => {
  console.error('[soccer-dvp] failed', error);
  process.exitCode = 1;
});
