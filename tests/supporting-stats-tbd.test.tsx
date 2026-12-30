// @vitest-environment jsdom
import { act, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Bar = { value: number; isUpcoming?: boolean };
const captured = vi.hoisted(() => ({ bars: null as unknown }));
vi.mock('recharts', async (original) => ({
  ...(await original<typeof import('recharts')>()),
  ResponsiveContainer: ({ children }: { children: ReactNode }) => children,
  BarChart: ({ data }: { data: unknown }) => {
    captured.bars = data;
    return null;
  },
}));
vi.mock('@/app/nba/research/dashboard/components/charts/SimpleChart', () => ({ default: () => null }));

import { NbaSupportingStats } from '@/app/nba/components/NbaSupportingStats';
import { NblSupportingStats } from '@/app/nbl/components/NblSupportingStats';
import { NblStatsChart } from '@/app/nbl/components/NblStatsChart';

let root: Root | null = null;
function render(ui: ReactElement) {
  root = createRoot(document.createElement('div'));
  act(() => root!.render(ui));
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const games = Array.from({ length: 12 }, (_, i) => ({
  matchId: `g${i}`,
  date: `2026-11-${String(i + 1).padStart(2, '0')}`,
  season: 2026,
  round: String(i + 1),
  opponent: i % 2 ? 'Sydney Kings' : 'Perth Wildcats',
  minutes: 20 + i,
  points: 10,
}));

function bars(league: 'nba' | 'nbl', extra: Record<string, unknown> = {}): Bar[] {
  const props = {
    gameLogs: games,
    timeframe: 'last10' as const,
    season: 2026,
    nextOpponent: 'Sydney Kings',
    mainChartStat: 'points',
    supportingStatKind: 'minutes' as const,
    onSupportingStatKindChange: () => {},
    isDark: true,
    ...extra,
  };
  render(league === 'nba' ? <NbaSupportingStats {...props} /> : <NblSupportingStats {...props} />);
  return captured.bars as Bar[];
}

beforeEach(() => {
  captured.bars = null;
});

describe.each(['nba', 'nbl'] as const)('%s supporting stats', (league) => {
  it('ends with a TBD bar as tall as the tallest game', () => {
    const result = bars(league);
    expect(result).toHaveLength(11);
    expect(result[10]).toMatchObject({ isUpcoming: true, value: 31 });
  });

  it('has no TBD bar when there is no next game', () => {
    const result = bars(league, { nextOpponent: null });
    expect(result).toHaveLength(10);
    expect(result.some((b) => b.isUpcoming)).toBe(false);
  });

  it('plots exactly the games the main chart shows', () => {
    const result = bars(league, { alignedGameLogs: [games[2], games[5]] });
    expect(result.map((b) => b.value)).toEqual([22, 25, 25]);
  });
});

const ROSTER: never[] = [];

it('NBL main chart reports its plotted games, without the TBD bar', () => {
  const onVisible = vi.fn();
  render(
    <NblStatsChart
      stats={{}}
      gameLogs={games}
      allGameLogs={games}
      isDark
      logoByTeam={{}}
      isLoading={false}
      hasSelectedPlayer
      season={2026}
      selectedStat="points"
      selectedTimeframe="last5"
      nextOpponent="Sydney Kings"
      rosterPlayers={ROSTER}
      onVisibleGameLogsChange={onVisible}
    />
  );
  expect(onVisible.mock.lastCall?.[0].map((g: { matchId: string }) => g.matchId)).toEqual(['g7', 'g8', 'g9', 'g10', 'g11']);
});
