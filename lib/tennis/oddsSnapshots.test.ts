import assert from 'node:assert/strict';
import test from 'node:test';
import { readTennisOddsSnapshot, readTennisOddsSnapshots } from './odds';

test('bulk tennis boards match single reads, including legacy AU rows, duplicates and misses', async (t) => {
  const original = process.env;
  process.env = { ...original, UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'test' };
  t.after(() => { process.env = original; });
  const values = new Map([
    ['tennis_odds_snapshot_v1_a', JSON.stringify({ matchId: 'a', bookmakers: [{ name: 'Sportsbet' }] })],
    ['tennis_odds_snapshot_v1_b', JSON.stringify({
      matchId: 'b', bookmakers: [], bet365Au: { name: 'bet365 au', region: 'au', H2H: { home: '-200' } },
    })],
    ['tennis_odds_snapshot_v1_empty', JSON.stringify({ bookmakers: [] })],
    ['tennis_odds_snapshot_v1_bad', JSON.stringify({ bookmakers: [null] })],
  ]);
  const ops: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const commands: string[][] = JSON.parse(String(init.body));
    return Response.json(commands.map(([op, ...keys]) => {
      ops.push(op);
      const rows = keys.map((key) => values.get(key) ?? null);
      return { result: op === 'MGET' ? rows : rows[0] };
    }));
  });
  const ids = ['a', '', ' b ', 'missing', 'empty', 'a'];
  const expected = await Promise.all(ids.map(readTennisOddsSnapshot));
  assert.equal(expected[2]?.bookmakers[0]?.H2H.home, '-200');
  ops.length = 0;
  const batch = await readTennisOddsSnapshots([...ids, 'bad']);
  assert.deepEqual(batch, [...expected, null]);
  assert.deepEqual(ops, ['MGET']);
});
