import assert from 'node:assert/strict';
import test from 'node:test';
import sharedCache from '../sharedCache';
import { readSoccerAfDvpMatrix, soccerAfPlayerLogsKey, soccerAfRosterKey } from './clubCache';
import { currentSoccerClubSeasonYear } from './clubLeagues';

test('one set of player logs produces all DVP windows and is not reused across runs', async (t) => {
  const original = process.env;
  process.env = {
    ...original, NEXT_PUBLIC_SUPABASE_URL: 'https://db.invalid', SUPABASE_SERVICE_ROLE_KEY: 'test',
    UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '',
  };
  t.after(() => { process.env = original; });
  const { warmSoccerDvpStats } = await import('./dvpWarm');
  const { buildSoccerLeagueDvpMatrixFromAf } = await import('../soccerDvp');
  const season = currentSoccerClubSeasonYear();
  const players = Array.from({ length: 25 }, (_, i) => ({ playerId: String(i + 100), position: 'F' }));
  await sharedCache.setJSON(soccerAfRosterKey(39, season), { players }, 60);
  const games = Array.from({ length: 12 }, (_, i) => ({
    leagueId: 39, season, minutes: 90, opponentName: 'Arsenal', fixtureId: 200 + i,
    kickoffUnix: 1000 + i, stats: { goals: i, total_shots: 2 * i },
  }));
  const key = soccerAfPlayerLogsKey(players[0].playerId);
  await sharedCache.setJSON(key, { games }, 60);
  const bulk = t.mock.method(sharedCache, 'getJSONMany');
  const options = { scope: 'epl', seasons: [season], force: true };
  const result = await warmSoccerDvpStats(options);
  assert.equal(result.warmed, 3);
  assert.equal(bulk.mock.callCount(), 1);
  assert.equal(bulk.mock.calls[0].arguments[0].length, players.length);
  for (const timeframe of result.timeframes) {
    const stored = await readSoccerAfDvpMatrix(39, season, timeframe);
    const standalone = await buildSoccerLeagueDvpMatrixFromAf({
      leagueId: 39, seasonYear: season, competitionName: 'Premier League', timeframe,
    });
    assert.equal(stored?.opponentRows.length, 1);
    assert.deepEqual(stored?.opponentRows, standalone.opponentRows);
  }
  bulk.mock.resetCalls();
  assert.equal((await warmSoccerDvpStats({ ...options, force: false })).skipped, 3);
  assert.equal(bulk.mock.callCount(), 0);
  await sharedCache.setJSON(key, { games: [{ ...games[0], opponentName: 'Fulham' }] }, 60);
  await warmSoccerDvpStats(options);
  assert.deepEqual((await readSoccerAfDvpMatrix(39, season, 'last5'))?.opponents, ['Fulham']);
});
