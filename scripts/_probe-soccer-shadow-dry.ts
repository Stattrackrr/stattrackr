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
        eligible: s.eligible,
        snapQuotes: s.snapQuotes,
        skipped: s.skipped.slice(0, 8),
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
