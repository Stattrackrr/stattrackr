import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AiCandidate } from '@/lib/aiPicks/candidates/types';
import { chooseSoccerShadow, soccerShadowEligible } from './decide';

function c(over: Partial<AiCandidate> & { key: string; eventKey: string; player: string; ev: number }): AiCandidate {
  return {
    key: over.key,
    sport: 'soccer',
    eventKey: over.eventKey,
    eventLabel: 'A @ B',
    startsAt: new Date().toISOString(),
    market: 'total_shots',
    marketKind: 'main',
    player: over.player,
    playerId: '1',
    team: 'A',
    side: 'over',
    line: 2.5,
    bestPrice: 1.9,
    bestBook: 'bet365_au',
    quotes: [{ book: 'bet365_au', price: 1.9 }],
    modelProb: 0.55,
    marketProb: 0.5,
    prob: 0.53,
    pushProb: 0,
    ev: over.ev,
    projection: 3,
    support: [],
    supportScore: null,
    singleEligible: true,
    multiEligible: false,
    flags: [],
    context: { confirmedStarter: true },
    ...over,
  };
}

test('caps two per match and one per player', () => {
  const chosen = chooseSoccerShadow(
    [
      c({ key: 'a', eventKey: 'e1', player: 'P1', ev: 0.1 }),
      c({ key: 'b', eventKey: 'e1', player: 'P2', ev: 0.09 }),
      c({ key: 'c', eventKey: 'e1', player: 'P3', ev: 0.08 }),
      c({ key: 'd', eventKey: 'e1', player: 'P1', ev: 0.2, market: 'shots_on_target' } as Partial<AiCandidate> & {
        key: string;
        eventKey: string;
        player: string;
        ev: number;
      }),
    ],
    { byEvent: new Map(), byPlayer: new Map(), closedKeys: new Set() }
  );
  assert.equal(chosen.length, 2);
  assert.ok(chosen.every((x) => x.eventKey === 'e1'));
  assert.equal(new Set(chosen.map((x) => x.player)).size, 2);
});

test('rejects pre-lineup', () => {
  const row = c({
    key: 'x',
    eventKey: 'e',
    player: 'P',
    ev: 0.1,
    context: { confirmedStarter: false },
    flags: ['pre-lineup'],
    singleEligible: false,
  });
  assert.equal(soccerShadowEligible(row), false);
});
