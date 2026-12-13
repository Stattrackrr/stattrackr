/**
 * Walk-forward soccer shots/SOT calibration (pre-match info only).
 * Usage: npx tsx scripts/_backtest-soccer-shots.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

import { projectSoccerShots, soccerShotSideProbs } from '@/lib/aiPicks/model/soccerShots';
import { SOCCER_SHADOW_BATCH1 } from '@/lib/aiPicks/soccer/leagues';
import { soccerClubLeagueByKey, currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import { readSoccerAfRoster, readSoccerAfPlayerLogs } from '@/lib/soccer/clubCache';

async function main() {
  const season = currentSoccerClubSeasonYear();
  let n = 0;
  let brier = 0;
  let hits = 0;
  for (const key of SOCCER_SHADOW_BATCH1) {
    const league = soccerClubLeagueByKey(key)!;
    const roster = await readSoccerAfRoster(league.leagueId, season);
    for (const p of (roster?.players ?? []).filter((x) => x.matchCount >= 8).slice(0, 30)) {
      const logs = await readSoccerAfPlayerLogs(p.playerId);
      const games = [...(logs?.games ?? [])].sort((a, b) => a.kickoffUnix - b.kickoffUnix);
      for (let i = 8; i < games.length; i += 1) {
        const prior = games.slice(0, i);
        const actual = games[i]!;
        if (actual.minutes < 30) continue;
        const proj = projectSoccerShots(prior, 'total_shots');
        if (!proj) continue;
        const line = 2.5;
        const probs = soccerShotSideProbs(proj, line);
        const y = actual.stats?.total_shots != null && Number(actual.stats.total_shots) > line ? 1 : 0;
        brier += (probs.over - y) ** 2;
        if ((probs.over >= 0.5 && y === 1) || (probs.over < 0.5 && y === 0)) hits += 1;
        n += 1;
      }
    }
  }
  console.log(
    JSON.stringify(
      {
        n,
        brier: n ? brier / n : null,
        accuracy: n ? hits / n : null,
        note: 'model-alone over 2.5 shots; market-alone needs historical odds snapshots',
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
