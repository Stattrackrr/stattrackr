'use client';

import {
  deleteOfficialPickBet,
  fetchOfficialPicksBets,
  insertOfficialPickBet,
  OfficialPickBet,
  OfficialPickResult,
  updateOfficialPickBet,
} from '@/lib/officialPicksRecord';
import {
  computePickCalendarData,
  computePickChartData,
  computePickRecordStats,
  computePickXAxisConfig,
  formatUnits,
  type PickChartPoint,
  type PickRecordStats,
} from '@/lib/officialPicksRecordStats';
import { Loader2, Plus, Trash2, X } from 'lucide-react';
import { FormEvent, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bar,
  BarChart,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

type OfficialPicksRecordModalProps = {
  isOpen: boolean;
  onClose: () => void;
  isAdmin: boolean;
  isDark: boolean;
  /** Read-only record from another source (e.g. AI picks); hides the manual editor. */
  loadBets?: () => Promise<OfficialPickBet[]>;
  subtitle?: string;
};

const RESULT_OPTIONS: OfficialPickResult[] = ['pending', 'win', 'loss', 'void'];

const DOLLARS_PER_UNIT = 50;

function formatUnitDollars(units: number, dollarsPerUnit = DOLLARS_PER_UNIT): string {
  const amount = units * dollarsPerUnit;
  const sign = amount > 0 ? '+' : amount < 0 ? '-' : '';
  return `${sign}$${Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type NewBetForm = {
  date: string;
  selection: string;
  odds: string;
  stake_units: string;
  result: OfficialPickResult;
  sport: string;
  market: string;
};

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}

function plClass(value: number): string {
  if (value > 0) return 'text-green-600 dark:text-green-400';
  if (value < 0) return 'text-red-600 dark:text-red-400';
  return 'text-gray-900 dark:text-white';
}

export function OfficialPicksRecordModal({
  isOpen,
  onClose,
  isAdmin: viewerIsAdmin,
  isDark,
  loadBets: loadBetsFrom,
  subtitle,
}: OfficialPicksRecordModalProps) {
  const isAdmin = viewerIsAdmin && !loadBetsFrom;
  const [mounted, setMounted] = useState(false);
  const [bets, setBets] = useState<OfficialPickBet[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savingBetId, setSavingBetId] = useState<string | null>(null);
  const [calendarView, setCalendarView] = useState<'day' | 'week' | 'month' | 'year'>('day');
  const [showAdminPanel, setShowAdminPanel] = useState(false);

  const [newBet, setNewBet] = useState<NewBetForm>({
    date: new Date().toISOString().slice(0, 10),
    selection: '',
    odds: '1.91',
    stake_units: '1',
    result: 'pending',
    sport: 'NBA',
    market: '',
  });

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadBets = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const rows = await (loadBetsFrom ?? fetchOfficialPicksBets)();
      setBets(rows);
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [loadBetsFrom]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    void loadBets();
  }, [isOpen, loadBets]);

  const stats = useMemo(() => computePickRecordStats(bets), [bets]);
  const chartData = useMemo(() => computePickChartData(bets), [bets]);
  const calendarData = useMemo(() => computePickCalendarData({ bets, calendarView }), [bets, calendarView]);

  const handleResultChange = async (betId: string, result: OfficialPickResult) => {
    setSavingBetId(betId);
    setActionError(null);
    try {
      const updated = await updateOfficialPickBet(betId, { result });
      setBets((current) => current.map((bet) => (bet.id === betId ? updated : bet)));
    } catch (error) {
      setActionError(getErrorMessage(error));
    } finally {
      setSavingBetId(null);
    }
  };

  const handleDeleteBet = async (betId: string) => {
    setSavingBetId(betId);
    setActionError(null);
    try {
      await deleteOfficialPickBet(betId);
      setBets((current) => current.filter((bet) => bet.id !== betId));
    } catch (error) {
      setActionError(getErrorMessage(error));
    } finally {
      setSavingBetId(null);
    }
  };

  const handleAddBet = async (event: FormEvent) => {
    event.preventDefault();
    if (!newBet.selection.trim()) {
      setActionError('Selection is required.');
      return;
    }

    const odds = Number(newBet.odds);
    const stakeUnits = Number(newBet.stake_units);
    if (!Number.isFinite(odds) || odds <= 1) {
      setActionError('Odds must be greater than 1.');
      return;
    }
    if (!Number.isFinite(stakeUnits) || stakeUnits <= 0) {
      setActionError('Units must be greater than 0.');
      return;
    }

    setActionError(null);
    setSavingBetId('new');
    try {
      const created = await insertOfficialPickBet({
        date: newBet.date,
        selection: newBet.selection.trim(),
        odds,
        stake_units: stakeUnits,
        result: newBet.result,
        sport: newBet.sport.trim() || 'NBA',
        market: newBet.market.trim() || null,
      });
      setBets((current) => [created, ...current]);
      setNewBet((prev) => ({
        ...prev,
        selection: '',
        market: '',
        result: 'pending',
      }));
    } catch (error) {
      setActionError(getErrorMessage(error));
    } finally {
      setSavingBetId(null);
    }
  };

  if (!isOpen || !mounted) {
    return null;
  }

  return createPortal(
    <>
      <div className="fixed inset-0 z-[180] bg-black/70" onClick={onClose} aria-hidden />
      <div className="fixed inset-0 z-[190] flex items-center justify-center p-1.5 sm:p-6" onClick={onClose}>
        <div
          className="flex max-h-[min(92dvh,900px)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-[#0f1a2b]"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-2.5 py-3 dark:border-gray-700 sm:px-5 sm:py-4">
            <div>
              <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Picks Record</h2>
              <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">
                {subtitle ?? `Official StatTrackr units performance.${isAdmin ? '' : ' View only.'}`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => setShowAdminPanel((value) => !value)}
                  className="rounded-lg border border-purple-500/40 bg-purple-500/10 px-3 py-1.5 text-xs font-semibold text-purple-700 transition-colors hover:bg-purple-500/20 dark:text-purple-200"
                >
                  {showAdminPanel ? 'Hide editor' : 'Manage picks'}
                </button>
              ) : null}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-800 dark:hover:text-white"
                aria-label="Close picks record"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
          <div className="chat-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-2 py-3 sm:px-5 sm:py-4">
            {loading ? (
              <div className="flex items-center justify-center py-16 text-sm text-gray-500 dark:text-gray-400">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading record...
              </div>
            ) : loadError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/20 dark:text-red-300">{loadError}</div>
            ) : (
              <RecordModalBody
                stats={stats}
                chartData={chartData}
                isDark={isDark}
                calendarView={calendarView}
                setCalendarView={setCalendarView}
                calendarData={calendarData}
                actionError={actionError}
                isAdmin={isAdmin}
                showAdminPanel={showAdminPanel}
                bets={bets}
                savingBetId={savingBetId}
                newBet={newBet}
                setNewBet={setNewBet}
                onResultChange={handleResultChange}
                onDeleteBet={handleDeleteBet}
                onAddBet={handleAddBet}
              />
            )}
          </div>
        </div>
      </div>
    </>,
    document.body
  );
}

type RecordModalBodyProps = {
  stats: PickRecordStats;
  chartData: ReturnType<typeof computePickChartData>;
  isDark: boolean;
  calendarView: 'day' | 'week' | 'month' | 'year';
  setCalendarView: (view: 'day' | 'week' | 'month' | 'year') => void;
  calendarData: ReturnType<typeof computePickCalendarData>;
  actionError: string | null;
  isAdmin: boolean;
  showAdminPanel: boolean;
  bets: OfficialPickBet[];
  savingBetId: string | null;
  newBet: NewBetForm;
  setNewBet: React.Dispatch<React.SetStateAction<NewBetForm>>;
  onResultChange: (betId: string, result: OfficialPickResult) => void;
  onDeleteBet: (betId: string) => void;
  onAddBet: (event: FormEvent) => void;
};

type ChartWindow = 50 | 100 | 200 | 'all';

const CHART_WINDOW_OPTIONS: Array<{ id: ChartWindow; label: string }> = [
  { id: 50, label: 'Last 50' },
  { id: 100, label: 'Last 100' },
  { id: 200, label: 'Last 200' },
  { id: 'all', label: 'All' },
];

/** Keep the most recent N points so bars stay readable on long records. */
function sliceChartWindow(data: PickChartPoint[], window: ChartWindow): PickChartPoint[] {
  if (window === 'all' || data.length <= window) return data;
  return data.slice(-window);
}

const UnitsPnlChart = memo(function UnitsPnlChart({
  chartData,
  ticks,
  isDark,
  compactChart,
}: {
  chartData: PickChartPoint[];
  ticks: number[];
  isDark: boolean;
  compactChart: boolean;
}) {
  const axisColor = isDark ? '#e2e8f0' : '#0f172a';
  const tooltipStyle: React.CSSProperties = {
    backgroundColor: isDark ? '#334155' : '#e2e8f0',
    border: `1px solid ${isDark ? '#64748b' : '#94a3b8'}`,
    borderRadius: '8px',
    color: isDark ? '#fff' : '#0f172a',
  };
  const chartMargin = compactChart
    ? { top: 8, right: 4, left: -4, bottom: 0 }
    : { top: 8, right: 4, left: 4, bottom: 4 };
  const barCount = Math.max(1, chartData.length);
  const maxBarSize = barCount <= 60 ? 18 : barCount <= 120 ? 10 : barCount <= 220 ? 6 : undefined;
  const categoryGap = barCount <= 60 ? '18%' : barCount <= 120 ? '12%' : compactChart ? '6%' : '8%';

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={chartData}
        margin={chartMargin}
        barCategoryGap={categoryGap}
        style={{ outline: 'none' }}
      >
        <XAxis
          dataKey="bet"
          type="category"
          stroke={axisColor}
          tick={{ fill: axisColor, fontSize: compactChart ? 9 : 11 }}
          ticks={ticks}
          tickFormatter={(value) => String(value)}
          height={compactChart ? 24 : 30}
          tickMargin={compactChart ? 4 : 8}
          axisLine={{ stroke: axisColor }}
          tickLine={false}
        />
        <YAxis
          width={compactChart ? 26 : 36}
          stroke={axisColor}
          tick={{ fill: axisColor, fontSize: compactChart ? 9 : 11 }}
          tickCount={6}
          axisLine={false}
          tickLine={false}
          tickMargin={compactChart ? 4 : 2}
        />
        <Tooltip
          isAnimationActive={false}
          cursor={{ fill: isDark ? 'rgba(148,163,184,0.15)' : 'rgba(15,23,42,0.06)' }}
          content={({ active, payload, label }) => {
            if (!active || !payload || payload.length === 0) {
              return null;
            }
            const value = Number(payload[0]?.value ?? 0);
            return (
              <div style={tooltipStyle} className="px-3 py-2 text-xs">
                <p className="font-semibold">{`Bet #${label}`}</p>
                <p className="mt-1">{`Units P&L : ${formatUnits(value)}`}</p>
                <p className={`mt-0.5 font-semibold ${value > 0 ? 'text-green-500' : value < 0 ? 'text-red-500' : ''}`}>
                  {`${formatUnitDollars(value)} @ $${DOLLARS_PER_UNIT}/u`}
                </p>
              </div>
            );
          }}
        />
        <ReferenceLine y={0} stroke={isDark ? '#6b7280' : '#9ca3af'} strokeDasharray="3 3" />
        <Bar
          dataKey="profit"
          radius={[3, 3, 0, 0]}
          isAnimationActive={false}
          activeBar={false}
          maxBarSize={maxBarSize}
        >
          {chartData.map((entry, index) => (
            <Cell
              key={`bar-${index}`}
              fill={entry.profit >= 0 ? '#22c55e' : '#ef4444'}
              fillOpacity={index === 0 && entry.bet === 0 ? 0 : 1}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
});

function RecordModalBody(props: RecordModalBodyProps) {
  const {
    stats,
    chartData,
    isDark,
    calendarView,
    setCalendarView,
    calendarData,
    actionError,
    isAdmin,
    showAdminPanel,
    bets,
    savingBetId,
    newBet,
    setNewBet,
    onResultChange,
    onDeleteBet,
    onAddBet,
  } = props;

  const [compactChart, setCompactChart] = useState(false);
  const settledCount = Math.max(0, chartData.length - 1);
  const [chartWindow, setChartWindow] = useState<ChartWindow>(() =>
    settledCount > 100 ? 100 : settledCount > 50 ? 50 : 'all'
  );
  const latestPeriodRef = useRef<HTMLDivElement | null>(null);

  const visibleChartData = useMemo(
    () => sliceChartWindow(chartData, chartWindow),
    [chartData, chartWindow]
  );
  const visibleXAxis = useMemo(
    () => computePickXAxisConfig(visibleChartData),
    [visibleChartData]
  );

  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px)');
    const sync = () => setCompactChart(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  // Jump to the latest period without nesting a second scroller that clips the last month.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => {
      latestPeriodRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(id);
  }, [calendarView, calendarData]);

  return (
    <>
      <div className="mb-3 grid grid-cols-2 gap-1.5 sm:mb-4 sm:grid-cols-4 sm:gap-2">
        <StatCard label="Total Units P&L" value={formatUnits(stats.totalPL, { showSign: true })} valueClass={plClass(stats.totalPL)} />
        <StatCard label="Win %" value={`${stats.winRate.toFixed(1)}%`} />
        <StatCard label="ROI" value={`${stats.roi >= 0 ? '+' : ''}${stats.roi.toFixed(1)}%`} valueClass={plClass(stats.roi)} />
        <StatCard
          label="Record"
          value={
            <span className="inline-flex items-center gap-1">
              <span className="text-green-600 dark:text-green-400">{stats.wins}</span>
              <span className="text-gray-400">-</span>
              <span className="text-red-600 dark:text-red-400">{stats.losses}</span>
              <span className="text-gray-400">-</span>
              <span className="text-gray-500 dark:text-gray-400">{stats.voids}</span>
            </span>
          }
        />
      </div>

      <div className="picks-record-chart mb-3 rounded-xl border border-gray-200 bg-slate-50 p-2 dark:border-gray-700 dark:bg-[#0a1929] sm:mb-4 sm:p-4">
        <div className="mb-2 flex flex-col gap-2 sm:mb-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white sm:text-base">Units P&L Over Time</h3>
          <div
            role="group"
            aria-label="Chart range"
            className="inline-flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-white p-0.5 dark:border-gray-600 dark:bg-[#0f1a2b]"
          >
            {CHART_WINDOW_OPTIONS.map((option) => {
              const active = chartWindow === option.id;
              return (
                <button
                  key={String(option.id)}
                  type="button"
                  onClick={() => setChartWindow(option.id)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? 'bg-purple-600 text-white'
                      : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="h-48 w-full outline-none sm:h-56" tabIndex={-1}>
          {visibleChartData.length <= 1 ? (
            <p className="flex h-full items-center justify-center text-sm text-gray-500 dark:text-gray-400">No settled picks yet.</p>
          ) : (
            <UnitsPnlChart
              chartData={visibleChartData}
              ticks={visibleXAxis.ticks}
              isDark={isDark}
              compactChart={compactChart}
            />
          )}
        </div>
        <style jsx global>{`
          .picks-record-chart .recharts-wrapper,
          .picks-record-chart .recharts-surface,
          .picks-record-chart .recharts-wrapper:focus,
          .picks-record-chart .recharts-surface:focus,
          .picks-record-chart svg,
          .picks-record-chart svg:focus,
          .picks-record-chart .recharts-bar-rectangle,
          .picks-record-chart .recharts-bar-rectangle:focus,
          .picks-record-chart .recharts-active-bar,
          .picks-record-chart *:focus,
          .picks-record-chart *:focus-visible {
            outline: none !important;
            box-shadow: none !important;
          }
        `}</style>
      </div>

      <div className="rounded-xl border border-gray-200 bg-slate-50 p-3 dark:border-gray-700 dark:bg-[#0a1929] sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white sm:text-base">Betting Calendar</h3>
            <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">{calendarData.monthName}</p>
          </div>
          <select
            value={calendarView}
            onChange={(e) => setCalendarView(e.target.value as typeof calendarView)}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 dark:border-gray-600 dark:bg-[#0f1a2b] dark:text-gray-200"
            aria-label="Select calendar timeframe"
          >
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
            <option value="year">Year</option>
          </select>
        </div>

        {calendarView === 'day' ? (
          <div className="space-y-2.5">
            {(calendarData.sections ?? []).map((section, sectionIdx, all) => {
              const isLatest = sectionIdx === all.length - 1;
              return (
                <section
                  key={section.label}
                  ref={isLatest ? latestPeriodRef : undefined}
                  className="rounded-lg border border-gray-200/70 bg-white/60 px-2 py-2 dark:border-white/[0.08] dark:bg-white/[0.045] sm:px-2.5 sm:py-2.5"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-2 px-0.5">
                    <h4 className="text-[11px] font-medium text-gray-600 dark:text-gray-200 sm:text-xs">{section.label}</h4>
                    <MonthSectionTotal cells={section.cells} />
                  </div>
                  <div className="mb-1 grid grid-cols-7 gap-[3px]">
                    {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((day, i) => (
                      <div
                        key={`${day}-${i}`}
                        className="text-center text-[9px] font-medium text-gray-400 dark:text-gray-400"
                      >
                        {day}
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-[3px]">
                    {section.cells.map((item, idx) => (
                      <DayCell key={item.id ?? `${section.label}-${idx}`} item={item} />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <div
            ref={latestPeriodRef}
            className={`grid ${
              calendarView === 'month'
                ? 'grid-cols-3 gap-1.5'
                : calendarView === 'year'
                  ? 'grid-cols-2 gap-1.5 sm:grid-cols-3'
                  : 'grid-cols-2 gap-1.5 sm:grid-cols-3'
            }`}
          >
            {calendarData.calendar.map((item, idx) => (
              <PeriodCell key={item.id ?? `${item.day}-${idx}`} item={item} dense={calendarView === 'week'} />
            ))}
          </div>
        )}
      </div>

      {actionError ? <p className="mt-3 text-sm text-red-600 dark:text-red-400">{actionError}</p> : null}

      {isAdmin && showAdminPanel ? (
        <div className="mt-4 border-t border-gray-200 pt-3 dark:border-gray-700 sm:mt-5 sm:pt-4">
          <h3 className="mb-3 text-sm font-semibold text-gray-900 dark:text-white">Manage official picks</h3>
          <form onSubmit={onAddBet} className="mb-4 grid gap-2 rounded-xl border border-dashed border-purple-400/40 bg-purple-500/5 p-2 sm:grid-cols-2 sm:p-3">
            <input
              type="date"
              value={newBet.date}
              onChange={(e) => setNewBet((prev) => ({ ...prev, date: e.target.value }))}
              className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-[#0f1a2b] dark:text-white"
              required
            />
            <input
              type="text"
              placeholder="Selection"
              value={newBet.selection}
              onChange={(e) => setNewBet((prev) => ({ ...prev, selection: e.target.value }))}
              className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-[#0f1a2b] dark:text-white sm:col-span-2"
              required
            />
            <input
              type="number"
              step="0.01"
              min="1.01"
              placeholder="Odds"
              value={newBet.odds}
              onChange={(e) => setNewBet((prev) => ({ ...prev, odds: e.target.value }))}
              className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-[#0f1a2b] dark:text-white"
              required
            />
            <input
              type="number"
              step="0.25"
              min="0.25"
              placeholder="Units"
              value={newBet.stake_units}
              onChange={(e) => setNewBet((prev) => ({ ...prev, stake_units: e.target.value }))}
              className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-[#0f1a2b] dark:text-white"
              required
            />
            <select
              value={newBet.result}
              onChange={(e) => setNewBet((prev) => ({ ...prev, result: e.target.value as OfficialPickResult }))}
              className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-sm dark:border-gray-600 dark:bg-[#0f1a2b] dark:text-white"
            >
              {RESULT_OPTIONS.map((result) => (
                <option key={result} value={result}>
                  {result}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={savingBetId === 'new'}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-purple-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-purple-500 disabled:opacity-60"
            >
              {savingBetId === 'new' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Add pick
            </button>
          </form>
          <div className="chat-scrollbar max-h-56 space-y-2 overflow-y-auto overscroll-y-contain pr-1">
            {bets.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400">No picks logged yet.</p>
            ) : (
              bets.map((bet) => (
                <BetRow
                  key={bet.id}
                  bet={bet}
                  savingBetId={savingBetId}
                  onResultChange={onResultChange}
                  onDeleteBet={onDeleteBet}
                />
              ))
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}

function StatCard({ label, value, valueClass = 'text-gray-900 dark:text-white' }: { label: string; value: React.ReactNode; valueClass?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-slate-50 px-2 py-2.5 text-center dark:border-gray-700 dark:bg-[#0a1929] sm:px-3 sm:py-3">
      <p className="text-[10px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400 sm:text-xs">{label}</p>
      <p className={`mt-1 text-base font-semibold sm:text-lg ${valueClass}`}>{value}</p>
    </div>
  );
}

/** Heat map fill only — text colors are set separately for contrast. */
function profitFill(profit: number): string {
  if (profit > 4) return 'bg-emerald-600/90 ring-1 ring-inset ring-emerald-300/35 dark:bg-emerald-500/85';
  if (profit > 2) return 'bg-emerald-500/50 ring-1 ring-inset ring-emerald-300/30 dark:bg-emerald-500/45';
  if (profit > 0) return 'bg-emerald-400/28 ring-1 ring-inset ring-emerald-300/20 dark:bg-emerald-400/25';
  if (profit < -4) return 'bg-rose-600/90 ring-1 ring-inset ring-rose-300/35 dark:bg-rose-500/85';
  if (profit < -2) return 'bg-rose-500/50 ring-1 ring-inset ring-rose-300/30 dark:bg-rose-500/45';
  if (profit < 0) return 'bg-rose-400/28 ring-1 ring-inset ring-rose-300/20 dark:bg-rose-400/25';
  return 'bg-white/5 dark:bg-white/[0.04]';
}

function profitText(profit: number): { day: string; value: string } {
  if (profit > 0) {
    return {
      day: 'text-white',
      value: 'text-emerald-50',
    };
  }
  if (profit < 0) {
    return {
      day: 'text-white',
      value: 'text-rose-50',
    };
  }
  return {
    day: 'text-gray-300 dark:text-gray-400',
    value: 'text-gray-400',
  };
}

function MonthSectionTotal({ cells }: { cells: Array<{ day: string; profit: number }> }) {
  const total = cells.reduce((sum, cell) => sum + (cell.day ? cell.profit : 0), 0);
  if (total === 0) return <span className="text-[10px] tabular-nums text-gray-400 dark:text-gray-500">0.00u</span>;
  return (
    <span
      className={`text-[10px] font-medium tabular-nums sm:text-[11px] ${
        total > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
      }`}
    >
      {formatUnits(total, { showSign: true })}
    </span>
  );
}

/** Day chip — white date + bright P/L so numbers stay readable on the heat fill. */
function DayCell({ item }: { item: { day: string; profit: number } }) {
  if (!item.day) {
    return <div className="h-10 sm:h-11" aria-hidden />;
  }
  const hasResult = item.profit !== 0;
  const tone = profitText(item.profit);
  return (
    <div
      className={`flex h-10 flex-col items-center justify-center rounded-md px-0.5 text-center sm:h-11 ${profitFill(item.profit)}`}
      title={hasResult ? `${item.day}: ${formatUnits(item.profit, { showSign: true })}` : item.day}
    >
      <span className={`text-[11px] font-bold leading-none tabular-nums sm:text-xs ${tone.day}`}>{item.day}</span>
      {hasResult ? (
        <span className={`mt-0.5 max-w-full truncate text-[9px] font-semibold leading-none tabular-nums sm:text-[10px] ${tone.value}`}>
          {Math.abs(item.profit).toFixed(2)}
        </span>
      ) : null}
    </div>
  );
}

function PeriodCell({ item, dense }: { item: { day: string; profit: number }; dense?: boolean }) {
  const hasResult = item.profit !== 0;
  const tone = profitText(item.profit);
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-lg text-center ${profitFill(item.profit)} ${
        dense ? 'min-h-[48px] px-1 py-1.5' : 'min-h-[52px] px-1.5 py-2'
      }`}
    >
      <span className={`font-bold leading-tight tabular-nums ${tone.day} ${dense ? 'text-[11px]' : 'text-xs sm:text-sm'}`}>
        {item.day}
      </span>
      {hasResult ? (
        <span className={`mt-0.5 font-semibold tabular-nums ${tone.value} ${dense ? 'text-[10px]' : 'text-[11px]'}`}>
          {formatUnits(Math.abs(item.profit))}
        </span>
      ) : (
        <span className="mt-0.5 text-[9px] text-gray-400 dark:text-gray-500">—</span>
      )}
    </div>
  );
}

function BetRow({
  bet,
  savingBetId,
  onResultChange,
  onDeleteBet,
}: {
  bet: OfficialPickBet;
  savingBetId: string | null;
  onResultChange: (betId: string, result: OfficialPickResult) => void;
  onDeleteBet: (betId: string) => void;
}) {
  const isSaving = savingBetId === bet.id;
  return (
    <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-2 py-2 dark:border-gray-700 dark:bg-[#111c2d]">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-gray-900 dark:text-white">{bet.selection}</p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {bet.date} · {bet.stake_units}u @ {bet.odds}
        </p>
      </div>
      <select
        value={bet.result}
        disabled={isSaving}
        onChange={(e) => void onResultChange(bet.id, e.target.value as OfficialPickResult)}
        className="rounded border border-gray-300 bg-white px-1.5 py-1 text-xs dark:border-gray-600 dark:bg-[#0f1a2b] dark:text-white"
      >
        {RESULT_OPTIONS.map((result) => (
          <option key={result} value={result}>
            {result}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={isSaving}
        onClick={() => void onDeleteBet(bet.id)}
        className="rounded p-1 text-red-500 hover:bg-red-500/10 disabled:opacity-50"
        aria-label="Delete pick"
      >
        {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
      </button>
    </div>
  );
}
