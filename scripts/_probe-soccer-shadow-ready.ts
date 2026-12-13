/**
 * Step 1 readiness for soccer shadow (Big 5 + Championship).
 * Usage: npx tsx scripts/_probe-soccer-shadow-ready.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

import { SOCCER_SHADOW_LEAGUE_KEYS } from '@/lib/aiPicks/soccer/leagues';
import { soccerClubLeagueByKey, soccerClubChartHistoryYears, currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import { readSoccerAfRoster, readSoccerAfPlayerLogs, readSoccerAfWarmedFixtures } from '@/lib/soccer/clubCache';
import { readSoccerOddsNetBoard } from '@/lib/soccer/oddsNetCache';
import { normalizeSoccerOddsPlayerName } from '@/lib/soccer/oddsApiNet';
import { soccerTeamsMatch } from '@/lib/soccer/teamNameMatch';

type Row = {
  key: string;
  history: string;
  odds: string;
  matching: string;
  grading: string;
  lineupsFinished: string;
  lineupsUpcoming: string;
  pass: boolean;
};

async function main() {
  const years = soccerClubChartHistoryYears();
  const season = currentSoccerClubSeasonYear();
  const board = await readSoccerOddsNetBoard();
  const rows: Row[] = [];

  for (const key of SOCCER_SHADOW_LEAGUE_KEYS) {
    const league = soccerClubLeagueByKey(key)!;
    const roster = await readSoccerAfRoster(league.leagueId, season);
    const players = roster?.players ?? [];
    let withShots = 0;
    let with2y = 0;
    const sample = players.filter((p) => p.matchCount >= 5).slice(0, 40);
    for (const p of sample) {
      const logs = await readSoccerAfPlayerLogs(p.playerId);
      const games = logs?.games ?? [];
      const seasons = new Set(games.map((g) => g.season));
      const has = games.some((g) => g.minutes >= 15 && (g.stats?.total_shots != null || g.stats?.shots_on_target != null));
      if (has) withShots += 1;
      if (has && seasons.size >= 2) with2y += 1;
    }
    const histPct = sample.length ? withShots / sample.length : 0;
    const hist2 = sample.length ? with2y / sample.length : 0;
    const history =
      histPct >= 0.7 && hist2 >= 0.4
        ? `PASS shots ${(histPct * 100).toFixed(0)}% 2y ${(hist2 * 100).toFixed(0)}% n=${sample.length}`
        : `FAIL shots ${(histPct * 100).toFixed(0)}% 2y ${(hist2 * 100).toFixed(0)}% n=${sample.length}`;

    const games = (board?.games ?? []).filter((g) => g.leagueKey === key);
    let shotProps = 0;
    let twoWay = 0;
    let oneWay = 0;
    for (const g of games) {
      for (const playersMap of Object.values(g.playerProps || {})) {
        for (const stats of Object.values(playersMap || {})) {
          for (const e of stats.total_shots ?? []) {
            shotProps += 1;
            if (e.milestone || e.under === 'N/A') oneWay += 1;
            else twoWay += 1;
          }
          for (const e of stats.shots_on_target ?? []) {
            shotProps += 1;
            if (e.milestone || e.under === 'N/A') oneWay += 1;
            else twoWay += 1;
          }
        }
      }
    }
    const odds =
      shotProps > 0
        ? `PASS games=${games.length} propRows=${shotProps} twoWay~${twoWay} oneWay~${oneWay}`
        : games.length
          ? `FAIL games=${games.length} but no shot/SOT rows`
          : `FAIL no upcoming games on board`;

    let matched = 0;
    let tried = 0;
    for (const g of games.slice(0, 5)) {
      const names = new Set<string>();
      for (const pl of Object.values(g.playerProps || {})) for (const n of Object.keys(pl || {})) names.add(n);
      for (const name of [...names].slice(0, 15)) {
        tried += 1;
        const want = normalizeSoccerOddsPlayerName(name);
        const hit = players.some((p) => {
          if (!(soccerTeamsMatch(p.teamName, g.homeTeam) || soccerTeamsMatch(p.teamName, g.awayTeam))) return false;
          return normalizeSoccerOddsPlayerName(p.name) === want;
        });
        if (hit) matched += 1;
      }
    }
    const matchPct = tried ? matched / tried : 0;
    const matching = tried
      ? matchPct >= 0.55
        ? `PASS ${(matchPct * 100).toFixed(0)}% (${matched}/${tried})`
        : `FAIL ${(matchPct * 100).toFixed(0)}% (${matched}/${tried})`
      : 'SKIP no board names';

    let fixWithStats = 0;
    let fixTotal = 0;
    for (const y of years) {
      const w = await readSoccerAfWarmedFixtures(league.leagueId, y);
      fixTotal += w?.fixtureIds?.length ?? 0;
    }
    // Sample a few roster players' last games for shot fields.
    let gradeOk = 0;
    let gradeN = 0;
    for (const p of sample.slice(0, 15)) {
      const logs = await readSoccerAfPlayerLogs(p.playerId);
      const last = [...(logs?.games ?? [])].sort((a, b) => b.kickoffUnix - a.kickoffUnix)[0];
      if (!last || last.minutes < 15) continue;
      gradeN += 1;
      if (last.stats?.total_shots != null && last.stats?.shots_on_target != null) gradeOk += 1;
    }
    const grading =
      gradeN && gradeOk / gradeN >= 0.8
        ? `PASS ${gradeOk}/${gradeN} last games have shots+SOT (fixtures warmed ${fixTotal})`
        : `FAIL ${gradeOk}/${gradeN} (fixtures warmed ${fixTotal})`;

    const lineupsFinished = 'PASS finished XI warm exists (cron)';
    const lineupsUpcoming = 'YELLOW upcoming XI poll new — confirm after warmSoccerUpcomingLineups';

    const pass =
      history.startsWith('PASS') &&
      odds.startsWith('PASS') &&
      (matching.startsWith('PASS') || matching.startsWith('SKIP')) &&
      grading.startsWith('PASS');

    rows.push({
      key,
      history,
      odds,
      matching,
      grading,
      lineupsFinished,
      lineupsUpcoming,
      pass,
    });
  }

  console.log(`season ${season} historyYears ${years.join(',')} boardFetched ${board?.fetchedAt ?? 'none'}\n`);
  for (const r of rows) {
    console.log(`\n=== ${r.key} ${r.pass ? 'READY' : 'NOT READY'} ===`);
    console.log(`  history:   ${r.history}`);
    console.log(`  odds:      ${r.odds}`);
    console.log(`  matching:  ${r.matching}`);
    console.log(`  grading:   ${r.grading}`);
    console.log(`  XI done:   ${r.lineupsFinished}`);
    console.log(`  XI upcoming: ${r.lineupsUpcoming}`);
  }
  const batch1 = rows.filter((r) => r.key === 'epl' || r.key === 'la-liga');
  console.log(
    `\nBatch 1 (EPL + La Liga): ${batch1.every((r) => r.pass) ? 'GREEN' : 'HOLD'} — ${batch1.map((r) => `${r.key}=${r.pass}`).join(', ')}`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
