/**
 * Force-warm 3 seasons of UEFA + domestic cups into player logs, then odds + props.
 * Order: UEFA → odds/props (tomorrow board) → domestic cups → feeders.
 * Usage: npx tsx scripts/_warm-soccer-cups-3seasons.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

function summarizeCups(
  label: string,
  result: {
    ok: boolean;
    requestCount: number;
    leagues: Array<{
      key: string;
      season: number;
      alreadyWarmed: number;
      warmedThisRun: number;
      finishedFixtures: number;
      skippedQuota: boolean;
      error?: string;
    }>;
  }
) {
  console.log(
    JSON.stringify(
      {
        label,
        ok: result.ok,
        req: result.requestCount,
        warmed: result.leagues.reduce((s, l) => s + l.warmedThisRun, 0),
        by: result.leagues.map((l) => ({
          key: l.key,
          season: l.season,
          have: l.alreadyWarmed + l.warmedThisRun,
          finished: l.finishedFixtures,
          skipped: l.skippedQuota,
          error: l.error,
        })),
      },
      null,
      2
    )
  );
}

async function main() {
  const { warmSoccerAfCupCache, warmSoccerAfClubCache } = await import('../lib/soccer/clubWarm');
  const { warmSoccerDvpStats } = await import('../lib/soccer/dvpWarm');
  const { warmSoccerSteStats } = await import('../lib/soccer/steWarm');
  const { warmSoccerOddsNet } = await import('../lib/soccer/oddsNetWarm');
  const { getSoccerPlayerPropsList } = await import('../lib/soccer/playerPropsList');
  const { soccerClubChartHistoryYears } = await import('../lib/soccer/clubLeagues');

  const years = soccerClubChartHistoryYears(); // e.g. [2026, 2025, 2024]
  console.log('seasons', years);

  console.log('\n=== 1) UEFA cups 3 seasons (UCL / UEL / UECL) ===');
  const uefa = await warmSoccerAfCupCache({
    scope: 'uefa',
    seasons: years,
    maxFixtures: 250,
    maxRequests: Number(process.env.UEFA_MAX_REQUESTS || 10000),
    force: true,
    includeTeamStats: true,
  });
  summarizeCups('uefa', uefa);

  console.log('\n=== 2) Oddsnet 72h (tonight + tomorrow + Dec 10 UEFA) + props ===');
  const odds = await warmSoccerOddsNet({ force: true });
  const props = await getSoccerPlayerPropsList({ refresh: true });
  const cupGames = (props.games || []).filter((g) => g.soccerCompetitionKey || g.soccerCompetitionId);
  const byDay = new Map<string, number>();
  for (const g of props.games || []) {
    const day = String(g.commenceTime || '').slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + 1);
  }
  console.log(
    JSON.stringify(
      {
        odds: {
          ok: odds.ok,
          listed: odds.listed,
          games: odds.games,
          leagues: odds.leagues.filter((l) => l.listed > 0),
        },
        props: props.propsCount,
        games: props.gamesCount,
        cupGames: cupGames.length,
        gamesByDay: Object.fromEntries([...byDay.entries()].sort()),
        cupSample: cupGames.slice(0, 12).map((g) => ({
          day: String(g.commenceTime || '').slice(0, 10),
          h: g.homeTeam,
          a: g.awayTeam,
          c: g.soccerCompetitionName,
        })),
      },
      null,
      2
    )
  );

  console.log('\n=== 3) Domestic cups 3 seasons ===');
  const domestic = await warmSoccerAfCupCache({
    scope: 'domestic-cups',
    seasons: years,
    maxFixtures: 150,
    maxRequests: Number(process.env.CUP_MAX_REQUESTS || 6000),
    force: true,
    includeTeamStats: true,
  });
  summarizeCups('domestic-cups', domestic);

  console.log('\n=== 4) Feeders continue (opponent DVP coverage) ===');
  const feeders = await warmSoccerAfClubCache({
    scope: 'feeders',
    seasons: years,
    maxFixtures: 80,
    maxRequests: Number(process.env.FEEDER_MAX_REQUESTS || 4000),
    force: true,
    refreshRoster: true,
    refreshNextGames: false,
    refreshInjuries: false,
    refreshStandings: true,
    includeTeamStats: true,
  });
  console.log(
    JSON.stringify(
      {
        ok: feeders.ok,
        req: feeders.requestCount,
        warmed: feeders.leagues.reduce((s, l) => s + l.warmedThisRun, 0),
        pending: feeders.leagues.filter(
          (l) => l.skippedQuota || l.alreadyWarmed + l.warmedThisRun < l.finishedFixtures
        ).length,
      },
      null,
      2
    )
  );

  console.log('\n=== 5) DVP / STE refresh ===');
  const dvp = await warmSoccerDvpStats({
    scope: 'with-feeders',
    seasons: [years[0], years[0] - 1],
    force: true,
  });
  const ste = await warmSoccerSteStats({ scope: 'with-feeders', seasons: years, force: true });
  console.log(JSON.stringify({ dvp: { ok: dvp.ok, warmed: dvp.warmed }, ste: { ok: ste.ok, warmed: ste.warmed } }));

  const props2 = await getSoccerPlayerPropsList({ refresh: true });
  console.log(
    JSON.stringify(
      {
        finalProps: props2.propsCount,
        finalGames: props2.gamesCount,
        finalCups: (props2.games || []).filter((g) => g.soccerCompetitionKey || g.soccerCompetitionId).length,
      },
      null,
      2
    )
  );
  console.log('\nDone');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
