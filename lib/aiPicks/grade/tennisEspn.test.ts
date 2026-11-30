import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AiPickLeg } from '@/lib/aiPicks/types';
import { findTennisRow, gradeTennisLeg } from './tennis';
import { tennisEspnMatchRowForLeg } from './tennisEspn';

const leg = {
  id: 'test',
  pickId: 'p',
  legIndex: 0,
  sport: 'tennis',
  eventKey: '12183359',
  eventLabel: 'E. Pridankina vs V. Ryser',
  startsAt: '2026-11-30T09:00:00+00:00',
  market: 'win_a_set',
  marketKind: 'main',
  player: 'V. Ryser',
  playerId: '101',
  team: 'E. Pridankina',
  side: 'no',
  line: null,
  price: 2.15,
  bookmaker: 'dabble',
  modelProb: null,
  status: 'pending',
  resultValue: null,
  resultNote: null,
} as AiPickLeg;

test('ESPN fallback resolves finished Ryser match and grades not-to-win-a-set as a win', async () => {
  const row = await tennisEspnMatchRowForLeg(leg);
  assert.ok(row, 'expected ESPN row');
  assert.match(String(row.score), /2-6/);
  assert.equal(row.isWin, false);
  assert.equal(row.setsWon, 0);
  const logs = new Map([['101', [row]]]);
  assert.equal(findTennisRow(leg, logs.get('101') || [])?.matchId, '12183359-101');
  assert.equal(gradeTennisLeg(leg, logs, Date.now())?.status, 'win');
});
