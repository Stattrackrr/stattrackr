import type { ComponentProps } from 'react';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type ChartProps = {
  chartData: Array<{ value: number; isUpcoming?: boolean; stats: Record<string, number> }>;
  yAxisConfig: { domain: [number, number] };
  attemptsOverlay?: { totalKey: string };
};
const captured = vi.hoisted(() => ({ props: null as unknown }));
vi.mock('@/app/nba/research/dashboard/components/charts/SimpleChart', () => ({
  default: (props: unknown) => {
    captured.props = props;
    return null;
  },
}));

import { NbaStatsChart } from '@/app/nba/components/NbaStatsChart';
import { NblStatsChart } from '@/app/nbl/components/NblStatsChart';

type NbaProps = ComponentProps<typeof NbaStatsChart>;
type NblProps = ComponentProps<typeof NblStatsChart>;
type Game = Record<string, unknown>;

// Assists and potential assists from the reported Sabonis chart; one game has 31 rebound chances.
const AST = [2, 6, 4, 1, 1, 2, 3, 4, 2, 2];
const POT_AST = [3, 11, 6, 7, 3, 4, 5, 10, 3, 3];
const POT_REB = [18, 22, 31, 15, 20, 19, 17, 25, 16, 21];
const bigMan: Game[] = AST.map((assists, i) => ({
  matchId: `g${i}`,
  date: `2026-12-${String(i + 1).padStart(2, '0')}`,
  season: 2026,
  round: String(i + 1),
  opponent: 'Miami Heat',
  minutes: 34,
  points: 15 + i,
  rebounds: 9 + (i % 5),
  assists,
  steals: i % 3,
  blocks: i % 2,
  turnovers: 2,
  threeMade: i % 2,
  threeAttempted: 2 + (i % 2),
  fgMade: 7,
  fgAttempted: 13,
  ftMade: 3,
  ftAttempted: 4,
  plusMinus: i - 5,
  potentialAssists: POT_AST[i],
  potentialRebounds: POT_REB[i],
}));
const change = (patch: (g: Game, i: number) => Game) => bigMan.map((g, i) => ({ ...g, ...patch(g, i) }));
const guard = change((_, i) => ({ rebounds: 3, potentialRebounds: 6, assists: 9, potentialAssists: 15 + i, threeMade: 3, threeAttempted: 9 }));
const untracked = change(() => ({ potentialAssists: null, potentialRebounds: null }));

function render(league: 'nba' | 'nbl', games: Game[], stat: string, opts: { upcoming?: boolean; line?: number } = {}): ChartProps {
  const props = {
    stats: {},
    gameLogs: games,
    allGameLogs: games,
    isDark: true,
    logoByTeam: {},
    isLoading: false,
    hasSelectedPlayer: true,
    season: 2026,
    selectedStat: stat,
    selectedTimeframe: 'last10',
    externalLineValue: opts.line ?? null,
    nextOpponent: opts.upcoming === false ? null : 'Utah Jazz',
  };
  captured.props = null;
  renderToString(
    league === 'nba' ? <NbaStatsChart {...(props as unknown as NbaProps)} /> : <NblStatsChart {...(props as unknown as NblProps)} />
  );
  expect(captured.props).not.toBeNull();
  return captured.props as ChartProps;
}
const top = (...args: Parameters<typeof render>) => render(...args).yAxisConfig.domain[1];

beforeEach(() => {
  captured.props = null;
});

describe('main chart y-axis', () => {
  it('scales assists to potential assists, not rebound chances', () => {
    const chart = render('nba', bigMan, 'assists', { line: 1.5 });
    expect(chart.chartData).toHaveLength(11);
    expect(chart.chartData[10].isUpcoming).toBe(true);
    expect(chart.chartData[10].stats.astChancesBar).toBe(11);
    expect(chart.yAxisConfig.domain).toEqual([0, 11]);
  });

  it('scales rebounds and threes to their own totals', () => {
    expect(top('nba', bigMan, 'rebounds')).toBe(31);
    expect(top('nba', bigMan, 'threeMade')).toBe(3);
    expect(top('nba', guard, 'rebounds')).toBe(6);
    expect(top('nba', guard, 'assists')).toBe(24);
    expect(top('nba', guard, 'threeMade')).toBe(9);
  });

  it('uses the plain stat when chances are not tracked', () => {
    expect(top('nba', untracked, 'assists')).toBe(7);
  });

  it('still makes room for a line above every bar', () => {
    expect(top('nba', bigMan, 'assists', { line: 14.5 })).toBe(15);
  });

  const stats = ['minutes', 'points', 'rebounds', 'assists', 'steals', 'blocks', 'turnovers', 'threeMade', 'fgMade', 'fgAttempted', 'ftMade', 'ftAttempted', 'plusMinus'];
  const players = { bigMan, guard, untracked };
  for (const league of ['nba', 'nbl'] as const) {
    for (const [name, games] of Object.entries(players)) {
      it.each(stats)(`${league} ${name}: the upcoming bar does not change the %s axis`, (stat) => {
        const withUpcoming = render(league, games, stat);
        expect(withUpcoming.chartData.some((d) => d.isUpcoming)).toBe(true);
        expect(withUpcoming.yAxisConfig.domain).toEqual(render(league, games, stat, { upcoming: false }).yAxisConfig.domain);
      });
    }

    it.each(['blocks', 'steals', 'threeMade', 'assists'])(`${league}: %s at 0 every game keeps a small axis`, (stat) => {
      const zeros = change(() => ({ [stat]: 0, threeAttempted: 0, potentialAssists: 0 }));
      expect(top(league, zeros, stat, { line: 0.5 })).toBeLessThanOrEqual(2);
    });
  }
});
