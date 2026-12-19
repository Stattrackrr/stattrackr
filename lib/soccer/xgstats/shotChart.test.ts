import assert from 'node:assert/strict';
import test from 'node:test';
import sharedCache from '../../sharedCache';
import { loadSoccerDefenseShotChart, withShotChartWarm } from './shotChart';
import { currentXgstatsSeasonYear } from './leagues';

test('concurrent opponents share league lookups only inside a warm and retain distinct shots', async (t) => {
  const players = Array.from({ length: 160 }, (_, i) => ({ id: String(i), slug: `player-${i}` }));
  let indexes = 0;
  const single = t.mock.method(sharedCache, 'getJSON', async (key: string) => {
    if (key.includes(':league-index:')) {
      indexes++;
      return { players, teams: Array(20).fill({}) };
    }
    return null;
  });
  const batches = t.mock.method(sharedCache, 'getJSONMany', async (keys: string[]) =>
    keys.map((_, i) => ({
      shots: [{
        x: 80, y: 40, xg: 0.2, situation: 'OpenPlay', outcome: 'saved',
        opponent: i < 60 ? 'Arsenal' : 'Chelsea', season: String(currentXgstatsSeasonYear()),
      }],
    }))
  );
  t.mock.method(sharedCache, 'setJSON', async () => {});
  const load = (teamName: string) => loadSoccerDefenseShotChart({ teamName, leagueId: 39 });
  const [one, two] = await withShotChartWarm(() => Promise.all([load('Arsenal'), load('Chelsea')]));
  assert.equal(one.shotCount, 60);
  assert.equal(two.shotCount, 100);
  assert.equal(indexes, 1);
  assert.equal(single.mock.callCount(), 3); // Two opponent entries + one shared league.
  assert.equal(batches.mock.callCount(), 1);
  assert.equal(batches.mock.calls[0].arguments[0].length, 160);
  await withShotChartWarm(() => load('Arsenal'));
  await load('Arsenal');
  assert.equal(indexes, 3);
});
