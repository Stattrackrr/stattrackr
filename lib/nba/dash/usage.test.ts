import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nbaUsageFromBox, nbaUsagePct } from './usage';

test('usage matches the box-score formula', () => {
  // 240 team minutes, player 36 minutes, 20 FGA, 8 FTA, 4 TOV; team 90 FGA, 20 FTA, 14 TOV.
  const usage = nbaUsagePct({
    mp: 36,
    fga: 20,
    fta: 8,
    tov: 4,
    teamMp: 240,
    teamFga: 90,
    teamFta: 20,
    teamTov: 14,
  });
  const playerPlays = 20 + 0.44 * 8 + 4;
  const teamPlays = 90 + 0.44 * 20 + 14;
  assert.equal(usage, (100 * playerPlays * (240 / 5)) / (36 * teamPlays));
});

test('usage can be filled from the team box score', () => {
  const team = { minutes: 240, fga: 88, fta: 22, tov: 13 };
  const filled = nbaUsageFromBox({ minutes: 37.43, fgAttempted: 22, ftAttempted: 6, turnovers: 3 }, team);
  assert.equal(filled, 32);
  assert.equal(nbaUsageFromBox({ minutes: 0, fgAttempted: 1, ftAttempted: 0, turnovers: 0 }, team), null);
});
