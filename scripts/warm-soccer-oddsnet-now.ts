import { config } from 'dotenv';
config({ path: '.env.local' });

async function main() {
  // Import AFTER dotenv — sharedCache reads UPSTASH_* at module load.
  const { warmSoccerOddsNet } = await import('../lib/soccer/oddsNetWarm');
  const { readSoccerOddsNetBoard } = await import('../lib/soccer/oddsNetCache');
  const { findSoccerOddsNetGame, soccerPlayerPropsByStat } = await import('../lib/soccer/oddsApiNet');
  const { getSharedCacheBackend } = await import('../lib/sharedCache');

  console.log('cache backend', getSharedCacheBackend());
  const skipWarm = process.argv.includes('--probe-only');

  if (!skipWarm) {
    console.log('Warming soccer odds-api.net (next 48h, force)…');
    const r = await warmSoccerOddsNet({ force: true });
    console.log(
      JSON.stringify(
        {
          ok: r.ok,
          listed: r.listed,
          snapped: r.snapped,
          reused: r.reused,
          requests: r.requests,
          games: r.games,
          persistedGames: (r as { persistedGames?: number }).persistedGames,
          redisMisses: (r as { redisMisses?: number }).redisMisses,
          error: r.error,
        },
        null,
        2
      )
    );
    if (!r.ok) process.exit(1);
  }

  const board = await readSoccerOddsNetBoard();
  console.log('hydrated board games', board?.games?.length ?? 0, 'fetchedAt', board?.fetchedAt);

  const probes = [
    { player: 'Elliot Anderson', team: 'Manchester City' },
    { player: 'Elliot Anderson', team: 'Nottingham Forest' },
    { player: 'Chris Wood', team: 'Nottingham Forest' },
    { player: 'Erling Haaland', team: 'Manchester City' },
  ];
  for (const p of probes) {
    const game = findSoccerOddsNetGame(board?.games ?? [], p.team, null, p.player);
    const byStat = game ? soccerPlayerPropsByStat(game.playerProps, p.player) : {};
    console.log(
      p.player,
      '@',
      p.team,
      '->',
      game ? `${game.homeTeam} vs ${game.awayTeam}` : null,
      'stats',
      Object.keys(byStat),
      'goalsBooks',
      byStat.goals?.length ?? 0,
      'shotsBooks',
      byStat.total_shots?.length ?? 0
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
