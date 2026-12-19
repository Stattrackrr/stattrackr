import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import sharedCache from '@/lib/sharedCache';
import {
  patchSoccerAfPlayerGamePositions,
  soccerAfFixtureLineupsKey as lineupKey,
  soccerAfPlayerLogsKey as logsKey,
  soccerAfRosterKey,
  soccerAfWarmedFixturesKey,
} from './clubCache';
import type { SoccerAfPlayerLogsCache, SoccerAfRosterCache } from './clubTypes';
import { warmSoccerLineupRoles } from './lineupWarm';

const options = { scope: 'epl', season: 2025 };
const rosterKey = soccerAfRosterKey(39, options.season);
const game = (fixtureId: number, position: string, minutes = 90) => ({
  fixtureId, position, minutes, leagueId: 39, season: options.season, stats: { goals: 1 },
});

function localWarm(t: TestContext, fixtureIds: number[]) {
  const cache = new Map<string, unknown>();
  const batches: string[][] = [];
  const singles: string[] = [];
  const writes: string[] = [];
  const fetched: number[] = [];
  const responses = new Map<number, unknown[]>();
  const apiKey = process.env.API_FOOTBALL_KEY;
  process.env.API_FOOTBALL_KEY = 'test';
  t.after(() => {
    if (apiKey == null) delete process.env.API_FOOTBALL_KEY;
    else process.env.API_FOOTBALL_KEY = apiKey;
  });
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    const url = new URL(input);
    if (url.pathname === '/fixtures') {
      return Response.json({
        response: fixtureIds.map((id) => ({
          fixture: { id, timestamp: id, status: { short: id > 0 ? 'FT' : 'NS' } },
        })),
      });
    }
    assert.equal(url.pathname, '/fixtures/lineups');
    const id = Number(url.searchParams.get('fixture'));
    fetched.push(id);
    return Response.json({ response: responses.get(id) ?? [] });
  });
  t.mock.method(sharedCache, 'getJSON', async (key: string) => {
    singles.push(key);
    return cache.get(key) ?? null;
  });
  t.mock.method(sharedCache, 'getJSONMany', async (keys: string[]) => {
    batches.push(keys);
    return keys.map((key) => cache.get(key) ?? null);
  });
  t.mock.method(sharedCache, 'setJSON', async (key: string, value: unknown) => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    writes.push(key);
    cache.set(key, value);
  });
  const roster = () => (cache.get(rosterKey) as SoccerAfRosterCache).players;
  return { cache, batches, singles, writes, fetched, responses, roster };
}

test('cached fixtures and unchanged logs are batched once, with league-local roster roles', async (t) => {
  const ids = Array.from({ length: 45 }, (_, i) => i + 1);
  const { cache, batches, singles, writes, roster } = localWarm(t, ids);
  for (const id of ids) {
    const playerId = String(id);
    cache.set(lineupKey(id), { away: { starters: [{ playerId, grid: '2:1' }] } });
    cache.set(logsKey(id), { playerId, games: [game(id, 'CB')] });
  }
  const players = [...ids, 46, 47, 46].map((id) => ({ playerId: String(id), position: 'D' }));
  cache.set(rosterKey, { leagueId: 39, season: options.season, players });
  cache.set(logsKey(46), { games: 'invalid' });
  cache.set(logsKey(47), { games: [game(47, 'M', 90), game(48, 'LM', 5)] });

  const result = await warmSoccerLineupRoles(options);
  assert.equal(result.ok, true);
  assert.equal(result.leagues[0].alreadyCached, 45);
  assert.equal(result.requestCount, 1);
  assert.equal(result.rolesPatched, 0);
  assert.deepEqual(singles, [soccerAfWarmedFixturesKey(39, options.season), rosterKey]);
  assert.deepEqual(batches.map((b) => b.length), [20, 20, 5, 20, 20, 5, 2]);
  assert.deepEqual(batches.flat(), [...ids.map(lineupKey), ...[...ids, 46, 47].map(logsKey)]);
  assert.deepEqual(writes, [rosterKey]);
  assert.deepEqual(roster().map((p) => p.position), [...ids.map(() => 'CB'), 'D', 'LM', 'D']);

  cache.set(logsKey(1), { playerId: '1', games: [
    game(1, 'CB', 45), game(2, 'RB', 60), { ...game(3, 'LB'), season: 2024 },
    { ...game(4, 'LB'), leagueId: 140 }, game(5, 'LB', 0),
  ] });
  await warmSoccerLineupRoles(options);
  assert.equal(roster()[0].position, 'RB');
});

test('warmed fixtures first; cached hits survive the fetch cap, until the first miss', async (t) => {
  const { cache, fetched, responses, writes, batches, roster } = localWarm(t, [3, 2, 1, 0, 3, 4]);
  cache.set(soccerAfWarmedFixturesKey(39, options.season), { fixtureIds: [3] });
  cache.set(lineupKey(3), { home: { starters: [] } });
  cache.set(lineupKey(1), { home: { starters: [{ playerId: '7', grid: '2:1' }] } });
  cache.set(logsKey(7), { playerId: '7', games: [game(1, 'D'), game(3, 'D')] });
  cache.set(rosterKey, { leagueId: 39, season: options.season, players: [{ playerId: '7', position: 'D' }] });
  responses.set(3, [{ team: { id: 5 }, startXI: [{ player: { id: 7, name: 'Seven', grid: '2:1' } }] }]);

  const result = await warmSoccerLineupRoles({ ...options, maxFixtures: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.leagues[0].finished, 5);
  assert.equal(result.leagues[0].alreadyCached, 2);
  assert.equal(result.leagues[0].skippedQuota, true);
  assert.equal(result.fetched, 1);
  assert.equal(result.rolesPatched, 2);
  assert.equal(result.playersTouched, 1);
  assert.deepEqual(batches[0], [3, 1, 2, 4].map(lineupKey));
  assert.deepEqual(fetched, [3]);
  assert.deepEqual(writes, [lineupKey(3), logsKey(7), rosterKey]);
  assert.deepEqual((cache.get(logsKey(7)) as SoccerAfPlayerLogsCache).games, [game(1, 'CB'), game(3, 'CB')]);
  assert.equal(roster()[0].position, 'CB');
});

test('cold cache stops reading after the first over-budget miss and leaves an absent roster alone', async (t) => {
  const ids = Array.from({ length: 45 }, (_, i) => i + 1);
  const { batches, fetched, singles, writes } = localWarm(t, ids);
  const result = await warmSoccerLineupRoles({ ...options, maxFixtures: 2 });
  assert.equal(result.ok, true);
  assert.equal(result.leagues[0].skippedQuota, true);
  assert.equal(result.requestCount, 3);
  assert.deepEqual(fetched, [1, 2]);
  assert.deepEqual(batches, [ids.slice(0, 20).map(lineupKey)]);
  assert.deepEqual(singles, [soccerAfWarmedFixturesKey(39, options.season), rosterKey]);
  assert.deepEqual(writes, []);
});

test('forced empty fetch bypasses cache, counts against request budget and does not overwrite', async (t) => {
  const { cache, batches, singles, writes, fetched } = localWarm(t, [2, 1]);
  cache.set(lineupKey(1), { home: { starters: [{ playerId: '1', grid: '2:1' }] } });
  const result = await warmSoccerLineupRoles({
    ...options, maxRequests: 2, force: true, refreshRosterRoles: false,
  });
  assert.equal(result.requestCount, 2);
  assert.equal(result.fetched, 1);
  assert.equal(result.leagues[0].skippedQuota, true);
  assert.deepEqual(fetched, [1]);
  assert.deepEqual(singles, [soccerAfWarmedFixturesKey(39, options.season)]);
  assert.deepEqual(batches, []);
  assert.deepEqual(writes, []);
});

test('patches keep first match, skip absent logs and preserve intervening stats writes', async (t) => {
  const { cache, writes } = localWarm(t, []);
  for (const playerId of ['1', '2']) cache.set(logsKey(playerId), { playerId, games: [game(1, 'D')] });
  const set = sharedCache.setJSON;
  t.mock.method(sharedCache, 'setJSON', async (key: string, value: unknown, ttl: number) => {
    await set(key, value, ttl);
    if (key === logsKey(1)) cache.set(logsKey(2), { playerId: '2', games: [game(1, 'D'), game(2, 'CM')] });
  });
  const result = await patchSoccerAfPlayerGamePositions([
    { playerId: '1', fixtureId: 1, position: 'LB' },
    { playerId: '1', fixtureId: 1, position: 'RB' },
    { playerId: '3', fixtureId: 1, position: 'GK' },
    { playerId: '2', fixtureId: 1, position: 'CB' },
  ]);
  assert.deepEqual(result, { playersTouched: 2, gamesPatched: 2 });
  assert.deepEqual(writes, [logsKey(1), logsKey(2)]);
  assert.deepEqual((cache.get(logsKey(1)) as SoccerAfPlayerLogsCache).games, [game(1, 'LB')]);
  assert.deepEqual((cache.get(logsKey(2)) as SoccerAfPlayerLogsCache).games, [game(1, 'CB'), game(2, 'CM')]);
});
