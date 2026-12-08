/**
 * One-shot: feeders + cups + DVP/STE + oddsnet + props list rebuild.
 * Usage: npx tsx -r dotenv/config scripts/_warm-soccer-cups-now.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

async function main() {
  const { warmSoccerAfClubCache, warmSoccerAfCupCache } = await import('../lib/soccer/clubWarm');
  const { warmSoccerDvpStats } = await import('../lib/soccer/dvpWarm');
  const { warmSoccerSteStats } = await import('../lib/soccer/steWarm');
  const { warmSoccerOddsNet } = await import('../lib/soccer/oddsNetWarm');
  const { getSoccerPlayerPropsList } = await import('../lib/soccer/playerPropsList');
  const { getSharedCacheBackend } = await import('../lib/sharedCache');
  const { soccerClubChartHistoryYears } = await import('../lib/soccer/clubLeagues');

  console.log('cache backend', getSharedCacheBackend());
  const years = soccerClubChartHistoryYears();
  console.log('seasons', years);

  console.log('\n=== 1/5 Feeders (UEFA opponent domestics) ===');
  const feeders = await warmSoccerAfClubCache({
    scope: 'feeders',
    yearsBack: years.length,
    maxFixtures: Number(process.env.FEEDER_MAX_FIXTURES || 200),
    maxRequests: Number(process.env.FEEDER_MAX_REQUESTS || 800),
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
        requestCount: feeders.requestCount,
        elapsedMs: feeders.elapsedMs,
        leagues: feeders.leagues.map((l) => ({
          key: l.key,
          season: l.season,
          warmed: l.warmedThisRun,
          already: l.alreadyWarmed,
          finished: l.finishedFixtures,
          skipped: l.skippedQuota,
          error: l.error,
        })),
      },
      null,
      2
    )
  );

  console.log('\n=== 2/5 Cups + UEFA into player logs ===');
  const cups = await warmSoccerAfCupCache({
    scope: 'all',
    seasons: years,
    maxFixtures: Number(process.env.CUP_MAX_FIXTURES || 150),
    maxRequests: Number(process.env.CUP_MAX_REQUESTS || 600),
    includeTeamStats: true,
  });
  console.log(
    JSON.stringify(
      {
        ok: cups.ok,
        requestCount: cups.requestCount,
        elapsedMs: cups.elapsedMs,
        leagues: cups.leagues.map((l) => ({
          key: l.key,
          season: l.season,
          warmed: l.warmedThisRun,
          already: l.alreadyWarmed,
          finished: l.finishedFixtures,
          skipped: l.skippedQuota,
          error: l.error,
        })),
      },
      null,
      2
    )
  );

  console.log('\n=== 3/5 DVP (product + feeders) ===');
  const dvp = await warmSoccerDvpStats({
    scope: 'with-feeders',
    seasons: [years[0], years[0] - 1],
    force: true,
  });
  console.log(
    JSON.stringify(
      {
        ok: dvp.ok,
        warmed: dvp.warmed,
        skipped: dvp.skipped,
        failed: dvp.failed,
        elapsedMs: dvp.elapsedMs,
      },
      null,
      2
    )
  );

  console.log('\n=== 4/5 STE (product + feeders) ===');
  const ste = await warmSoccerSteStats({
    scope: 'with-feeders',
    seasons: years,
    force: true,
  });
  console.log(
    JSON.stringify(
      {
        ok: ste.ok,
        warmed: ste.warmed,
        failed: ste.failed,
        elapsedMs: ste.elapsedMs,
      },
      null,
      2
    )
  );

  console.log('\n=== 5/5 Oddsnet + props list ===');
  const odds = await warmSoccerOddsNet({ force: true });
  console.log(
    JSON.stringify(
      {
        ok: odds.ok,
        listed: odds.listed,
        snapped: odds.snapped,
        games: odds.games,
        leagues: odds.leagues,
        error: odds.error,
      },
      null,
      2
    )
  );

  const props = await getSoccerPlayerPropsList({ refresh: true });
  const cupGames = (props.games || []).filter((g) => g.soccerCompetitionId || g.soccerCompetitionKey);
  console.log(
    JSON.stringify(
      {
        propsOk: props.success,
        propsCount: props.propsCount,
        gamesCount: props.gamesCount,
        cupGames: cupGames.length,
        cupGameSample: cupGames.slice(0, 8).map((g) => ({
          home: g.homeTeam,
          away: g.awayTeam,
          comp: g.soccerCompetitionName,
          domestic: g.soccerLeagueName,
        })),
      },
      null,
      2
    )
  );

  const ok =
    feeders.ok && cups.ok && dvp.ok && ste.ok && odds.ok && props.success !== false;
  if (!ok) process.exitCode = 1;
  console.log('\nDone', ok ? 'OK' : 'WITH_ERRORS');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
