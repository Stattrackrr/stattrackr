import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMarketMap, isMilestonePropSelection, type OddsNetItem } from './markets';

test('isMilestonePropSelection catches N+ and Yes ladders, keeps Over/Under', () => {
  assert.equal(isMilestonePropSelection({ selection_name: 'Jerry Jeudy 3+' }), true);
  assert.equal(isMilestonePropSelection({ selection_name: 'KC Concepcion 5+ Receptions' }), true);
  assert.equal(isMilestonePropSelection({ selection_name: 'Yes' }), true);
  assert.equal(isMilestonePropSelection({ selection_name: 'No' }), true);
  assert.equal(isMilestonePropSelection({ selection_name: 'Jerry Jeudy Over 2.5' }), false);
  assert.equal(isMilestonePropSelection({ selection_name: 'Jerry Jeudy Under 2.5' }), false);
  assert.equal(isMilestonePropSelection({ selection_name: 'Under' }), false);
  assert.equal(isMilestonePropSelection({ selection_name: 'Over' }), false);
  assert.equal(isMilestonePropSelection({ selection_name: '' }), false);
});

test('milestone overs are dropped but PointsBet unders stay for cross-book arbs', () => {
  const items: OddsNetItem[] = [
    {
      bookmaker: 'sportsbet',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'over 4.5',
      odds: 2.24,
      player_name: 'Kc Concepcion',
      selection_name: 'KC Concepcion Over',
    },
    {
      bookmaker: 'unibet',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'under 4.5',
      odds: 1.7,
      player_name: 'Kc Concepcion',
      selection_name: 'Under',
    },
    {
      bookmaker: 'pointsbet',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'over 4.5',
      odds: 1.74,
      player_name: 'Kc Concepcion',
      selection_name: 'Kc Concepcion 5+',
    },
    {
      bookmaker: 'pointsbet',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'under 4.5',
      odds: 2.0,
      player_name: 'Kc Concepcion',
      selection_name: 'Kc Concepcion Under 4.5',
    },
  ];
  const { markets } = buildMarketMap(items, {
    sportApi: 'american football',
    includePlayerProps: true,
  });
  assert.equal(markets.size, 1);
  const m = [...markets.values()][0]!;
  // 5+ ladder must not count as the Over — but the real Under stays.
  assert.equal(m.get('over')?.has('pointsbet'), false);
  assert.equal(m.get('under')?.get('pointsbet'), 2.0);
  assert.equal(m.get('over')?.get('sportsbet'), 2.24);
  assert.equal(m.get('under')?.get('unibet'), 1.7);
});

test('true PointsBet Over/Under two-ways are kept (not removed)', () => {
  const items: OddsNetItem[] = [
    {
      bookmaker: 'pinnacle',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'over 2.5',
      odds: 1.94,
      player_name: 'Jerry Jeudy',
      selection_name: 'Over',
    },
    {
      bookmaker: 'pinnacle',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'under 2.5',
      odds: 1.88,
      player_name: 'Jerry Jeudy',
      selection_name: 'Under',
    },
    {
      bookmaker: 'pointsbet',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'over 2.5',
      odds: 1.59,
      player_name: 'Jerry Jeudy',
      selection_name: 'Jerry Jeudy Over 2.5',
    },
    {
      bookmaker: 'pointsbet',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'under 2.5',
      odds: 2.25,
      player_name: 'Jerry Jeudy',
      selection_name: 'Jerry Jeudy Under 2.5',
    },
    {
      bookmaker: 'unibet',
      bet_type: 'player prop',
      metric: 'player receptions',
      period: 'full time',
      line: 'under 2.5',
      odds: 1.9,
      player_name: 'Jerry Jeudy',
      selection_name: 'Under',
    },
  ];
  const { markets } = buildMarketMap(items, {
    sportApi: 'american football',
    includePlayerProps: true,
  });
  const m = [...markets.values()][0]!;
  assert.equal(m.get('over')?.get('pointsbet'), 1.59);
  assert.equal(m.get('under')?.get('pointsbet'), 2.25);
  assert.equal(m.get('under')?.get('unibet'), 1.9);
});
