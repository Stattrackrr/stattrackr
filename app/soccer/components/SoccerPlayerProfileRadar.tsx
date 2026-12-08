'use client';

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import type {
  SoccerProfileCompare,
  SoccerProfilePayload,
  SoccerProfileStats,
  SoccerProfileTimeframe,
} from '@/lib/soccer/playerProfile';

export type SoccerProfileMode = 'attack' | 'defense';

export type SoccerPlayerProfileRadarProps = {
  playerId?: string | null;
  playerName?: string | null;
  teamId?: string | number | null;
  season?: number | null;
  player?: SoccerProfileStats | null;
  teamAvg?: SoccerProfileStats | null;
  loading?: boolean;
  isDark?: boolean;
  className?: string;
};

/* -------------------------------------------------------------------------- */
/* Constants                                                                  */
/* -------------------------------------------------------------------------- */

type AxisDef = {
  key: keyof SoccerProfileStats;
  label: string;
  shortLabel: string;
  kind: 'count' | 'ft' | 'pct';
};

const ATTACK_AXES: AxisDef[] = [
  { key: 'shots', label: 'Shots', shortLabel: 'Shots', kind: 'count' },
  { key: 'sot', label: 'Shots on Target', shortLabel: 'SOT', kind: 'count' },
  { key: 'goals', label: 'Goals', shortLabel: 'Goals', kind: 'count' },
  { key: 'ga', label: 'Goals + Assists', shortLabel: 'G+A', kind: 'count' },
  { key: 'foulsWon', label: 'Fouls Won', shortLabel: 'Fouls won', kind: 'count' },
  { key: 'dribbles', label: 'Successful Dribbles', shortLabel: 'Dribbles', kind: 'count' },
  { key: 'passes', label: 'Accurate Passes', shortLabel: 'Passes', kind: 'count' },
  { key: 'keyPasses', label: 'Key Passes', shortLabel: 'Key passes', kind: 'count' },
];

const DEFENSE_AXES: AxisDef[] = [
  { key: 'tackles', label: 'Tackles', shortLabel: 'Tackles', kind: 'count' },
  { key: 'interceptions', label: 'Interceptions', shortLabel: 'Int', kind: 'count' },
  { key: 'blocks', label: 'Blocks', shortLabel: 'Blocks', kind: 'count' },
  { key: 'foulsCommitted', label: 'Fouls Committed', shortLabel: 'Fouls', kind: 'count' },
  { key: 'duelsWon', label: 'Duels Won', shortLabel: 'Duels won', kind: 'count' },
  { key: 'duelsTotal', label: 'Duels', shortLabel: 'Duels', kind: 'count' },
];

const METRIC_TABS: ReadonlyArray<{ id: SoccerProfileMode; label: string }> = [
  { id: 'attack', label: 'Attack' },
  { id: 'defense', label: 'Defense' },
];

const TIMEFRAME_TABS: ReadonlyArray<{ id: SoccerProfileTimeframe; label: string }> = [
  { id: 'l1', label: 'Last game' },
  { id: 'l5', label: 'Last 5' },
  { id: 'season', label: 'Season' },
];

const COMPARE_TABS: ReadonlyArray<{ id: SoccerProfileCompare; label: string }> = [
  { id: 'team', label: 'Team' },
  { id: 'position', label: 'Position' },
];

const ACCENT = '#8b5cf6';
const COMPARE_STROKE = '#94a3b8';
const PLAYER_FILL = 'rgba(139, 92, 246, 0.24)';
const NO_DOT = false as const;

export type ChartRow = {
  key: keyof SoccerProfileStats;
  fullLabel: string;
  axis: string;
  kind: AxisDef['kind'];
  playerRaw: number | null;
  teamRaw: number | null;
  playerNorm: number;
  teamNorm: number;
  diff: number | null;
};

/* -------------------------------------------------------------------------- */
/* Formatters                                                                 */
/* -------------------------------------------------------------------------- */

function fmtNum(v: number): string {
  return Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);
}

function formatValue(v: number | null, kind: AxisDef['kind']): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (kind === 'pct') return `${(v * 100).toFixed(1)}%`;
  if (kind === 'ft') return `${fmtNum(v)} ft`;
  return fmtNum(v);
}

function formatDiff(diff: number | null, kind: AxisDef['kind']): string {
  if (diff == null || !Number.isFinite(diff)) return '—';
  const sign = diff > 0 ? '+' : '';
  if (kind === 'pct') return `${sign}${(diff * 100).toFixed(1)} pp`;
  if (kind === 'ft') return `${sign}${fmtNum(diff)} ft`;
  return `${sign}${fmtNum(diff)}`;
}

function hasAnyValue(stats: SoccerProfileStats | null | undefined, axes: AxisDef[]): boolean {
  if (!stats) return false;
  return axes.some((a) => {
    const v = stats[a.key];
    return v != null && Number.isFinite(v);
  });
}

function buildChartRows(
  axes: AxisDef[],
  player: SoccerProfileStats | null | undefined,
  compareAvg: SoccerProfileStats | null | undefined,
  scaleMax?: SoccerProfileStats | null
): ChartRow[] {
  return axes.map((a) => {
    const playerRaw = player?.[a.key] ?? null;
    const teamRaw = compareAvg?.[a.key] ?? null;
    const pOk = playerRaw != null && Number.isFinite(playerRaw);
    const tOk = teamRaw != null && Number.isFinite(teamRaw);
    const p = pOk ? Math.abs(playerRaw as number) : 0;
    const t = tOk ? Math.abs(teamRaw as number) : 0;
    // Scale against the peer-group max (e.g. best Center), not just max(player, avg).
    // That way "above average" no longer fills the whole radar.
    const peerMax = scaleMax?.[a.key];
    const ceiling =
      peerMax != null && Number.isFinite(peerMax) ? Math.abs(peerMax) : Math.max(p, t);
    const scale = Math.max(ceiling, p, t, 1e-9) * 1.08;
    return {
      key: a.key,
      fullLabel: a.label,
      axis: a.shortLabel,
      kind: a.kind,
      playerRaw: pOk ? (playerRaw as number) : null,
      teamRaw: tOk ? (teamRaw as number) : null,
      playerNorm: (p / scale) * 100,
      teamNorm: (t / scale) * 100,
      diff: pOk && tOk ? (playerRaw as number) - (teamRaw as number) : null,
    };
  });
}

function timeframePhrase(tf: SoccerProfileTimeframe): string {
  if (tf === 'l1') return 'Last game';
  if (tf === 'l5') return 'Last 5 games';
  return 'Season';
}

function buildInsight(
  rows: ChartRow[],
  mode: SoccerProfileMode,
  timeframe: SoccerProfileTimeframe,
  compareLabel: string
): string | null {
  const scored = rows.filter((r) => r.diff != null);
  if (!scored.length) return null;
  const above = scored.filter((r) => (r.diff as number) > 0.0005).length;
  const below = scored.filter((r) => (r.diff as number) < -0.0005).length;
  const noun = mode === 'attack' ? 'attack' : 'defensive';
  const scope = `${timeframePhrase(timeframe)} ${compareLabel.toLowerCase()}`;

  let closest = scored[0]!;
  for (const r of scored) {
    if (Math.abs(r.diff as number) < Math.abs(closest.diff as number)) closest = r;
  }
  const closestBit =
    closest.diff != null
      ? ` Closest: ${closest.axis} (${formatDiff(closest.diff, closest.kind)}).`
      : '';

  if (above >= below) {
    return `Above ${scope} in ${above} of ${scored.length} ${noun} metrics.${closestBit}`;
  }
  return `Below ${scope} in ${below} of ${scored.length} ${noun} metrics.${closestBit}`;
}

/* -------------------------------------------------------------------------- */
/* SegmentedControl (primary + secondary tiers)                               */
/* -------------------------------------------------------------------------- */

type SegmentedTier = 'primary' | 'secondary';

function SegmentedControl<T extends string>({
  tabs,
  value,
  onChange,
  isDark,
  reduceMotion,
  tier = 'secondary',
  fullWidth = false,
  ariaLabel,
}: {
  tabs: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
  isDark: boolean;
  reduceMotion: boolean;
  tier?: SegmentedTier;
  fullWidth?: boolean;
  ariaLabel: string;
}) {
  const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === value));
  const n = tabs.length;
  const primary = tier === 'primary';

  const onKeyDown = useCallback(
    (e: ReactKeyboardEvent) => {
      const i = tabs.findIndex((t) => t.id === value);
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        onChange(tabs[(i + 1) % n]!.id);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        onChange(tabs[(i - 1 + n) % n]!.id);
      } else if (e.key === 'Home') {
        e.preventDefault();
        onChange(tabs[0]!.id);
      } else if (e.key === 'End') {
        e.preventDefault();
        onChange(tabs[n - 1]!.id);
      }
    },
    [tabs, value, onChange, n]
  );

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={`relative inline-grid h-8 p-0.5 rounded-md border ${
        fullWidth ? 'w-full' : 'w-full sm:w-auto'
      } ${isDark ? 'bg-white/[0.06] border-white/10' : 'bg-black/[0.05] border-black/10'}`}
      style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden
        className={`absolute top-0.5 bottom-0.5 rounded-[5px] pointer-events-none ${
          reduceMotion ? '' : 'transition-[left] duration-200 ease-out'
        } ${
          primary
            ? 'bg-purple-600'
            : isDark
              ? 'bg-white/15'
              : 'bg-white shadow-sm'
        }`}
        style={{
          left: `calc(${activeIdx} * (100% / ${n}) + 2px)`,
          width: `calc(100% / ${n} - 4px)`,
        }}
      />
      {tabs.map((tab) => {
        const on = value === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={`relative z-[1] h-full px-2 sm:px-2.5 rounded-[5px] text-[11px] font-semibold tracking-wide touch-manipulation whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 focus-visible:ring-offset-2 ${
              isDark ? 'focus-visible:ring-offset-[#0a1929]' : 'focus-visible:ring-offset-white'
            } ${
              on
                ? primary
                  ? 'text-white'
                  : isDark
                    ? 'text-white'
                    : 'text-slate-900'
                : isDark
                  ? 'text-white/45 hover:text-white/75'
                  : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small pieces                                                               */
/* -------------------------------------------------------------------------- */

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4M12 16h.01" strokeLinecap="round" />
    </svg>
  );
}

function numCoord(v: string | number | undefined, fallback = 0): number {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function PolarAxisTick(props: {
  x?: string | number;
  y?: string | number;
  cx?: string | number;
  cy?: string | number;
  payload?: { value?: string };
  index?: number;
  isDark?: boolean;
  highlight?: boolean;
}) {
  const x = numCoord(props.x);
  const y = numCoord(props.y);
  const cx = numCoord(props.cx);
  const cy = numCoord(props.cy);
  const { payload, isDark, highlight } = props;
  const label = String(payload?.value ?? '');
  const dx = x - cx;
  const dy = y - cy;
  const dist = Math.sqrt(dx * dx + dy * dy) || 1;
  const offset = 16;
  const nx = cx + (dx / dist) * (dist + offset);
  const ny = cy + (dy / dist) * (dist + offset);
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  let textAnchor: 'start' | 'middle' | 'end' = 'middle';
  if (absDx >= absDy * 0.35) textAnchor = dx > 0 ? 'start' : 'end';
  let ty = ny;
  if (absDy > absDx * 1.2) ty = dy < 0 ? ny - 2 : ny + 4;

  return (
    <text
      x={nx}
      y={ty}
      textAnchor={textAnchor}
      dominantBaseline="central"
      fill={
        highlight
          ? isDark
            ? 'rgba(255,255,255,0.95)'
            : 'rgba(15,23,42,0.95)'
          : isDark
            ? 'rgba(255,255,255,0.75)'
            : 'rgba(15,23,42,0.75)'
      }
      fontSize={12}
      fontWeight={highlight ? 600 : 400}
      style={{ pointerEvents: 'none' }}
    >
      {label}
    </text>
  );
}

const DiffChip = memo(function DiffChip({
  diff,
  kind,
  isDark,
}: {
  diff: number | null;
  kind: AxisDef['kind'];
  isDark: boolean;
}) {
  const text = formatDiff(diff, kind);
  const base =
    'inline-flex items-center justify-center gap-1 min-w-[88px] px-2 py-1 rounded-md text-[12px] font-semibold tabular-nums';
  if (diff == null || !Number.isFinite(diff) || Math.abs(diff) < 0.0005) {
    return (
      <span className={`${base} ${isDark ? 'bg-white/[0.06] text-white/45' : 'bg-black/[0.05] text-slate-500'}`}>
        {diff == null || !Number.isFinite(diff) ? '—' : text}
      </span>
    );
  }
  const positive = diff > 0;
  return (
    <span
      className={`${base} ${
        positive
          ? isDark
            ? 'bg-emerald-400/12 text-emerald-400'
            : 'bg-emerald-500/12 text-emerald-700'
          : isDark
            ? 'bg-red-400/12 text-red-400'
            : 'bg-red-500/12 text-red-700'
      }`}
      aria-label={`Difference ${text}`}
    >
      <span aria-hidden className="text-[10px] leading-none">
        {positive ? '▲' : '▼'}
      </span>
      {text}
    </span>
  );
});

const RadarTooltipBody = memo(function RadarTooltipBody({
  active,
  payload,
  isDark,
  playerName,
  compareAvgLabel,
}: {
  active?: boolean;
  payload?: Array<{ payload?: ChartRow }>;
  isDark: boolean;
  playerName: string;
  compareAvgLabel: string;
}) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div
      className={`rounded-lg border px-3 py-2.5 text-xs shadow-lg max-w-[220px] ${
        isDark ? 'border-white/10 bg-[#0d1b2a] text-gray-100' : 'border-gray-200 bg-white text-gray-800'
      }`}
    >
      <div className="font-semibold text-[12px] mb-2">{row.fullLabel}</div>
      <div className="flex flex-col gap-1.5">
        <div className="flex justify-between gap-4">
          <span className={`truncate ${isDark ? 'text-purple-300' : 'text-purple-700'}`}>{playerName}</span>
          <span className="font-semibold tabular-nums shrink-0">{formatValue(row.playerRaw, row.kind)}</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className={isDark ? 'text-white/45' : 'text-slate-500'}>{compareAvgLabel}</span>
          <span className="tabular-nums shrink-0">{formatValue(row.teamRaw, row.kind)}</span>
        </div>
        <div
          className={`flex items-center justify-between gap-4 pt-1.5 mt-0.5 border-t ${
            isDark ? 'border-white/10' : 'border-black/10'
          }`}
        >
          <span className={isDark ? 'text-white/45' : 'text-slate-500'}>Diff</span>
          <DiffChip diff={row.diff} kind={row.kind} isDark={isDark} />
        </div>
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/* Radar plot                                                                 */
/* -------------------------------------------------------------------------- */

type RadarPlotProps = {
  data: ChartRow[];
  isDark: boolean;
  animate: boolean;
  size: number;
  isMobile: boolean;
  playerName: string;
  compareAvgLabel: string;
  highlightKey: string | null;
  onHoverKey: (key: string | null) => void;
  dimmed?: boolean;
};

const RadarPlot = memo(function RadarPlot({
  data,
  isDark,
  animate,
  size,
  isMobile,
  playerName,
  compareAvgLabel,
  highlightKey,
  onHoverKey,
  dimmed,
}: RadarPlotProps) {
  const gridStroke = isDark ? 'rgba(255,255,255,0.11)' : 'rgba(15,23,42,0.12)';
  const spokeStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
  const margin = useMemo(
    () =>
      isMobile
        ? { top: 18, right: 22, bottom: 18, left: 22 }
        : { top: 40, right: 52, bottom: 40, left: 52 },
    [isMobile]
  );
  const animMs = animate ? 250 : 0;

  const tickRenderer = useCallback(
    (tickProps: {
      x?: string | number;
      y?: string | number;
      cx?: string | number;
      cy?: string | number;
      payload?: any;
      index?: number;
    }) => {
      const idx = tickProps.index ?? 0;
      const row = data[idx];
      const highlight = Boolean(row && highlightKey && row.key === highlightKey);
      return <PolarAxisTick {...tickProps} isDark={isDark} highlight={highlight} />;
    },
    [data, highlightKey, isDark]
  );

  const tooltipContent = useMemo(
    () => (
      <RadarTooltipBody isDark={isDark} playerName={playerName} compareAvgLabel={compareAvgLabel} />
    ),
    [isDark, playerName, compareAvgLabel]
  );

  const playerActiveDot = useMemo(
    () => ({
      r: 5,
      strokeWidth: 0,
      fill: ACCENT,
    }),
    []
  );

  return (
    <div
      className={`w-full mx-auto select-none overflow-visible outline-none transition-opacity duration-200 [-webkit-tap-highlight-color:transparent] [&_.recharts-wrapper]:!overflow-visible [&_.recharts-wrapper]:outline-none [&_.recharts-surface]:!overflow-visible [&_svg]:overflow-visible [&_svg]:outline-none ${
        dimmed ? 'opacity-60' : 'opacity-100'
      }`}
      style={{ maxWidth: size, height: size }}
      tabIndex={-1}
      onMouseDown={(e) => {
        e.preventDefault();
      }}
    >
      <ResponsiveContainer width="100%" height="100%" debounce={150}>
        <RadarChart
          cx="50%"
          cy="50%"
          outerRadius={isMobile ? '72%' : '62%'}
          data={data}
          margin={margin}
          onMouseMove={(state) => {
            const idx = state?.activeTooltipIndex;
            if (typeof idx === 'number' && data[idx]) onHoverKey(data[idx]!.key);
          }}
          onMouseLeave={() => onHoverKey(null)}
        >
          <PolarGrid gridType="polygon" stroke={gridStroke} strokeWidth={1} radialLines />
          <PolarAngleAxis dataKey="axis" tickLine={false} tick={tickRenderer} />
          <PolarRadiusAxis
            domain={[0, 100]}
            tick={false}
            axisLine={false}
            stroke={spokeStroke}
          />
          <Radar
            name={playerName}
            dataKey="playerNorm"
            stroke={ACCENT}
            fill={PLAYER_FILL}
            fillOpacity={1}
            strokeWidth={2}
            isAnimationActive={animate}
            animationDuration={animMs}
            animationEasing="ease-out"
            dot={NO_DOT}
            activeDot={playerActiveDot}
          />
          <Radar
            name={compareAvgLabel}
            dataKey="teamNorm"
            stroke={COMPARE_STROKE}
            fill="transparent"
            fillOpacity={0}
            strokeWidth={1.5}
            strokeDasharray="5 4"
            strokeOpacity={0.85}
            isAnimationActive={animate}
            animationDuration={animMs}
            animationEasing="ease-out"
            dot={NO_DOT}
            activeDot={{ r: 5, strokeWidth: 0, fill: COMPARE_STROKE }}
          />
          <Tooltip
            content={tooltipContent}
            wrapperStyle={{ zIndex: 40, outline: 'none' }}
            allowEscapeViewBox={{ x: false, y: false }}
            isAnimationActive={false}
          />
        </RadarChart>
      </ResponsiveContainer>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/* Stats table                                                                */
/* -------------------------------------------------------------------------- */

type StatsTableProps = {
  rows: ChartRow[];
  isDark: boolean;
  muted: string;
  compareShort: string;
  highlightKey: string | null;
  onHoverKey: (key: string | null) => void;
};

const StatsTable = memo(function StatsTable({
  rows,
  isDark,
  muted,
  compareShort,
  highlightKey,
  onHoverKey,
}: StatsTableProps) {
  return (
    <>
      <div className="hidden sm:block">
        <div
          className={`grid grid-cols-[minmax(0,1.5fr)_0.7fr_0.7fr_minmax(88px,0.9fr)] gap-x-3 px-1 pb-2 text-[11px] font-semibold uppercase tracking-[0.06em] border-b ${
            isDark ? 'border-white/12 text-white/45' : 'border-black/10 text-slate-500'
          }`}
        >
          <span>Stat</span>
          <span className="text-right">Player</span>
          <span className="text-right">{compareShort}</span>
          <span className="text-right">Diff</span>
        </div>
        {rows.map((row) => {
          const on = highlightKey === row.key;
          return (
            <div
              key={row.key}
              onMouseEnter={() => onHoverKey(row.key)}
              onMouseLeave={() => onHoverKey(null)}
              className={`grid grid-cols-[minmax(0,1.5fr)_0.7fr_0.7fr_minmax(88px,0.9fr)] gap-x-3 items-center min-h-11 px-1 text-[13px] border-b last:border-b-0 transition-colors ${
                isDark ? 'border-white/[0.06]' : 'border-black/[0.06]'
              } ${
                on
                  ? isDark
                    ? 'bg-white/[0.04]'
                    : 'bg-black/[0.03]'
                  : isDark
                    ? 'hover:bg-white/[0.04]'
                    : 'hover:bg-black/[0.03]'
              }`}
            >
              <span className={`truncate ${isDark ? 'text-white/80' : 'text-slate-700'}`}>{row.fullLabel}</span>
              <span className={`text-right font-bold tabular-nums ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {formatValue(row.playerRaw, row.kind)}
              </span>
              <span className={`text-right tabular-nums ${isDark ? 'text-white/50' : 'text-slate-500'}`}>
                {formatValue(row.teamRaw, row.kind)}
              </span>
              <div className="flex justify-end min-w-[88px]">
                <DiffChip diff={row.diff} kind={row.kind} isDark={isDark} />
              </div>
            </div>
          );
        })}
      </div>

      <div
        className={`sm:hidden max-h-[9.5rem] overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] pr-0.5 ${
          isDark ? 'custom-scrollbar' : ''
        }`}
      >
        {rows.map((row) => (
          <div
            key={row.key}
            className={`flex items-start justify-between gap-3 min-h-11 py-2.5 border-b last:border-b-0 ${
              isDark ? 'border-white/[0.06]' : 'border-black/[0.06]'
            }`}
          >
            <div className="min-w-0">
              <div className={`text-[13px] font-medium ${isDark ? 'text-white/85' : 'text-slate-800'}`}>
                {row.fullLabel}
              </div>
              <div className={`text-[11px] mt-0.5 tabular-nums ${muted}`}>
                {compareShort} {formatValue(row.teamRaw, row.kind)}
              </div>
            </div>
            <div className="flex flex-col items-end gap-1 shrink-0">
              <span className={`text-[13px] font-bold tabular-nums ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {formatValue(row.playerRaw, row.kind)}
              </span>
              <DiffChip diff={row.diff} kind={row.kind} isDark={isDark} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
});

/* -------------------------------------------------------------------------- */
/* Skeleton / empty                                                           */
/* -------------------------------------------------------------------------- */

function CardSkeleton({ isDark }: { isDark: boolean }) {
  const pulse = isDark ? 'bg-white/10' : 'bg-gray-200';
  return (
    <div className="animate-pulse space-y-4" aria-hidden>
      <div className="flex flex-col sm:flex-row sm:justify-between gap-3">
        <div className={`h-[18px] w-52 rounded ${pulse}`} />
        <div className={`h-8 w-full sm:w-64 rounded-md ${pulse}`} />
      </div>
      <div className={`h-px w-full ${pulse}`} />
      <div className="flex flex-col sm:flex-row gap-3 sm:justify-between">
        <div className={`h-8 w-full sm:w-56 rounded-md ${pulse}`} />
        <div className={`h-8 w-full sm:w-48 rounded-md ${pulse}`} />
      </div>
      <div className="flex flex-col lg:flex-row lg:items-center gap-6 lg:gap-10 min-h-[280px] lg:min-h-[420px]">
        <div className={`mx-auto h-[220px] w-[220px] sm:h-[400px] sm:w-[400px] rounded-full ${pulse}`} />
        <div className="flex-1 space-y-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className={`h-11 w-full rounded ${pulse}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

function EmptyState({ isDark, muted }: { isDark: boolean; muted: string }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center min-h-[280px]">
      <svg
        className={`h-28 w-28 mb-4 ${isDark ? 'text-white/15' : 'text-slate-300'}`}
        viewBox="0 0 120 120"
        fill="none"
        aria-hidden
      >
        <circle cx="60" cy="60" r="48" stroke="currentColor" strokeWidth="1" />
        <circle cx="60" cy="60" r="32" stroke="currentColor" strokeWidth="1" />
        <circle cx="60" cy="60" r="16" stroke="currentColor" strokeWidth="1" />
        {[0, 60, 120, 180, 240, 300].map((deg) => {
          const a = ((deg - 90) * Math.PI) / 180;
          return (
            <line
              key={deg}
              x1="60"
              y1="60"
              x2={60 + Math.cos(a) * 48}
              y2={60 + Math.sin(a) * 48}
              stroke="currentColor"
              strokeWidth="1"
            />
          );
        })}
      </svg>
      <p className={`text-[14px] ${muted}`}>No games match this filter</p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Content body (owns hover state so header/filters stay still)               */
/* -------------------------------------------------------------------------- */

const ProfileContent = memo(function ProfileContent({
  chartData,
  isDark,
  muted,
  playerName,
  compareShort,
  compareLabel,
  compareAvgLabel,
  insight,
  sampleGames,
  compareCount,
  fetchError,
  onRetry,
  shouldAnimate,
  isMobile,
  refreshing,
}: {
  chartData: ChartRow[];
  isDark: boolean;
  muted: string;
  playerName: string;
  compareShort: string;
  compareLabel: string;
  compareAvgLabel: string;
  insight: string | null;
  sampleGames: number | null;
  compareCount: number | null;
  fetchError: string | null;
  onRetry: () => void;
  shouldAnimate: boolean;
  isMobile: boolean;
  refreshing: boolean;
}) {
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  const [chartSize, setChartSize] = useState(isMobile ? 220 : 420);
  const sizeRef = useRef<HTMLDivElement>(null);
  const onHoverKey = useCallback((key: string | null) => setHighlightKey(key), []);

  useEffect(() => {
    const el = sizeRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? 0;
      if (Math.abs(w - last) < 2) return;
      last = w;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const mobile = window.matchMedia('(max-width: 639px)').matches;
        const next = mobile
          ? Math.min(240, Math.max(200, Math.round(w * 0.72)))
          : Math.min(440, Math.max(380, Math.round(w)));
        setChartSize((prev) => (Math.abs(prev - next) < 2 ? prev : next));
      }, 150);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, []);

  return (
    <div
      className={`flex flex-col lg:flex-row lg:items-center gap-4 lg:gap-10 min-h-0 lg:min-h-[420px] transition-opacity duration-200 ${
        refreshing ? 'opacity-60' : 'opacity-100'
      }`}
    >
      <div
        ref={sizeRef}
        className="w-full lg:w-5/12 lg:shrink-0 flex flex-col items-center justify-center self-center"
      >
        <RadarPlot
          data={chartData}
          isDark={isDark}
          animate={shouldAnimate}
          size={isMobile ? Math.min(chartSize, 240) : chartSize}
          isMobile={isMobile}
          playerName={playerName}
          compareAvgLabel={compareAvgLabel}
          highlightKey={highlightKey}
          onHoverKey={onHoverKey}
        />
        <div className="flex items-center justify-center gap-x-5 text-[12px] mt-1.5 sm:mt-3">
          <span className="inline-flex items-center gap-2">
            <span className="inline-block h-0.5 w-5 rounded-full bg-[#8b5cf6]" aria-hidden />
            <span className={isDark ? 'text-white/80' : 'text-slate-700'}>{playerName}</span>
          </span>
          <span className="inline-flex items-center gap-2">
            <span className="inline-block w-5 border-t-[1.5px] border-dashed border-[#94a3b8]" aria-hidden />
            <span className={isDark ? 'text-white/80' : 'text-slate-700'}>{compareAvgLabel}</span>
          </span>
        </div>
      </div>

      <div className="w-full lg:w-7/12 min-w-0 flex flex-col justify-center self-center">
        {insight ? (
          <p className={`mb-3 flex items-start gap-2 text-[13px] leading-snug ${muted}`}>
            <InfoIcon className="h-3.5 w-3.5 shrink-0 mt-0.5 opacity-70" />
            <span>{insight}</span>
          </p>
        ) : null}
        <StatsTable
          rows={chartData}
          isDark={isDark}
          muted={muted}
          compareShort={compareShort}
          highlightKey={highlightKey}
          onHoverKey={onHoverKey}
        />
        {(sampleGames != null && sampleGames > 0) || (compareCount != null && compareCount > 0) ? (
          <p className={`mt-3 text-[11px] ${muted}`}>
            {[
              sampleGames != null && sampleGames > 0
                ? `Based on ${sampleGames} game${sampleGames === 1 ? '' : 's'}`
                : null,
              compareCount != null && compareCount > 0
                ? compareShort === 'Position'
                  ? `vs ${compareCount} rotation ${compareLabel.replace(/ average$/i, '').toLowerCase()}`
                  : `vs ${compareCount} teammates`
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : null}
        {fetchError ? (
          <div className={`mt-3 flex items-center gap-2 text-[12px] ${muted}`}>
            <span>Couldn’t refresh.</span>
            <button
              type="button"
              onClick={onRetry}
              className="font-semibold text-purple-400 hover:text-purple-300"
            >
              Retry
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */
/* Main card                                                                  */
/* -------------------------------------------------------------------------- */

export function SoccerPlayerProfileRadar({
  playerId = null,
  playerName = null,
  teamId = null,
  season = null,
  player: playerProp = null,
  teamAvg: teamAvgProp = null,
  loading: loadingProp,
  isDark = false,
  className = '',
}: SoccerPlayerProfileRadarProps) {
  const hasDirectData = playerProp != null && teamAvgProp != null;
  const [fetched, setFetched] = useState<SoccerProfilePayload | null>(null);
  const [fetchLoading, setFetchLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [mode, setMode] = useState<SoccerProfileMode>('attack');
  const [timeframe, setTimeframe] = useState<SoccerProfileTimeframe>('season');
  const [compare, setCompare] = useState<SoccerProfileCompare>('team');

  const [isMobile, setIsMobile] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [animateOnce, setAnimateOnce] = useState(false);

  const initialAnimRef = useRef(true);
  const dataSigRef = useRef('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setReduceMotion(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    if (hasDirectData || !playerId) {
      setFetched(null);
      setFetchLoading(false);
      setFetchError(null);
      return;
    }
    // v6: ignore soft hits that painted player stats with a blank Team/Position avg
    // (common for UEFA/feeder clubs before roster peers resolved).
    const softKey = `soccerPlayerProfile:v6:${playerId}|${teamId ?? ''}|${season ?? ''}|${timeframe}|${compare}`;
    let softHit = false;
    try {
      const raw = sessionStorage.getItem(softKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { at?: number; data?: SoccerProfilePayload };
        const data = parsed?.data;
        const sample = Number(data?.sampleGames ?? 0);
        const compareN = Number(data?.compareCount ?? data?.teammateCount ?? 0);
        const incompleteTeamCompare =
          compare === 'team' && sample > 0 && compareN <= 0;
        if (
          data &&
          parsed.at != null &&
          Date.now() - Number(parsed.at) < 6 * 60 * 60 * 1000 &&
          !incompleteTeamCompare
        ) {
          setFetched(data);
          setFetchError(null);
          setFetchLoading(false);
          softHit = true;
        }
      }
    } catch {
      /* ignore */
    }
    let cancelled = false;
    if (!softHit) {
      setFetchLoading(true);
      setFetchError(null);
    }
    const params = new URLSearchParams({
      playerId: String(playerId),
      timeframe,
      compare,
      v: '6',
    });
    if (teamId != null && String(teamId).trim()) params.set('teamId', String(teamId));
    if (season != null && Number.isFinite(season)) params.set('season', String(season));

    fetch(`/api/soccer/af/player-profile?${params.toString()}`, { cache: 'default' })
      .then(async (r) => {
        const json = await r.json();
        if (!r.ok) throw new Error(json?.error || 'Failed to load profile');
        return json as SoccerProfilePayload;
      })
      .then((data) => {
        if (cancelled) return;
        setFetched(data);
        setFetchError(null);
        try {
          sessionStorage.setItem(softKey, JSON.stringify({ at: Date.now(), data }));
        } catch {
          /* ignore */
        }
      })
      .catch((e) => {
        if (cancelled || softHit) return;
        setFetchError(e instanceof Error ? e.message : 'Failed to load profile');
      })
      .finally(() => {
        if (!cancelled) setFetchLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hasDirectData, playerId, teamId, season, timeframe, compare, retryToken]);

  const onModeChange = useCallback((next: SoccerProfileMode) => {
    setMode((prev) => (prev === next ? prev : next));
  }, []);
  const onTimeframeChange = useCallback((next: SoccerProfileTimeframe) => {
    setTimeframe((prev) => (prev === next ? prev : next));
  }, []);
  const onCompareChange = useCallback((next: SoccerProfileCompare) => {
    setCompare((prev) => (prev === next ? prev : next));
  }, []);
  const onRetry = useCallback(() => setRetryToken((n) => n + 1), []);

  const loading = loadingProp ?? (hasDirectData ? false : fetchLoading);
  const firstLoad = loading && !fetched && !hasDirectData;
  const refreshing = loading && Boolean(fetched || hasDirectData);

  const player = playerProp ?? fetched?.player ?? null;
  const compareAvg = teamAvgProp ?? fetched?.compareAvg ?? fetched?.teamAvg ?? null;
  const scaleMax = fetched?.scaleMax ?? null;
  const displayName = playerName || fetched?.playerName || 'Player';
  const compareLabel =
    fetched?.compareLabel ?? (compare === 'position' ? 'Position average' : 'Team average');
  const compareShort = compare === 'position' ? 'Position' : 'Team';
  const compareAvgLabel = compare === 'position' ? 'Position Avg' : 'Team Avg';
  const sampleGames = fetched?.sampleGames ?? null;
  const compareCount = fetched?.compareCount ?? null;

  const axes = mode === 'attack' ? ATTACK_AXES : DEFENSE_AXES;
  const chartData = useMemo(
    () => buildChartRows(axes, player, compareAvg, scaleMax),
    [axes, player, compareAvg, scaleMax]
  );
  const empty = !loading && !fetchError && !hasAnyValue(player, axes);
  const insight = useMemo(
    () => (empty ? null : buildInsight(chartData, mode, timeframe, compareLabel)),
    [chartData, mode, timeframe, compareLabel, empty]
  );
  const muted = isDark ? 'text-white/55' : 'text-slate-500';

  // Animate once when chart data signature changes (metric / filters), not on hover.
  useEffect(() => {
    const sig = `${mode}|${timeframe}|${compare}|${chartData.map((r) => `${r.playerNorm},${r.teamNorm}`).join(';')}`;
    if (initialAnimRef.current) {
      initialAnimRef.current = false;
      dataSigRef.current = sig;
      return;
    }
    if (sig === dataSigRef.current) return;
    dataSigRef.current = sig;
    if (reduceMotion || empty || firstLoad) return;
    setAnimateOnce(true);
    const t = window.setTimeout(() => setAnimateOnce(false), 280);
    return () => clearTimeout(t);
  }, [mode, timeframe, compare, chartData, reduceMotion, empty, firstLoad]);

  const shouldAnimate = animateOnce && !reduceMotion;

  if (!playerId && !hasDirectData) return null;

  return (
    <div className={`relative w-full min-w-0 p-6 ${className}`}>
      {refreshing ? (
        <div className="absolute left-0 right-0 top-0 h-0.5 overflow-hidden rounded-t-lg bg-white/5" aria-hidden>
          <div className="h-full w-full animate-pulse bg-purple-500/70" />
        </div>
      ) : null}

      {/* Header */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
          <h3 className={`text-lg font-semibold leading-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>
            Player Profile
          </h3>
          <div className="w-full sm:w-auto sm:shrink-0">
            <SegmentedControl
              tabs={METRIC_TABS}
              value={mode}
              onChange={onModeChange}
              isDark={isDark}
              reduceMotion={reduceMotion}
              tier="primary"
              fullWidth={isMobile}
              ariaLabel="Metric"
            />
          </div>
        </div>

        <div className={`h-px w-full ${isDark ? 'bg-white/[0.08]' : 'bg-black/[0.08]'}`} />

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4">
          {isMobile ? (
            <>
              <SegmentedControl
                tabs={TIMEFRAME_TABS}
                value={timeframe}
                onChange={onTimeframeChange}
                isDark={isDark}
                reduceMotion={reduceMotion}
                tier="secondary"
                fullWidth
                ariaLabel="Time range"
              />
              <div className="flex flex-col gap-1.5">
                <span
                  className={`text-[11px] font-semibold uppercase tracking-[0.06em] ${muted}`}
                >
                  Compare to
                </span>
                <SegmentedControl
                  tabs={COMPARE_TABS}
                  value={compare}
                  onChange={onCompareChange}
                  isDark={isDark}
                  reduceMotion={reduceMotion}
                  tier="secondary"
                  fullWidth
                  ariaLabel="Comparison baseline"
                />
              </div>
            </>
          ) : (
            <>
              <SegmentedControl
                tabs={TIMEFRAME_TABS}
                value={timeframe}
                onChange={onTimeframeChange}
                isDark={isDark}
                reduceMotion={reduceMotion}
                tier="secondary"
                ariaLabel="Time range"
              />
              <div className="flex items-center gap-2">
                <span className={`text-[11px] font-semibold uppercase tracking-[0.06em] ${muted}`}>
                  Compare to
                </span>
                <SegmentedControl
                  tabs={COMPARE_TABS}
                  value={compare}
                  onChange={onCompareChange}
                  isDark={isDark}
                  reduceMotion={reduceMotion}
                  tier="secondary"
                  ariaLabel="Comparison baseline"
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Body */}
      <div className="mt-6">
        {firstLoad ? (
          <CardSkeleton isDark={isDark} />
        ) : fetchError && !fetched ? (
          <div className={`flex flex-col items-center justify-center gap-3 py-12 ${muted}`}>
            <p className="text-[14px]">{fetchError}</p>
            <button
              type="button"
              onClick={() => setRetryToken((n) => n + 1)}
              className="px-3 py-1.5 text-[12px] font-semibold rounded-full bg-purple-600 text-white hover:bg-purple-500"
            >
              Retry
            </button>
          </div>
        ) : empty ? (
          <EmptyState isDark={isDark} muted={muted} />
        ) : (
          <ProfileContent
            chartData={chartData}
            isDark={isDark}
            muted={muted}
            playerName={displayName}
            compareShort={compareShort}
            compareLabel={compareLabel}
            compareAvgLabel={compareAvgLabel}
            insight={insight}
            sampleGames={sampleGames}
            compareCount={compareCount}
            fetchError={fetchError}
            onRetry={onRetry}
            shouldAnimate={shouldAnimate}
            isMobile={isMobile}
            refreshing={refreshing}
          />
        )}
      </div>

    </div>
  );
}

export default SoccerPlayerProfileRadar;
