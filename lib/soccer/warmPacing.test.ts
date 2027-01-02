import assert from 'node:assert/strict';
import { test } from 'node:test';
import sharedCache from '@/lib/sharedCache';
import {
  soccerAfNextGameKey as nextKey,
  soccerAfTeamsKey as teamsKey,
  soccerAfWarmedFixturesKey as warmedKey,
} from '@/lib/soccer/clubCache';
import { currentSoccerClubSeasonYear, soccerProductDomestics } from '@/lib/soccer/clubLeagues';
import type { SoccerAfNextGameCache } from '@/lib/soccer/clubTypes';
import { warmSoccerAfClubCache } from '@/lib/soccer/clubWarm';
import { fixtureIsDue, isPastDeadline, nextGameIsDue } from '@/lib/soccer/warmPacing';

const MIN = 60_000;
const HOUR = 60 * MIN;
const now = Date.parse('2027-01-02T12:00:00Z');

function saved(ageMs: number, kickoffInMs: number | null): SoccerAfNextGameCache {
  return {
    fetchedAt: new Date(now - ageMs).toISOString(),
    teamId: 3,
    fixture: kickoffInMs == null ? null : { kickoffUnix: (now + kickoffInMs) / 1000 },
  } as SoccerAfNextGameCache;
}

test('next game is due when missing, kicked off or old', () => {
  assert.equal(nextGameIsDue(3, null, now), true);
  assert.equal(nextGameIsDue(3, saved(MIN, -MIN), now), true);
  assert.equal(nextGameIsDue(3, saved(10 * MIN, HOUR), now), false);
  assert.equal(nextGameIsDue(3, saved(10 * MIN, null), now), false);
  for (const id of [3, 4, 5]) assert.equal(nextGameIsDue(id, saved(75 * MIN, HOUR), now), true);
});

test('stat-less fixtures retry every run while recent, then daily', () => {
  const fx = (ageMs: number) => ({ id: 7, timestamp: (now - ageMs) / 1000 });
  assert.equal(fixtureIsDue(fx(100 * HOUR), {}, now), true);
  assert.equal(fixtureIsDue(fx(3 * HOUR), { 7: now - MIN }, now), true);
  assert.equal(fixtureIsDue(fx(100 * HOUR), { 7: now - HOUR }, now), false);
  assert.equal(fixtureIsDue(fx(100 * HOUR), { 7: now - 24 * HOUR }, now), true);
});

test('no deadline means never past it', () => {
  assert.equal(isPastDeadline(null), false);
  assert.equal(isPastDeadline(Date.now() - 1), true);
});

test('warm skips fresh squads and next games, retries failed squads, and stops at the deadline', async (t) => {
  const league = soccerProductDomestics()[0];
  const season = currentSoccerClubSeasonYear();
  const cache = new Map<string, unknown>();
  let requests: string[] = [];
  let squadsFail = true;
  const key = process.env.API_FOOTBALL_KEY;
  process.env.API_FOOTBALL_KEY = 'test';
  t.after(() => {
    if (key === undefined) delete process.env.API_FOOTBALL_KEY;
    else process.env.API_FOOTBALL_KEY = key;
  });
  cache.set(teamsKey(league.leagueId, season), { teams: [{ teamId: 1, name: 'A' }, { teamId: 2, name: 'B' }] });
  cache.set(warmedKey(league.leagueId, season), { fixtureIds: [] });
  t.mock.method(globalThis, 'setTimeout', (fn: () => void) => setImmediate(fn));
  t.mock.method(sharedCache, 'getJSON', async (k: string) => cache.get(k) ?? null);
  t.mock.method(sharedCache, 'getJSONMany', async (ks: string[]) => ks.map((k) => cache.get(k) ?? null));
  t.mock.method(sharedCache, 'setJSON', async (k: string, v: unknown) => void cache.set(k, v));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const { pathname, searchParams } = new URL(url);
    const name = searchParams.has('next') ? 'next' : pathname;
    requests.push(name);
    if (name === '/players/squads' && squadsFail) return new Response('', { status: 500 });
    return Response.json({ response: [] });
  });
  const run = async (deadlineAt?: number) => {
    requests = [];
    const result = await warmSoccerAfClubCache({ scope: league.key, seasons: [season], deadlineAt });
    return { result, count: (name: string) => requests.filter((r) => r === name).length };
  };

  const failed = await run();
  assert.equal(failed.count('next'), 2);
  assert.ok(cache.has(nextKey(1)));
  squadsFail = false;
  assert.equal((await run()).count('/players/squads'), 2, 'failed squads are retried');
  const settled = await run();
  assert.equal(settled.count('/players/squads'), 0);
  assert.equal(settled.count('next'), 0);
  assert.equal(settled.count('/fixtures'), 1, 'results are still checked every run');

  const late = await run(Date.now() - 1);
  assert.equal(requests.length, 0);
  assert.equal(late.result.leagues[0].skippedQuota, true);
});
