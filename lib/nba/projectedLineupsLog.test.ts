import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeProjectedDay, projectedLineupsFetchDue, type ProjectedPage } from '@/lib/nba/projectedLineupsLog';

const five = (names: string[]) =>
  names.map((name, i) => ({
    name,
    pos: ['PG', 'SG', 'SF', 'PF', 'C'][i]!,
    playPct: 100,
    tag: null,
    playerId: String(i + 1),
  }));

const PAGE: ProjectedPage & { date: string } = {
  date: '2026-10-20',
  games: [
    {
      tipEt: '7:00 PM',
      tipAt: '2026-10-20T23:00:00.000Z',
      away: {
        team: 'BOS',
        confirmed: false,
        status: 'Expected Lineup',
        starters: five(['Derrick White', 'Paul George', 'Jayson Tatum', 'Jordan Walsh', 'Mitchell Robinson']),
        mayNotPlay: [{ name: 'Devin Carter', pos: 'G', playPct: 0, tag: 'Out', playerId: '100' }],
      },
      home: {
        team: 'DET',
        confirmed: true,
        status: 'Confirmed Lineup',
        starters: five(['Cade Cunningham', 'Duncan Robinson', 'Ausar Thompson', 'John Collins', 'Jalen Duren']),
        mayNotPlay: [{ name: 'Taurean Prince', pos: 'F', playPct: 50, tag: 'Ques', playerId: '101' }],
      },
    },
    {
      tipEt: '10:30 PM',
      tipAt: '2026-10-21T02:30:00.000Z',
      away: {
        team: 'GSW',
        confirmed: false,
        status: 'Expected Lineup',
        starters: five(['Stephen Curry', 'Brandin Podziemski', 'Jimmy Butler', 'Draymond Green', 'Al Horford']),
        mayNotPlay: [],
      },
      home: {
        team: 'PHX',
        confirmed: false,
        status: 'Expected Lineup',
        starters: five(['Collin Gillespie', 'Devin Booker', 'Dillon Brooks', 'Ryan Dunn', 'Mark Williams']),
        mayNotPlay: [{ name: 'Jalen Green', pos: 'G', playPct: 75, tag: 'Prob', playerId: '102' }],
      },
    },
  ],
};

test('projected lineups: fetch throttle tightens toward tip', () => {
  const now = Date.parse('2026-10-20T12:00:00Z');
  const at = (minAgo: number, tipInMin: number[]) => ({
    fetchedAt: new Date(now - minAgo * 60_000).toISOString(),
    tips: tipInMin.map((m) => new Date(now + m * 60_000).toISOString()),
  });
  assert.equal(projectedLineupsFetchDue(null, now).due, true);
  assert.equal(projectedLineupsFetchDue(at(10, [60]), now).due, true, 'inside 90 min: every run');
  assert.equal(projectedLineupsFetchDue(at(10, [300]), now).due, false, 'within 12h: every 30 min');
  assert.equal(projectedLineupsFetchDue(at(30, [300]), now).due, true);
  assert.equal(projectedLineupsFetchDue(at(60, [-30, 20 * 60]), now).due, false, 'next tip far off: every 3h');
  assert.equal(projectedLineupsFetchDue(at(180, []), now).due, true);
});

test('projected lineups: log keeps a snapshot per change and nothing after tip', () => {
  const t0 = Date.parse('2026-10-20T20:00:00Z');
  const first = mergeProjectedDay(null, PAGE, t0);
  assert.equal(first.changed, 4);
  const again = mergeProjectedDay(first.log, PAGE, t0 + 30 * 60_000);
  assert.equal(again.changed, 0);
  assert.equal(again.log.games['BOS@DET']!.teams.BOS!.length, 1);
  assert.equal(again.log.games['BOS@DET']!.teams.BOS![0]!.seenAt, new Date(t0 + 30 * 60_000).toISOString());

  const swapped = structuredClone(PAGE);
  swapped.games[0]!.away.starters[3] = { name: 'Sam Hauser', pos: 'PF', playPct: 100, tag: null, playerId: '4' };
  const later = mergeProjectedDay(again.log, swapped, t0 + 60 * 60_000);
  assert.equal(later.changed, 1);
  assert.equal(later.log.games['BOS@DET']!.teams.BOS!.length, 2);

  const afterTip = mergeProjectedDay(later.log, PAGE, Date.parse('2026-10-20T23:05:00Z'));
  assert.equal(afterTip.log.games['BOS@DET']!.teams.BOS!.length, 2, 'BOS@DET tipped: not recorded');
  assert.equal(afterTip.changed, 0, 'late game unchanged');
});
