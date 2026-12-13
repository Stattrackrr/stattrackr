import { config } from 'dotenv';
config({ path: '.env.local' });

async function main() {
  const { runSoccerShadowArm } = await import('@/lib/aiPicks/soccer/run');
  const s = await runSoccerShadowArm({ dryRun: true });
  console.log(
    JSON.stringify(
      {
        leagues: s.leagues,
        boardGames: s.boardGames,
        leagueGames: s.leagueGames,
        candidates: s.candidates,
        funnel: s.funnel,
        eligible: s.eligible,
        cappedOut: s.cappedOut,
        snapQuotes: s.snapQuotes,
        snapSkippedUnchanged: s.snapSkippedUnchanged,
        xiResolved: s.games.filter((g) => g.xiFixtureId).length,
        xiConfirmed: s.games.filter((g) => g.xiConfirmed).length,
        games: s.games.slice(0, 8).map((g) => ({
          label: g.label,
          tip: g.tip,
          xi: g.xiFixtureId ? `af=${g.xiFixtureId} via=${g.xiVia} conf=${g.xiConfirmed}` : 'unresolved',
          starters: g.xiConfirmed ? `${g.startersMatched}/${g.startersOnXi}` : null,
          priced: g.priced,
          passedEdge: g.passedEdge,
          unmatched: g.unmatched,
        })),
        skipped: s.skipped.slice(0, 12),
        errors: s.errors,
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
