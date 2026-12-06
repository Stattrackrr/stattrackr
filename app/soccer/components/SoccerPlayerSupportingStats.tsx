'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, Cell, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { supportingYDomain } from '@/lib/charts/supportingYDomain';
import { CHART_CONFIG } from '@/app/nba/research/dashboard/constants';
import type { PlayerMatchStats } from '@/lib/soccerPlayerStatsScrape';
import { readPlayerMatchStatNumber } from '@/lib/soccerStatKeyAliases';
import type { SoccerPlayerChartTimeframe } from '@/app/soccer/components/soccerPlayerPropsTypes';
import {
  filterPlayerMatchesByCompetition,
  getPlayerChartMatches,
  getSoccerSeasonYear,
} from '@/app/soccer/components/soccerPlayerChartMatches';
import {
  buildSupportingStatKeys,
  getSoccerPlayerStatLabel,
} from '@/app/soccer/components/soccerPlayerStatCatalog';

type SoccerPlayerSupportingStatsProps = {
  matches: PlayerMatchStats[];
  mainStatKey: string;
  timeframe: SoccerPlayerChartTimeframe;
  competitionFilter?: string;
  nextOpponentName?: string | null;
  isDark: boolean;
  alignRightTight?: boolean;
};

type SupportingRow = {
  key: string;
  xKey: string;
  opponent: string;
  value: number;
  usesDecimal: boolean;
};

function formatSupportingValue(value: number, usesDecimal: boolean): string {
  if (usesDecimal || Math.abs(value - Math.round(value)) > 0.001) return value.toFixed(1);
  return String(Math.round(value));
}

/** NBA NbaSupportingStats parity for soccer player supporting bars. */
export const SoccerPlayerSupportingStats = memo(function SoccerPlayerSupportingStats({
  matches,
  mainStatKey,
  timeframe,
  competitionFilter = 'all',
  nextOpponentName = null,
  isDark,
  alignRightTight = false,
}: SoccerPlayerSupportingStatsProps) {
  const currentSeasonYear = useMemo(() => getSoccerSeasonYear(new Date()), []);

  const competitionFilteredMatches = useMemo(
    () => filterPlayerMatchesByCompetition(matches, competitionFilter),
    [competitionFilter, matches]
  );

  const chartMatches = useMemo(
    () =>
      getPlayerChartMatches(matches, timeframe, {
        competitionFilter,
        nextOpponentName,
        currentSeasonYear,
      }),
    [competitionFilter, currentSeasonYear, matches, nextOpponentName, timeframe]
  );

  const supportingOptions = useMemo(
    () => buildSupportingStatKeys(competitionFilteredMatches, mainStatKey),
    [competitionFilteredMatches, mainStatKey]
  );

  const [selectedSupportingStat, setSelectedSupportingStat] = useState('');

  useEffect(() => {
    if (!supportingOptions.length) {
      setSelectedSupportingStat('');
      return;
    }
    if (selectedSupportingStat && supportingOptions.includes(selectedSupportingStat)) return;
    setSelectedSupportingStat(supportingOptions[0]);
  }, [selectedSupportingStat, supportingOptions]);

  const chartData = useMemo(() => {
    if (!selectedSupportingStat) return [] as SupportingRow[];
    return chartMatches.map((match, idx) => {
      const numeric = readPlayerMatchStatNumber(match.categories, selectedSupportingStat) ?? 0;
      return {
        key: `${match.matchId}-${idx}`,
        xKey: `${match.matchId}-${idx}`,
        opponent: match.opponent,
        value: numeric,
        usesDecimal: Math.abs(numeric - Math.round(numeric)) > 0.001,
      } satisfies SupportingRow;
    });
  }, [chartMatches, selectedSupportingStat]);

  const averagesByStat = useMemo(() => {
    const averages = new Map<string, number | null>();
    if (!chartMatches.length) return averages;
    for (const stat of supportingOptions) {
      const values = chartMatches.map((match) => readPlayerMatchStatNumber(match.categories, stat) ?? 0);
      averages.set(stat, values.reduce((sum, value) => sum + value, 0) / values.length);
    }
    return averages;
  }, [chartMatches, supportingOptions]);

  const barFill = isDark ? '#6b7280' : '#9ca3af';
  const labelFill = isDark ? '#e5e7eb' : '#374151';
  const margin = { top: 24, right: 0, left: 0, bottom: 4 };
  const xAxisHeight = 8;
  const emptyTick = useMemo(
    () =>
      ({ x, y }: { x: number; y: number }) => <g transform={`translate(${x},${y})`} />,
    []
  );
  const yDomain = supportingYDomain(
    chartData.map((row) => row.value),
    false
  );

  const emptyMessage = selectedSupportingStat
    ? !chartMatches.length && timeframe === 'h2h'
      ? nextOpponentName?.trim()
        ? 'No H2H matches for the upcoming opponent'
        : 'No upcoming opponent found for H2H timeframe'
      : !chartMatches.length
        ? 'No matches in this timeframe'
        : `No ${getSoccerPlayerStatLabel(selectedSupportingStat).toLowerCase()} data`
    : 'No supporting stats available';

  const toggleRail = (
    <div className={`sticky top-0 z-10 flex flex-col -mt-1 pt-1 pb-2 min-w-0 ${isDark ? 'bg-[#0a1929]' : 'bg-white'}`}>
      <div
        className="w-full min-w-0 overflow-x-auto overflow-y-hidden overscroll-x-contain touch-pan-x custom-scrollbar stats-slider-scrollbar px-3 sm:px-4"
        style={{ scrollbarWidth: 'thin' }}
      >
        <div className="flex flex-nowrap gap-2 justify-start min-w-min pb-1">
          {supportingOptions.map((option, index) => {
            const avg = averagesByStat.get(option);
            const avgLabel =
              avg == null ? '—' : formatSupportingValue(avg, Math.abs(avg - Math.round(avg)) > 0.001);
            return (
              <button
                key={`${option}-${index}`}
                type="button"
                onClick={() => setSelectedSupportingStat(option)}
                className={`flex-shrink-0 min-w-[80px] sm:min-w-[100px] px-3 sm:px-5 py-2.5 sm:py-3 rounded-lg text-sm sm:text-base font-semibold transition-colors flex flex-col items-center justify-center gap-0.5 ${
                  selectedSupportingStat === option
                    ? isDark
                      ? 'bg-gray-600 text-gray-100'
                      : 'bg-gray-500 text-white'
                    : isDark
                      ? 'bg-gray-800 text-gray-400 hover:bg-gray-700'
                      : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                }`}
              >
                <span>{getSoccerPlayerStatLabel(option)}</span>
                <span className="text-xs font-normal opacity-90">{avgLabel}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className={`h-px w-full shrink-0 ${isDark ? 'bg-gray-600' : 'bg-gray-300'}`} aria-hidden />
    </div>
  );

  if (chartData.length === 0) {
    return (
      <div className="flex flex-col gap-3 min-w-0">
        {supportingOptions.length > 0 ? toggleRail : null}
        <div
          className={`min-h-[120px] flex items-center justify-center text-sm ${
            isDark ? 'text-gray-500' : 'text-gray-400'
          }`}
        >
          {emptyMessage}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 min-w-0">
      {toggleRail}
      <div
        className={`w-full h-[380px] min-h-[340px] flex-shrink-0 min-w-0 pointer-events-none select-none ${
          alignRightTight ? 'lg:pr-6 xl:pr-7' : ''
        }`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart key={timeframe} data={chartData} margin={margin} barCategoryGap="5%">
            <YAxis type="number" domain={yDomain} hide allowDataOverflow />
            <XAxis
              dataKey="xKey"
              axisLine={{ stroke: isDark ? '#6b7280' : '#9ca3af', strokeWidth: 2 }}
              tickLine={false}
              tick={emptyTick}
              tickFormatter={() => ''}
              height={xAxisHeight}
              interval={0}
            />
            <Bar
              dataKey="value"
              radius={CHART_CONFIG.bar.radius}
              isAnimationActive={false}
              label={(props) => {
                const { x, y, width, value } = props;
                const payload = (props as { payload?: { usesDecimal?: boolean } }).payload;
                const numericValue = Number(value);
                if (!Number.isFinite(numericValue)) return null;
                return (
                  <text
                    x={Number(x ?? 0) + Number(width ?? 0) / 2}
                    y={Number(y ?? 0) - 6}
                    textAnchor="middle"
                    fill={labelFill}
                    fontSize={12}
                    fontWeight={500}
                  >
                    {formatSupportingValue(numericValue, Boolean(payload?.usesDecimal))}
                  </text>
                );
              }}
            >
              {chartData.map((row) => (
                <Cell key={row.key} fill={barFill} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});
