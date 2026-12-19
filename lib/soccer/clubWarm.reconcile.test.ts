import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import sharedCache, { type SharedCacheCasEntry } from '@/lib/sharedCache';
import {
  soccerAfTeamFixtureStatsKey as statsKey,
  soccerAfTeamResultsKey as resultsKey,
  soccerAfTeamsKey as teamsKey,
  soccerAfWarmedFixturesKey as warmedKey,
} from '@/lib/soccer/clubCache';
import type { SoccerAfTeamResultsCache } from '@/lib/soccer/clubTypes';
import { backfillSoccerTeamStatsForSte, reconcileSoccerTeamResultsFromWarmed as reconcile } from '@/lib/soccer/clubWarm';

function fixture(id: number, home = 1, away = 2, status = 'FT') {
  return {
    fixture: { id, date: '2025-02-01T12:00:00Z', timestamp: id, status: { short: status } },
    teams: { home: { id: home, name: `Team ${home}` }, away: { id: away, name: `Team ${away}` } },
    league: { id: 39, name: 'Premier League', season: 2025 },
    goals: { home: 2, away: 1 },
  };
}

function setup(t: TestContext, fixtures: ReturnType<typeof fixture>[]) {
  const cache = new Map<string, unknown>();
  const batches: string[][] = [];
  const writes: string[] = [];
  const requests: string[] = [];
  const originalKey = process.env.API_FOOTBALL_KEY;
  process.env.API_FOOTBALL_KEY = 'test';
  t.after(() => {
    if (originalKey === undefined) delete process.env.API_FOOTBALL_KEY;
    else process.env.API_FOOTBALL_KEY = originalKey;
  });
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname, search } = new URL(url);
    requests.push(pathname + search);
    return Response.json({ response: fixtures });
  });
  cache.set(warmedKey(39, 2025), { fixtureIds: fixtures.map((f) => f.fixture.id) });
  const singles: string[] = [];
  t.mock.method(sharedCache, 'getJSON', async (key: string) => {
    singles.push(key);
    return cache.get(key) ?? null;
  });
  t.mock.method(sharedCache, 'getJSONMany', async (keys: string[]) => {
    batches.push(keys);
    return keys.map((key) => cache.get(key) ?? null);
  });
  // Exercise the real merge logic, including its sort, cap and richer-stat preference.
  t.mock.method(sharedCache, 'getRawManyStrict', async (keys: string[]) =>
    keys.map((key) => JSON.stringify(cache.get(key)) ?? null)
  );
  t.mock.method(sharedCache, 'casSetMany', async (entries: SharedCacheCasEntry[]) =>
    entries.map(({ key, value }) => {
      writes.push(key);
      cache.set(key, value);
      return true;
    })
  );
  const matches = (team: number) => (cache.get(resultsKey(team)) as SoccerAfTeamResultsCache).matches;
  return { cache, singles, batches, writes, requests, matches };
}

test('batches each team once and checks only one stats key for complete fixtures with home stats', async (t) => {
  const fixtures = Array.from({ length: 75 }, (_, i) => fixture(i + 1));
  const { cache, singles, batches, writes, requests } = setup(t, fixtures);
  const matches = fixtures.map(({ fixture: { id } }) => {
    cache.set(statsKey(id, 1), { stats: { shots: 0 } });
    return { fixtureId: id, awayStats: { shots: 3 } };
  });
  cache.set(resultsKey(1), { matches });
  cache.set(resultsKey(2), { matches });

  const result = await reconcile({ scope: 'epl', seasons: [2025] });
  assert.deepEqual(result.byLeague, [
    { key: 'epl', season: 2025, checked: 75, alreadyOk: 75, repaired: 0, missingStats: 0 },
  ]);
  assert.deepEqual(singles, [warmedKey(39, 2025)]);
  assert.deepEqual(batches[0], [resultsKey(1), resultsKey(2)]);
  assert.deepEqual(batches.slice(1).flat(), fixtures.map((f) => statsKey(f.fixture.id, 1)));
  assert.ok(batches.every((batch) => batch.length > 0 && batch.length <= 40));
  assert.ok(batches.length <= 6);
  assert.deepEqual(writes, []);
  assert.deepEqual(requests, ['/fixtures?league=39&season=2025']);
});

test('STE backfill skips complete sides in bulk and rechecks missing sides before requesting stats', async (t) => {
  const fixtures = Array.from({ length: 75 }, (_, i) => fixture(i + 1));
  const { cache, singles, batches, writes, requests } = setup(t, fixtures);
  const matches = fixtures.map(({ fixture: { id } }) => ({
    fixtureId: id, season: 2025, leagueId: 39, home: { id: 1 }, homeStats: { shots: 0 }, awayStats: { shots: 2 },
  }));
  cache.set(teamsKey(39, 2025), { teams: [{ teamId: 1 }, { teamId: 2 }] });
  cache.set(resultsKey(1), { matches });
  cache.set(resultsKey(2), { matches });
  const getMany = sharedCache.getJSONMany;
  t.mock.method(sharedCache, 'getJSONMany', async (keys: string[]) => {
    const rows = await getMany(keys);
    // Away stats missing during prefetch, filled by another warm before the recheck.
    if (batches.length === 2) rows[1] = { matches: [{ ...matches[74], awayStats: {} }, ...matches.slice(0, 74)] };
    return rows;
  });
  const result = await backfillSoccerTeamStatsForSte({ scope: 'epl', seasons: [2025] });
  assert.equal(result.skippedOk, 75);
  assert.equal(result.backfilled, 0);
  assert.deepEqual(singles.filter((key) => key === resultsKey(1) || key === resultsKey(2)), [resultsKey(2)]);
  assert.equal(batches.length, 2);
  assert.deepEqual(writes, []);
  assert.deepEqual(requests, ['/fixtures?league=39&season=2025']);
});

test('preserves missing-stats precedence, ordered repairs, duplicates and one-sided stats', async (t) => {
  const { cache, batches, writes, matches } = setup(t, [
    fixture(9), fixture(4, 1, 2, 'AET'), fixture(4), fixture(2, 3, 1, 'PEN'),
    fixture(5), fixture(6, 5, 6, 'NS'), fixture(7, 7, 8),
  ]);
  cache.set(warmedKey(39, 2025), { fixtureIds: [2, 4, 5, 6, 9] });
  const complete = [9, 5].map((fixtureId) => ({ fixtureId, homeStats: { shots: 1 } }));
  cache.set(resultsKey(1), { matches: [...complete, { fixtureId: 4, homeStats: { shots: 2, cards: 0 } }] });
  cache.set(resultsKey(2), { matches: complete });
  cache.set(resultsKey(3), { matches: 'invalid' });
  cache.set(statsKey(9, 2), { stats: {} });
  cache.set(statsKey(4, 2), { stats: { shots: 6 } });
  cache.set(statsKey(2, 3), { stats: { shots: 3 } });
  cache.set(statsKey(2, 1), { stats: { shots: 5 } });
  cache.set(statsKey(5, 2), { stats: { possession: null } });

  const { elapsedMs, ...result } = await reconcile({ scope: 'epl', seasons: [2024, 2025, 2025] });
  assert.ok(elapsedMs >= 0);
  const counts = { checked: 5, alreadyOk: 2, missingStats: 1, repaired: 2 };
  assert.deepEqual(result, {
    ok: true, scope: 'epl', seasons: [2025, 2024], ...counts,
    byLeague: [
      { key: 'epl', season: 2025, ...counts },
      { key: 'epl', season: 2024, checked: 0, alreadyOk: 0, missingStats: 0, repaired: 0 },
    ],
  });
  assert.deepEqual(batches[0], [resultsKey(1), resultsKey(2), resultsKey(3)]);
  assert.equal(new Set(batches.flat()).size, batches.flat().length);
  assert.deepEqual(writes, [1, 2, 3, 1].map(resultsKey));
  assert.deepEqual(matches(1).find((m) => m.fixtureId === 4)?.homeStats, { shots: 2, cards: 0 });
  assert.deepEqual(matches(2).find((m) => m.fixtureId === 4)?.awayStats, { shots: 6 });
  assert.deepEqual(matches(3)[0].homeStats, { shots: 3 });
  assert.deepEqual(matches(3)[0].awayStats, { shots: 5 });
});

test('rechecks a prefetched complete fixture evicted by an earlier capped merge', async (t) => {
  const { cache, matches } = setup(t, [fixture(121), fixture(1)]);
  const full = Array.from({ length: 120 }, (_, i) => ({
    fixtureId: i + 1, kickoffUnix: i + 1, homeStats: { shots: 2 },
  }));
  cache.set(resultsKey(1), { matches: full });
  cache.set(resultsKey(2), { matches: [full[0]] });
  cache.set(statsKey(121, 1), { stats: { shots: 9 } });
  cache.set(statsKey(1, 1), { stats: { shots: 2 } });
  cache.set(statsKey(1, 2), { stats: { shots: 8 } });

  const result = await reconcile({ scope: 'epl', seasons: [2025] });
  assert.equal(result.repaired, 2);
  assert.equal(result.alreadyOk, 0);
  assert.deepEqual(matches(2).find((m) => m.fixtureId === 1)?.awayStats, { shots: 8 });
});

test('a failed away merge leaves partial counts and the next league still runs', async (t) => {
  const { cache, writes, requests } = setup(t, [fixture(1), fixture(2), fixture(3)]);
  cache.set(warmedKey(140, 2025), { fixtureIds: [3] });
  cache.set(statsKey(2, 1), { stats: { shots: 1 } });
  cache.set(statsKey(3, 2), { stats: { shots: 2 } });
  const read = sharedCache.getRawManyStrict;
  let failed = false;
  t.mock.method(sharedCache, 'getRawManyStrict', async (keys: string[]) => {
    if (!failed && keys[0] === resultsKey(2)) {
      failed = true;
      throw new Error('strict read failed');
    }
    return read(keys);
  });

  const result = await reconcile({ scope: 'epl,la-liga', seasons: [2025] });
  assert.deepEqual(result.byLeague, [
    { key: 'epl', season: 2025, checked: 2, alreadyOk: 0, missingStats: 1, repaired: 0 },
    { key: 'la-liga', season: 2025, checked: 1, alreadyOk: 0, missingStats: 0, repaired: 1 },
  ]);
  assert.deepEqual(writes, [1, 1, 2].map(resultsKey));
  assert.deepEqual(requests, ['/fixtures?league=39&season=2025', '/fixtures?league=140&season=2025']);
});
