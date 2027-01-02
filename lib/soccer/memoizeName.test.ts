import assert from 'node:assert/strict';
import test from 'node:test';
import { memoizeName } from './memoizeName';
import { normalizeSoccerOpponentKey, soccerTeamsMatch } from './teamNameMatch';

test('memoizeName computes each name once and treats missing names as empty', () => {
  const calls: string[] = [];
  const upper = memoizeName((name) => {
    calls.push(name);
    return name.toUpperCase();
  });
  assert.equal(upper('leeds'), 'LEEDS');
  assert.equal(upper('leeds'), 'LEEDS');
  assert.equal(upper(null), '');
  assert.equal(upper(undefined), '');
  assert.equal(upper(''), '');
  assert.deepEqual(calls, ['leeds', '']);
});

test('memoizeName stays correct after the size limit clears it', () => {
  const upper = memoizeName((name) => name.toUpperCase(), 2);
  for (const name of ['a', 'b', 'c', 'a', 'b']) assert.equal(upper(name), name.toUpperCase());
});

test('club keys are the same on repeat calls', () => {
  for (let i = 0; i < 2; i += 1) {
    assert.equal(normalizeSoccerOpponentKey('Athletic Bilbao'), 'athletic club');
    assert.equal(normalizeSoccerOpponentKey(null), '');
    assert.equal(soccerTeamsMatch('Man Utd', 'Manchester United'), true);
    assert.equal(soccerTeamsMatch('Manchester City', 'Manchester United'), false);
  }
});
