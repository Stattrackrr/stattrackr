import assert from 'node:assert/strict';
import test from 'node:test';
import { type AiCandidate, type CandidateQuote } from '@/lib/aiPicks/candidates/types';
import { AI_CASH_TRACK } from '@/lib/aiPicks/params';
import type { AiPick } from '@/lib/aiPicks/types';
import {
  cashCandidate,
  cashDayKey,
  cashDayLimit,
  cashDayRoom,
  cashEligible,
  cashMarketEv,
  cashPostedState,
  chooseCash,
  CASH_LIMITS,
} from './decide';

const NOW = Date.parse('2026-11-16T22:00:00Z');
const H = 3_600_000;

function cand(over: Partial<AiCandidate> = {}): AiCandidate {
  const c: AiCandidate = {
    key: '',
    sport: 'nba',
    eventKey: 'g1',
    eventLabel: 'Chicago Bulls @ Cleveland Cavaliers',
    startsAt: new Date(NOW + 2 * H).toISOString(),
    market: 'points',
    marketKind: 'main',
    player: 'Jarrett Allen',
    playerId: '1',
    team: 'Cleveland Cavaliers',
    side: 'over',
    line: 13.5,
    bestPrice: 2.05,
    bestBook: 'Sportsbet',
    quotes: [
      { book: 'Sportsbet', price: 2.05 },
      { book: 'TAB', price: 1.9 },
    ],
    modelProb: 0.61,
    marketProb: 0.52,
    prob: 0.58,
    pushProb: 0,
    ev: 0.0846,
    projection: 16,
    support: [],
    supportScore: null,
    singleEligible: true,
    multiEligible: true,
    flags: [],
    context: { marketSource: 'main' },
    ...over,
  };
  c.key = c.key || `nba|${c.eventKey}|${c.player}|${c.market}|${c.side}|${c.line}`;
  return c;
}

test('cashCandidate strips Bet365 as posted book but keeps quotes', () => {
  const c = cashCandidate(
    cand({
      quotes: [
        { book: 'bet365_au', price: 2.2 },
        { book: 'Sportsbet', price: 2.05 },
        { book: 'TAB', price: 1.95 },
      ],
      marketProb: 0.52,
    })
  )!;
  assert.equal(c.bestBook, 'Sportsbet');
  assert.equal(c.bestPrice, 2.05);
  assert.ok(c.quotes.some((q) => q.book === 'bet365_au'), 'Bet365 stays on the quote list');
  assert.equal(cashCandidate(cand({ quotes: [{ book: 'bet365_au', price: 2.1 }] })), null, 'Bet365-only line is not posted');
});

test('schedule day limit is games × 2 (not a fixed 8)', () => {
  const threeGames = ['g1', 'g2', 'g3'].flatMap((g, i) =>
    [0, 1, 2].map((j) =>
      cashCandidate(
        cand({
          player: `P${i}${j}`,
          eventKey: g,
          quotes: [
            { book: 'Sportsbet', price: 2.1 },
            { book: 'TAB', price: 2.0 },
          ],
          marketProb: 0.55,
          key: `${g}-${j}`,
        })
      )!
    )
  );
  const state = cashPostedState([], NOW);
  assert.equal(cashDayLimit(threeGames, state, NOW), 3 * CASH_LIMITS.perGame);
  assert.equal(cashDayRoom(threeGames, state, NOW), 6);

  const twelve = Array.from({ length: 12 }, (_, i) =>
    cashCandidate(
      cand({
        player: `G${i}`,
        eventKey: `game${i}`,
        quotes: [
          { book: 'Sportsbet', price: 2.1 },
          { book: 'TAB', price: 2.0 },
        ],
        marketProb: 0.55,
        key: `k${i}`,
      })
    )!
  );
  assert.equal(cashDayLimit(twelve, state, NOW), 12 * CASH_LIMITS.perGame);
});

test('chooseCash respects ≤2/game and does not force fills', () => {
  const day = cashDayKey(NOW);
  const state = cashPostedState([], NOW);
  assert.equal(state.dayKey, day);
  assert.equal(state.dayCount, 0);

  const q = (price: number): CandidateQuote[] => [
    { book: 'Sportsbet', price },
    { book: 'TAB', price: price - 0.05 },
    { book: 'bet365_au', price: price + 0.2 },
  ];
  const board = [
    cand({ player: 'A', eventKey: 'g1', quotes: q(2.2), marketProb: 0.5, key: 'a' }),
    cand({ player: 'B', eventKey: 'g1', quotes: q(2.1), marketProb: 0.5, key: 'b' }),
    cand({ player: 'C', eventKey: 'g1', quotes: q(2.05), marketProb: 0.5, key: 'c' }), // 3rd on g1 — blocked
    cand({ player: 'D', eventKey: 'g2', quotes: q(2.15), marketProb: 0.5, key: 'd' }),
  ].map((c) => cashCandidate(c)!);

  const picked = chooseCash(board, state, NOW);
  assert.equal(picked[0]!.player, 'A');
  assert.equal(picked.filter((c) => c.eventKey === 'g1').length, 2, 'absolute max 2 per game');
  assert.ok(!picked.some((c) => c.player === 'C'));
  assert.equal(new Set(picked.map((c) => c.player)).size, picked.length, 'one per player');
  assert.ok(picked.every((c) => !/^bet365/i.test(c.bestBook.replace(/[^a-z0-9]/gi, ''))));
});

test('day room shrinks after posts; slate still can add new games', () => {
  const pick = {
    id: '1',
    kind: 'single' as const,
    sport: 'nba' as const,
    title: 'x',
    writeUp: '',
    units: 1,
    price: 2,
    bookmaker: 'Sportsbet',
    modelProb: 0.5,
    ev: 0.05,
    status: 'pending' as const,
    profitUnits: null,
    firstStartsAt: new Date(NOW + H).toISOString(),
    postedAt: new Date(NOW).toISOString(),
    settledAt: null,
    modelVersion: AI_CASH_TRACK,
    track: AI_CASH_TRACK,
    altBooks: [],
    legs: [
      {
        id: 'l1',
        pickId: '1',
        legIndex: 0,
        sport: 'nba' as const,
        eventKey: 'g1',
        eventLabel: 'a @ b',
        startsAt: new Date(NOW + H).toISOString(),
        market: 'points',
        marketKind: 'main' as const,
        player: 'Jarrett Allen',
        playerId: '1',
        team: 'CLE',
        side: 'over' as const,
        line: 13.5,
        price: 2,
        bookmaker: 'Sportsbet',
        modelProb: 0.5,
        status: 'pending' as const,
        resultValue: null,
        resultNote: null,
        closingLine: null,
        closingPrice: null,
        gradedAt: null,
      },
    ],
  } as AiPick;

  const state = cashPostedState([pick], NOW);
  assert.equal(state.dayCount, 1);
  const board = Array.from({ length: 6 }, (_, i) =>
    cashCandidate(
      cand({
        player: `P${i}`,
        eventKey: `g${i}`,
        quotes: [
          { book: 'Sportsbet', price: 2.1 },
          { book: 'TAB', price: 2.0 },
          { book: 'bet365_au', price: 2.3 },
        ],
        marketProb: 0.5,
        key: `k${i}`,
      })
    )!
  );
  // g0..g5 + already-posted g1 → 6 distinct games × 2 = 12; 1 already posted → room 11
  assert.equal(cashDayLimit(board, state, NOW), 6 * CASH_LIMITS.perGame);
  assert.equal(cashDayRoom(board, state, NOW), 11);
  const chosen = chooseCash(board, state, NOW);
  assert.ok(chosen.length <= 11);
  assert.ok(chosen.filter((c) => c.eventKey === 'g1').length <= 1, 'g1 already has 1 post, room for 1 more');
});

test('under EV floor stays unfilled — 2/game is not forced', () => {
  const state = cashPostedState([], NOW);
  const onlyOne = [
    cashCandidate(
      cand({
        player: 'Alone',
        eventKey: 'g1',
        quotes: [
          { book: 'Sportsbet', price: 2.1 },
          { book: 'TAB', price: 2.0 },
        ],
        marketProb: 0.55,
        key: 'alone',
      })
    )!,
  ];
  const picked = chooseCash(onlyOne, state, NOW);
  assert.equal(picked.length, 1, 'posts 1 when only 1 clears; does not invent a 2nd');
});
