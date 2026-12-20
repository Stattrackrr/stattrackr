import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateTennisPropsForPaint,
  tennisPlayerIdentityKey,
  tennisPropsNeedPaintAggregation,
} from './aggregatePropsForPaint';
import { finalizeTennisPropsForPaint } from './finalizePropsForPaint';
import { collapseTennisRowsToPrimaryMarketLine } from './propsMarketCollapse';
import { secondaryPropMergeKey } from '@/lib/props/secondaryPropMergeKey';

test('API-Tennis, Odds API and accented/hyphenated names share one identity key', () => {
  const key = tennisPlayerIdentityKey('A. Davidovich Fokina');
  assert.equal(tennisPlayerIdentityKey('Alejandro Davidovich Fokina'), key);
  assert.equal(tennisPlayerIdentityKey('Alejandro Davidovich-Fokina'), key);
  assert.equal(tennisPlayerIdentityKey('P. Carreno-Busta'), tennisPlayerIdentityKey('Pablo Carreño Busta'));
  assert.equal(tennisPlayerIdentityKey('J. M. Cerundolo'), tennisPlayerIdentityKey('Juan Manuel Cerundolo'));
  assert.notEqual(tennisPlayerIdentityKey('F. Cerundolo'), tennisPlayerIdentityKey('J. M. Cerundolo'));
});

const row = (playerName: string, overrides: Record<string, unknown> = {}) => ({
  playerName,
  gameId: '12169719',
  opponent: 'F. Tiafoe',
  statType: 'spread',
  line: 0.5,
  bookmaker: '1xBet',
  overOdds: '1.81',
  underOdds: '1.93',
  gameDate: '2026-12-14T12:00:00.000Z',
  ...overrides,
});

test('the same player under two name formats shows as one row per market (the Davidovich Fokina duplicate)', () => {
  const rows = [
    row('Alejandro Davidovich Fokina'),
    row('A. Davidovich Fokina', { bookmaker: 'Bet365' }),
    row('Alejandro Davidovich Fokina', { statType: 'moneyline' }),
    row('A. Davidovich Fokina', { statType: 'moneyline', bookmaker: 'Bet365' }),
  ];
  const painted = aggregateTennisPropsForPaint(rows);
  assert.equal(painted.length, 2);
  const shown = collapseTennisRowsToPrimaryMarketLine(painted);
  assert.deepEqual(shown.map((r) => r.statType).sort(), ['moneyline', 'spread']);
  const finalized = finalizeTennisPropsForPaint(rows);
  assert.equal(finalized.length, 2);
});

test('per-book rows with bookmakerLines still finalize to one market (skip-path regression)', () => {
  const rows = [
    row('A. Davidovich Fokina', {
      bookmakerLines: [{ bookmaker: '1xBet', line: 0.5, overOdds: '1.81', underOdds: '1.93' }],
    }),
    row('Alejandro Davidovich Fokina', {
      bookmaker: 'Bet365',
      bookmakerLines: [{ bookmaker: 'Bet365', line: 0.5, overOdds: '1.85', underOdds: '1.90' }],
    }),
  ];
  assert.equal(tennisPropsNeedPaintAggregation(rows), true);
  const shown = finalizeTennisPropsForPaint(rows);
  assert.equal(shown.length, 1);
  assert.equal(((shown[0] as { bookmakerLines?: unknown[] }).bookmakerLines || []).length, 2);
});

test('both players in a match keep their own rows', () => {
  const shown = collapseTennisRowsToPrimaryMarketLine([
    row('A. Davidovich Fokina'),
    row('F. Tiafoe', { opponent: 'A. Davidovich Fokina' }),
  ]);
  assert.equal(shown.length, 2);
});

test('empty gameId and filled gameId for the same match collapse to one market', () => {
  const rows = [
    row('A. Davidovich Fokina', { gameId: '12169719' }),
    row('Alejandro Davidovich Fokina', { gameId: '', bookmaker: 'Bet365' }),
  ];
  const shown = finalizeTennisPropsForPaint(rows);
  assert.equal(shown.length, 1);
});

test('API-Tennis + oddsnet gameIds for the same pairing collapse (production duplicate)', () => {
  const rows = [
    row('Greet Minnen', {
      gameId: '12186849',
      opponent: 'Maria Timofeeva',
      statType: 'setsWon',
      line: 0.5,
      bookmaker: 'Ladbrokes',
      overOdds: '1.30',
      underOdds: '3.30',
      bookmakerLines: [
        { bookmaker: 'Ladbrokes', line: 0.5, overOdds: '1.30', underOdds: '3.30' },
        { bookmaker: 'Sportsbet', line: 0.5, overOdds: '1.30', underOdds: '3.30' },
      ],
    }),
    row('Greet Minnen', {
      gameId: 'oddsnet:56206739',
      opponent: 'Maria Timofeeva',
      statType: 'setsWon',
      line: 0.5,
      bookmaker: 'Bet365',
      overOdds: '1.30',
      underOdds: '3.30',
      bookmakerLines: [{ bookmaker: 'Bet365', line: 0.5, overOdds: '1.30', underOdds: '3.30' }],
    }),
    row('Maria Timofeeva', {
      gameId: '12186849',
      opponent: 'Greet Minnen',
      statType: 'setsWon',
      line: 0.5,
      bookmaker: 'Ladbrokes',
      overOdds: '1.48',
      underOdds: '2.50',
    }),
    row('Maria Timofeeva', {
      gameId: 'oddsnet:56206739',
      opponent: 'Greet Minnen',
      statType: 'setsWon',
      line: 0.5,
      bookmaker: 'Bet365',
      overOdds: '1.45',
      underOdds: '2.60',
    }),
  ];
  const shown = finalizeTennisPropsForPaint(rows);
  assert.equal(shown.length, 2);
  assert.deepEqual(
    shown.map((r) => r.playerName).sort(),
    ['Greet Minnen', 'Maria Timofeeva']
  );
  const minnen = shown.find((r) => r.playerName === 'Greet Minnen')!;
  assert.equal(String(minnen.gameId), '12186849');
  assert.ok(((minnen as { bookmakerLines?: unknown[] }).bookmakerLines || []).length >= 2);
});

test('secondary merge keys collapse tennis name variants and prefer playerId elsewhere', () => {
  assert.equal(
    secondaryPropMergeKey(
      { playerName: 'A. Davidovich Fokina', gameId: '1', opponent: 'F. Tiafoe', statType: 'spread', line: 0.5 },
      'tennis'
    ),
    secondaryPropMergeKey(
      { playerName: 'Alejandro Davidovich Fokina', gameId: '1', opponent: 'F. Tiafoe', statType: 'spread', line: 0.5 },
      'atp'
    )
  );
  assert.equal(
    secondaryPropMergeKey({ playerId: '42', playerName: 'A', gameId: 'g', statType: 'goals', line: 0.5 }, 'soccer'),
    secondaryPropMergeKey({ playerId: '42', playerName: 'B', gameId: 'g', statType: 'goals', line: 0.5 }, 'soccer')
  );
  assert.notEqual(
    secondaryPropMergeKey({ playerName: 'A', gameId: 'g', statType: 'goals', line: 0.5 }, 'soccer'),
    secondaryPropMergeKey({ playerName: 'B', gameId: 'g', statType: 'goals', line: 0.5 }, 'soccer')
  );
});
