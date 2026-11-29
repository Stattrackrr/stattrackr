import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import sharedCache from '@/lib/sharedCache';
import {
  BONUS_SNAP_REUSE_MS,
  fetchBonusLiveSnapshots,
  isCoreBoardLeague,
  type BonusLiveResult,
} from './bonusLive';
import type { ToolsSnapshot } from './fetch';

const mem = new Map<string, unknown>();
const origGet = sharedCache.getJSON.bind(sharedCache);
const origSet = sharedCache.setJSON.bind(sharedCache);
const origFetch = globalThis.fetch;
let prevKey: string | undefined;
let fetchPaths: string[] = [];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function pathOf(input: RequestInfo | URL): string {
  const url = String(input);
  const i = url.indexOf('/v1/');
  return i >= 0 ? url.slice(i + 3) : url;
}

before(() => {
  prevKey = process.env.ODDS_API_NET_KEY;
  process.env.ODDS_API_NET_KEY = 'test-key';
  (sharedCache as { getJSON: typeof sharedCache.getJSON }).getJSON = async <T,>(key: string) =>
    (mem.has(key) ? (mem.get(key) as T) : null);
  (sharedCache as { setJSON: typeof sharedCache.setJSON }).setJSON = async (key, value) => {
    mem.set(key, value);
  };
});

after(() => {
  if (prevKey === undefined) delete process.env.ODDS_API_NET_KEY;
  else process.env.ODDS_API_NET_KEY = prevKey;
  (sharedCache as { getJSON: typeof sharedCache.getJSON }).getJSON = origGet;
  (sharedCache as { setJSON: typeof sharedCache.setJSON }).setJSON = origSet;
  globalThis.fetch = origFetch;
});

beforeEach(() => {
  mem.clear();
  fetchPaths = [];
});

function installOddsNetMock(opts?: { emptyEvents?: boolean }) {
  const startSec = Math.floor((Date.now() + 2 * 3600_000) / 1000);
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = pathOf(input);
    fetchPaths.push(path);
    if (path.startsWith('/coverage')) {
      return jsonResponse({
        leagues: [
          { sport: 'american football', league: 'NFL' },
          { sport: 'basketball', league: 'NBA' },
          { sport: 'basketball', league: 'NBL' },
          { sport: 'basketball', league: 'WNBA' },
          { sport: 'tennis', league: 'ATP' },
          { sport: 'soccer', league: 'EPL' },
        ],
      });
    }
    if (path.startsWith('/events?')) {
      if (opts?.emptyEvents) return jsonResponse({ items: [] });
      if (path.includes('sport=american+football') || path.includes('league=NFL')) {
        return jsonResponse({
          items: [
            {
              event_id: 'nfl-1',
              start_time: startSec,
              event_state: 'scheduled',
              home_team: 'Chiefs',
              away_team: 'Bills',
              bookmakers: ['sportsbet'],
            },
          ],
        });
      }
      if (path.includes('league=EPL') || path.includes('sport=soccer')) {
        return jsonResponse({
          items: [
            {
              event_id: 'epl-1',
              start_time: startSec + 60,
              event_state: 'pre-match',
              home_team: 'Arsenal',
              away_team: 'Chelsea',
              bookmakers: ['sportsbet'],
            },
          ],
        });
      }
      if (path.includes('league=WNBA')) {
        return jsonResponse({
          items: [
            {
              event_id: 'wnba-1',
              start_time: startSec + 120,
              event_state: 'scheduled',
              home_team: 'Aces',
              away_team: 'Liberty',
              bookmakers: ['sportsbet'],
            },
          ],
        });
      }
      return jsonResponse({ items: [] });
    }
    if (path.includes('/odds/snapshot')) {
      const id = path.match(/\/events\/([^/]+)\//)?.[1] ?? 'unknown';
      return jsonResponse({
        items: [
          {
            bookmaker: 'sportsbet',
            bet_type: 'moneyline',
            odds: 1.91,
            side: 'home',
            market_key: `ml-${id}`,
          },
          {
            bookmaker: 'tab',
            bet_type: 'moneyline',
            odds: 1.95,
            side: 'away',
          },
        ],
        // Intentionally stale bookmaker scrape time — reuse must use pulledAtMs, not this.
        bookmaker_as_of_ts_ms: { sportsbet: Date.now() - 6 * 3600_000 },
        complete: true,
      });
    }
    return jsonResponse({ error: 'unexpected' }, 404);
  }) as typeof fetch;
}

test('isCoreBoardLeague skips NBA, NBL, and all tennis', () => {
  assert.equal(isCoreBoardLeague('basketball', 'NBA'), true);
  assert.equal(isCoreBoardLeague('basketball', 'NBL'), true);
  assert.equal(isCoreBoardLeague('basketball', 'WNBA'), false);
  assert.equal(isCoreBoardLeague('tennis', 'ATP'), true);
  assert.equal(isCoreBoardLeague('tennis', 'Challenger'), true);
  assert.equal(isCoreBoardLeague('american football', 'NFL'), false);
  assert.equal(isCoreBoardLeague('soccer', 'EPL'), false);
});

test('first warm pull skips core leagues, stamps pulledAtMs, and caches coverage', async () => {
  installOddsNetMock();
  const live = await fetchBonusLiveSnapshots({
    bonusBook: 'sportsbet',
    heldBooks: ['tab', 'ladbrokes'],
  });

  assert.ok(live.requests >= 2);
  assert.ok(live.eventsSnapshotted >= 1);
  assert.equal(live.eventsReused, 0);
  assert.ok(live.snapshots.every((s) => typeof s.pulledAtMs === 'number' && s.pulledAtMs > 0));
  assert.ok(live.snapshots.every((s) => !isCoreBoardLeague(s.event.apiSport, s.event.league)));
  assert.ok(!fetchPaths.some((p) => p.includes('league=NBA') || p.includes('league=NBL') || p.includes('sport=tennis')));
  assert.ok(fetchPaths.some((p) => p.startsWith('/coverage')));
  assert.ok(mem.has('tools:bonus-coverage:v1'));
});

test('second pull reuses fresh snapshots and coverage cache (no OddsNet spend)', async () => {
  installOddsNetMock();
  const first = await fetchBonusLiveSnapshots({
    bonusBook: 'sportsbet',
    heldBooks: ['tab'],
  });
  assert.ok(first.snapshots.length >= 1);
  const afterFirst = fetchPaths.length;

  fetchPaths = [];
  const second = await fetchBonusLiveSnapshots({
    bonusBook: 'sportsbet',
    heldBooks: ['tab'],
    reuse: first.snapshots,
  });

  assert.equal(second.requests, 0);
  assert.equal(second.eventsSnapshotted, 0);
  assert.ok(second.eventsReused >= first.snapshots.length);
  assert.equal(second.snapshots.length, first.snapshots.length);
  assert.equal(fetchPaths.length, 0);
  assert.ok(afterFirst > 0);
});

test('stale pulledAtMs forces a snapshot refresh', async () => {
  installOddsNetMock();
  const first = await fetchBonusLiveSnapshots({
    bonusBook: 'sportsbet',
    heldBooks: ['tab'],
  });
  const stale: ToolsSnapshot[] = first.snapshots.map((s) => ({
    ...s,
    pulledAtMs: Date.now() - BONUS_SNAP_REUSE_MS - 1_000,
  }));

  fetchPaths = [];
  const second = await fetchBonusLiveSnapshots({
    bonusBook: 'sportsbet',
    heldBooks: ['tab'],
    reuse: stale,
  });

  assert.ok(second.eventsSnapshotted >= 1);
  assert.ok(fetchPaths.some((p) => p.includes('/odds/snapshot')));
  // Coverage + event lists still cached from first pull.
  assert.ok(!fetchPaths.some((p) => p.startsWith('/coverage')));
});

test('empty OddsNet listing keeps the prior reuse board', async () => {
  installOddsNetMock();
  const first = await fetchBonusLiveSnapshots({
    bonusBook: 'sportsbet',
    heldBooks: ['tab'],
  });
  assert.ok(first.snapshots.length >= 1);

  installOddsNetMock({ emptyEvents: true });
  // Keep coverage/event-list cache empty so listing returns nothing from API path too.
  for (const key of [...mem.keys()]) {
    if (key.startsWith('tools:bonus-events:')) mem.delete(key);
  }

  const second = await fetchBonusLiveSnapshots({
    bonusBook: 'sportsbet',
    heldBooks: ['tab'],
    reuse: first.snapshots,
  });

  assert.ok(second.snapshots.length >= 1);
  assert.equal(second.snapshots[0]!.event.eventId, first.snapshots[0]!.event.eventId);
  assert.ok(second.eventsReused >= 1);
});

test('slimBonusLive preserves pulledAtMs for reuse', async () => {
  const { slimBonusLive } = await import('./bonusWarm');
  const now = Date.now();
  const live: BonusLiveResult = {
    requests: 2,
    leaguesTried: 1,
    eventsListed: 1,
    eventsSnapshotted: 1,
    eventsReused: 0,
    sports: ['american football'],
    snapshots: [
      {
        event: {
          sport: 'nfl',
          apiSport: 'american football',
          league: 'NFL',
          eventId: 'nfl-keep',
          home: 'A',
          away: 'B',
          startMs: now + 3600_000,
        },
        asOf: { sportsbet: now - 3_600_000 },
        pulledAtMs: now - 10_000,
        items: [{ bookmaker: 'sportsbet', bet_type: 'moneyline', odds: 1.9, side: 'home' }],
      },
    ],
  };
  const slim = slimBonusLive(live);
  assert.equal(slim.snapshots[0]!.pulledAtMs, now - 10_000);
  assert.equal(slim.eventsSnapshotted, 1);
  assert.equal(slim.eventsReused, 0);
});
