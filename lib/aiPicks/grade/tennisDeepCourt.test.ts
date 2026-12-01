import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AiPickLeg } from '@/lib/aiPicks/types';
import { findTennisRow, gradeTennisLeg } from './tennis';
import { tennisDeepCourtMatchRowForLeg } from './tennisDeepCourt';

const leg = {
  id: 'test',
  pickId: 'p',
  legIndex: 0,
  sport: 'tennis',
  eventKey: '12183550',
  eventLabel: 'J. Sperle vs G. Young',
  startsAt: '2026-12-01T11:10:00+00:00',
  market: 'match_winner',
  marketKind: 'main',
  player: 'G. Young',
  playerId: '202',
  team: 'J. Sperle',
  side: 'yes',
  line: null,
  price: 1.9,
  bookmaker: 'dabble',
  modelProb: null,
  status: 'pending',
  resultValue: null,
  resultNote: null,
} as AiPickLeg;

test('DeepCourt fallback resolves finished Challenger Young/Sperle and grades match winner', async () => {
  const row = await tennisDeepCourtMatchRowForLeg(leg);
  assert.ok(row, 'expected DeepCourt row');
  assert.match(String(row.score), /6-3/);
  assert.equal(row.isWin, true);
  assert.equal(row.setsWon, 2);
  assert.equal(row.setsLost, 0);
  const logs = new Map([['202', [row]]]);
  assert.equal(findTennisRow(leg, logs.get('202') || [])?.matchId, '12183550-202');
  assert.equal(gradeTennisLeg(leg, logs, Date.now())?.status, 'win');
});
