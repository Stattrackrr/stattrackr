/**
 * Walk-forward soccer shots/SOT calibration by league and line (pre-match info only).
 * Usage: npx tsx scripts/_backtest-soccer-shots.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

import { projectSoccerShots, soccerShotSideProbs } from '@/lib/aiPicks/model/soccerShots';
import { SOCCER_SHADOW_BATCH1 } from '@/lib/aiPicks/soccer/leagues';
import { soccerClubLeagueByKey, currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import { readSoccerAfRoster, readSoccerAfPlayerLogs } from '@/lib/soccer/clubCache';

const LINES = [0.5, 1.5, 2.5, 3.5] as const;
const MARKETS = ['total_shots', 'shots_on_target'] as const;

type Cell = { n: number; hits: number; brier: number; sumPred: number; sumActual: number };

function empty(): Cell {
  return { n: 0, hits: 0, brier: 0, sumPred: 0, sumActual: 0 };
}

function add(cell: Cell, pred: number, y: number) {
  cell.n += 1;
  cell.brier += (pred - y) ** 2;
  cell.sumPred += pred;
  cell.sumActual += y;
  if ((pred >= 0.5 && y === 1) || (pred < 0.5 && y === 0)) cell.hits += 1;
}

function report(cell: Cell) {
  if (!cell.n) return { n: 0 };
  return {
    n: cell.n,
    predHitRate: Number((cell.sumPred / cell.n).toFixed(3)),
    actualHitRate: Number((cell.sumActual / cell.n).toFixed(3)),
    gap: Number((cell.sumPred / cell.n - cell.sumActual / cell.n).toFixed(3)),
    brier: Number((cell.brier / cell.n).toFixed(4)),
    accuracyAt50: Number((cell.hits / cell.n).toFixed(3)),
  };
}

async function main() {
  const season = currentSoccerClubSeasonYear();
  const byLeague: Record<string, Record<string, Record<string, Cell>>> = {};
  const overall = empty();

  for (const key of SOCCER_SHADOW_BATCH1) {
    const league = soccerClubLeagueByKey(key)!;
    byLeague[key] = {};
    for (const market of MARKETS) {
      byLeague[key][market] = {};
      for (const line of LINES) byLeague[key][market][String(line)] = empty();
    }

    const roster = await readSoccerAfRoster(league.leagueId, season);
    for (const p of (roster?.players ?? []).filter((x) => x.matchCount >= 8).slice(0, 40)) {
      const logs = await readSoccerAfPlayerLogs(p.playerId);
      const games = [...(logs?.games ?? [])].sort((a, b) => a.kickoffUnix - b.kickoffUnix);
      for (let i = 8; i < games.length; i += 1) {
        const prior = games.slice(0, i);
        const actual = games[i]!;
        if (actual.minutes < 30) continue;

        for (const market of MARKETS) {
          const proj = projectSoccerShots(prior, market);
          if (!proj) continue;
          const yRaw = actual.stats?.[market];
          if (yRaw == null || !Number.isFinite(Number(yRaw))) continue;
          const yVal = Number(yRaw);

          for (const line of LINES) {
            const probs = soccerShotSideProbs(proj, line);
            const y = yVal > line ? 1 : 0;
            add(byLeague[key][market][String(line)]!, probs.over, y);
            if (market === 'total_shots' && line === 2.5) add(overall, probs.over, y);
          }
        }
      }
    }
  }

  const table: Record<string, unknown> = {};
  for (const [league, markets] of Object.entries(byLeague)) {
    table[league] = {};
    for (const [market, lines] of Object.entries(markets)) {
      (table[league] as Record<string, unknown>)[market] = Object.fromEntries(
        Object.entries(lines).map(([line, cell]) => [line, report(cell)])
      );
    }
  }

  console.log(
    JSON.stringify(
      {
        note: 'Model-alone walk-forward (no market odds). Over vs line; predHitRate vs actualHitRate is calibration.',
        overallOver25Shots: report(overall),
        byLeagueLine: table,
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
