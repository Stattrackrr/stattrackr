'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { SoccerShotHeatMap, type SoccerHeatPoint } from '@/app/soccer/components/SoccerShotHeatMap';
import type {
  SoccerShotChartDefensePayload,
  SoccerShotChartPlayerPayload,
  SoccerShotChartPoint,
  SoccerShotZoneId,
  SoccerShotZoneStat,
} from '@/lib/soccer/xgstats/types';
import { soccerLeagueSupportsXgstats } from '@/lib/soccer/xgstats/leagues';
import {
  SOCCER_SHOT_ZONE_IDS,
  SOCCER_SHOT_ZONE_LABELS,
  XGSTATS_PITCH,
  isGoalOutcome,
  isSotOutcome,
} from '@/lib/soccer/xgstats/zones';

type SoccerShotChartProps = {
  isDark?: boolean;
  playerName?: string | null;
  playerTeam?: string | null;
  opponentTeam?: string | null;
  leagueId?: number | null;
  leagueName?: string | null;
  valuesLocked?: boolean;
};

type PitchView = 'shots' | 'sot' | 'goals' | 'oppDef';

type ZoneRank = SoccerShotZoneStat & {
  rank: number | null;
  teamsCompared: number;
  goalsPct?: number;
};

type BreakdownRow = {
  id: string;
  label: string;
  rankPills: { rank: number; label: string }[];
  rank: number;
  compared: number;
  ptsPerGame: string;
  valueUnit?: string;
  rateLabel: string;
};

const SCALE = 10;
const pitchWidth = XGSTATS_PITCH.width * SCALE; // 680
const pitchHeight = Math.round(XGSTATS_PITCH.chartDepth * SCALE); // 360 — attacking third
const centerX = pitchWidth / 2;
const { box, sixYard } = XGSTATS_PITCH;
const boxX = box.x * SCALE;
const boxY = box.y * SCALE;
const boxW = box.w * SCALE;
const boxH = box.h * SCALE;
const sixX = sixYard.x * SCALE;
const sixY = sixYard.y * SCALE;
const sixW = sixYard.w * SCALE;
const sixH = sixYard.h * SCALE;
const goalW = 7.32 * SCALE;
const goalX = (pitchWidth - goalW) / 2;

/** Penalty area with 6-yard notched out. */
const penaltyZonePath = [
  `M ${boxX} ${boxY}`,
  `L ${sixX} ${boxY}`,
  `L ${sixX} ${sixY + sixH}`,
  `L ${sixX + sixW} ${sixY + sixH}`,
  `L ${sixX + sixW} ${boxY}`,
  `L ${boxX + boxW} ${boxY}`,
  `L ${boxX + boxW} ${boxY + boxH}`,
  `L ${boxX} ${boxY + boxH}`,
  'Z',
].join(' ');

const EMPTY_ZONE_FILL = '#6b7280';
const EMPTY_LABEL_FILL = '#9ca3af';
/** Player self-rank scale across the 3 pitch zones. */
const SOCCER_ZONE_SELF_RANK_SCALE = 3;
/** Default league size for Opp Def colours (PL = 20). */
const SOCCER_LEAGUE_RANK_DEFAULT = 20;

const NO_HEAT_POINTS: SoccerHeatPoint[] = [];

const BREAKDOWN_GROUPS: ReadonlyArray<{
  id: SoccerShotZoneId;
  label: string;
  zones: readonly SoccerShotZoneId[];
}> = [
  { id: 'sixYard', label: '6-Yard Box', zones: ['sixYard'] },
  { id: 'penalty', label: 'Penalty Area', zones: ['penalty'] },
  { id: 'outside', label: 'Outside Box', zones: ['outside'] },
];

function getColorForDistribution(pct: number): string {
  if (pct >= 30) return '#10b981';
  if (pct >= 25) return '#22c55e';
  if (pct >= 10) return '#f97316';
  return '#ef4444';
}

/** League Opp Def colours — #1 = toughest (fewest shots allowed). Bands scale with league size. */
function getColorForRank(rank: number, teamsCompared = SOCCER_LEAGUE_RANK_DEFAULT): string {
  if (rank <= 0) return '#6b7280';
  const n = Math.max(teamsCompared, 1);
  const elite = Math.max(1, Math.ceil(n * 0.2));
  const good = Math.max(elite + 1, Math.ceil(n * 0.4));
  const avg = Math.max(good + 1, Math.ceil(n * 0.7));
  if (rank <= elite) return '#ef4444';
  if (rank <= good) return '#f97316';
  if (rank <= avg) return '#fbbf24';
  return '#10b981';
}

function defenseRankLegendBands(teamsCompared: number): Array<{ color: string; label: string }> {
  const n = Math.max(teamsCompared || SOCCER_LEAGUE_RANK_DEFAULT, 1);
  const elite = Math.max(1, Math.ceil(n * 0.2));
  const good = Math.max(elite + 1, Math.ceil(n * 0.4));
  const avg = Math.max(good + 1, Math.ceil(n * 0.7));
  return [
    { color: '#ef4444', label: `#1-${elite} (Elite)` },
    { color: '#f97316', label: `#${elite + 1}-${good} (Good)` },
    { color: '#fbbf24', label: `#${good + 1}-${avg} (Avg)` },
    { color: '#10b981', label: `#${avg + 1}-${n} (Weak)` },
  ];
}

function getColorForScoringRank(rank: number): string {
  if (rank <= 1) return '#10b981';
  if (rank <= 2) return '#fbbf24';
  if (rank <= 3) return '#f97316';
  return '#ef4444';
}

function defenseRankPillStyle(
  rank: number,
  teamsCompared = SOCCER_LEAGUE_RANK_DEFAULT
): { backgroundColor: string; color: string } {
  return { backgroundColor: getColorForRank(rank, teamsCompared), color: '#fff' };
}

function scoringRankPillStyle(rank: number): { backgroundColor: string; color: string } {
  return { backgroundColor: getColorForScoringRank(rank), color: '#fff' };
}

/** Most volume = #1 (green for scoring), least = #5. */
function selfRanksToScale(volumes: number[], scale: number): number[] {
  const n = volumes.length;
  const out = new Array<number>(n).fill(0);
  const scored = volumes
    .map((v, i) => ({ v, i }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v);
  const counted = scored.length;
  if (counted === 0) return out;
  let pos = 0;
  while (pos < scored.length) {
    let end = pos;
    while (end + 1 < scored.length && scored[end + 1]!.v === scored[pos]!.v) end += 1;
    const rank =
      counted === 1 ? 1 : Math.round(1 + (pos / (counted - 1)) * (scale - 1));
    for (let k = pos; k <= end; k += 1) out[scored[k]!.i] = Math.min(scale, Math.max(1, rank));
    pos = end + 1;
  }
  return out;
}

/** Fewest allowed = #1 toughest (red); most allowed = softest. */
function defenseRanksFromVolumes(volumes: number[], scale: number): number[] {
  const n = volumes.length;
  const out = new Array<number>(n).fill(0);
  const scored = volumes
    .map((v, i) => ({ v, i }))
    .filter((x) => x.v > 0)
    .sort((a, b) => a.v - b.v);
  const counted = scored.length;
  if (counted === 0) return out;
  let pos = 0;
  while (pos < scored.length) {
    let end = pos;
    while (end + 1 < scored.length && scored[end + 1]!.v === scored[pos]!.v) end += 1;
    const rank =
      counted === 1 ? 1 : Math.round(1 + (pos / (counted - 1)) * (scale - 1));
    for (let k = pos; k <= end; k += 1) out[scored[k]!.i] = Math.min(scale, Math.max(1, rank));
    pos = end + 1;
  }
  return out;
}

function emptyZoneStat(zone: SoccerShotZoneId): SoccerShotZoneStat {
  return {
    zone,
    label: SOCCER_SHOT_ZONE_LABELS[zone],
    attempts: 0,
    sot: 0,
    goals: 0,
    xgSum: 0,
    share: 0,
  };
}

function zoneLookup(zones: SoccerShotZoneStat[] | undefined): Record<SoccerShotZoneId, SoccerShotZoneStat> {
  const out = {} as Record<SoccerShotZoneId, SoccerShotZoneStat>;
  for (const id of SOCCER_SHOT_ZONE_IDS) {
    out[id] = zones?.find((z) => z.zone === id) || emptyZoneStat(id);
  }
  return out;
}

function redactBreakdownRows(rows: BreakdownRow[]): BreakdownRow[] {
  return rows.map((row) => ({
    ...row,
    ptsPerGame: 'TBD',
    rateLabel: 'TBD',
    rankPills: row.rankPills.map((pill) => ({ ...pill, label: 'TBD' })),
  }));
}

function CourtLabel({
  x,
  y,
  fontSize,
  value,
  empty,
  subValue,
}: {
  x: number;
  y: number;
  fontSize: number;
  value: string;
  empty: boolean;
  subValue?: string | null;
}) {
  const showSub = Boolean(subValue && !empty && value !== 'TBD' && value !== '-');
  const mainFill = value === 'TBD' || !empty ? '#fff' : EMPTY_LABEL_FILL;
  return (
    <g>
      <text
        x={x}
        y={showSub ? y - fontSize * 0.22 : y}
        textAnchor="middle"
        fill={mainFill}
        fontSize={fontSize}
        fontWeight="bold"
        stroke={empty ? 'none' : '#000'}
        strokeWidth={empty ? 0 : 0.5}
      >
        {value === 'TBD' ? 'TBD' : empty ? '-' : value}
      </text>
      {showSub ? (
        <text
          x={x}
          y={y + fontSize * 0.55}
          textAnchor="middle"
          fill="#fff"
          fontSize={Math.max(11, Math.round(fontSize * 0.42))}
          fontWeight="700"
          stroke="#000"
          strokeWidth={0.4}
        >
          {subValue}
        </text>
      ) : null}
    </g>
  );
}

function RateChips({ label, isDark }: { label: string; isDark: boolean }) {
  if (!label || label === '—') return null;
  const parts = label
    .split(' · ')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {parts.map((part) => {
        const match = part.match(/^(\S+)\s+(.+)$/);
        const value = match?.[1] || part;
        const unit = match?.[2] || '';
        return (
          <span
            key={part}
            className={`inline-flex items-baseline gap-0.5 rounded-md px-1.5 py-0.5 tabular-nums ${
              isDark ? 'bg-white/10' : 'bg-gray-200/90'
            }`}
          >
            <span
              className={`text-[11px] font-bold leading-none ${
                value === '—' || value === '-'
                  ? 'text-gray-400 dark:text-gray-500'
                  : isDark
                    ? 'text-white'
                    : 'text-gray-900'
              }`}
            >
              {value}
            </span>
            {unit ? (
              <span
                className={`text-[9px] font-semibold leading-none ${
                  isDark ? 'text-gray-300' : 'text-gray-600'
                }`}
              >
                {unit}
              </span>
            ) : null}
          </span>
        );
      })}
    </div>
  );
}

function AnalysisAccordion({
  title,
  open,
  onToggle,
  isDark,
  loading,
  rows,
  invert,
  valuesLocked = false,
  teamsCompared = SOCCER_LEAGUE_RANK_DEFAULT,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  isDark: boolean;
  loading: boolean;
  rows: BreakdownRow[];
  invert: boolean;
  valuesLocked?: boolean;
  teamsCompared?: number;
}) {
  return (
    <div className="w-full">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
          open
            ? 'bg-purple-600 text-white border-purple-600'
            : isDark
              ? 'bg-[#0a1929] text-gray-100 border-gray-600 hover:bg-gray-800'
              : 'bg-gray-100 text-gray-800 border-gray-200 hover:bg-gray-200'
        }`}
      >
        <span>{title}</span>
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform ${
            open ? 'rotate-180' : isDark ? 'text-gray-300' : 'text-gray-500'
          }`}
        />
      </button>
      <div
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out ${
          open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="overflow-hidden">
          {loading ? (
            <div className="mt-1 h-28 rounded-xl bg-gray-100 dark:bg-white/5 animate-pulse" />
          ) : (
            <div className="mt-1.5 space-y-1.5 pb-0.5">
              {rows.map((row) => {
                const rank = row.rank > 0 ? row.rank : 0;
                const compared =
                  row.compared > 0
                    ? row.compared
                    : invert
                      ? 0
                      : teamsCompared || SOCCER_LEAGUE_RANK_DEFAULT;
                const barPct = valuesLocked
                  ? 42
                  : rank > 0 && compared > 0
                    ? invert
                      ? ((compared - rank + 1) / compared) * 100
                      : (rank / compared) * 100
                    : 0;
                const barColor = valuesLocked
                  ? '#6b7280'
                  : rank > 0
                    ? invert
                      ? getColorForScoringRank(rank)
                      : getColorForRank(rank, compared)
                    : '#6b7280';
                const isEmpty = row.ptsPerGame === '—' && row.rank <= 0;
                return (
                  <div
                    key={row.id}
                    className="rounded-xl border border-gray-200/80 bg-gray-50/80 px-2.5 py-2 dark:border-gray-700/60 dark:bg-white/[0.03]"
                  >
                    <div className={`flex items-start justify-between gap-2 ${isEmpty ? '' : 'mb-1'}`}>
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                          {row.label}
                        </div>
                        {isEmpty ? (
                          <div className="mt-0.5 text-lg font-bold leading-none text-gray-400 dark:text-gray-500">
                            -
                          </div>
                        ) : (
                          <div className="mt-0.5 flex items-baseline gap-1">
                            <span className="text-lg font-bold tabular-nums leading-none text-gray-900 dark:text-white">
                              {row.ptsPerGame}
                            </span>
                            <span className="text-[10px] font-semibold text-gray-500 dark:text-gray-400">
                              {row.valueUnit || 'shots'}
                            </span>
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-wrap justify-end gap-1">
                        {isEmpty ? (
                          <span className="text-sm font-bold leading-none text-gray-400 dark:text-gray-500">
                            -
                          </span>
                        ) : (
                          row.rankPills.map((pill, pillIndex) => (
                            <span
                              key={`${row.id}-${pillIndex}`}
                              className="rounded-md px-1.5 py-0.5 text-[9px] font-bold tabular-nums"
                              style={
                                valuesLocked
                                  ? { backgroundColor: 'rgba(107,114,128,0.15)', color: '#6b7280' }
                                  : invert
                                    ? scoringRankPillStyle(pill.rank)
                                    : defenseRankPillStyle(pill.rank, compared)
                              }
                            >
                              {pill.label}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                    {isEmpty ? null : (
                      <>
                        <div className="relative mb-1.5 h-1.5 overflow-hidden rounded-full bg-gray-200/80 dark:bg-gray-800">
                          <div
                            className="absolute inset-y-0 left-0 rounded-full"
                            style={{ width: `${barPct}%`, backgroundColor: barColor }}
                          />
                        </div>
                        {row.rateLabel !== '—' ? (
                          <RateChips label={row.rateLabel} isDark={isDark} />
                        ) : null}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const VIEW_ACTIVE_CLASS: Record<PitchView, string> = {
  shots: 'bg-blue-600 text-white shadow-sm',
  sot: 'bg-sky-600 text-white shadow-sm',
  goals: 'bg-green-600 text-white shadow-sm',
  oppDef: 'bg-purple-600 text-white shadow-sm',
};

function ViewGroup({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={`flex gap-1 rounded-xl border border-gray-200 bg-gray-50 p-1 dark:border-gray-700/70 dark:bg-[#071321] ${className ?? ''}`}
    >
      {children}
    </div>
  );
}

function ViewButton({
  view,
  active,
  onSelect,
  title,
  disabled,
  children,
}: {
  view: PitchView;
  active: boolean;
  onSelect: (view: PitchView) => void;
  title?: string;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-pressed={active}
      disabled={disabled}
      onClick={() => onSelect(view)}
      className={`flex-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
        active
          ? VIEW_ACTIVE_CLASS[view]
          : disabled
            ? 'cursor-not-allowed text-gray-400 dark:text-gray-600'
            : 'text-gray-600 hover:bg-white hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/5 dark:hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

function FlameIcon() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="currentColor" aria-hidden>
      <path d="M8.6 1c.3 2.2-.9 3.4-2 4.6C5.5 6.8 4.5 8 4.5 9.9 4.5 12.7 6.1 15 8.4 15c2.4 0 3.9-2 3.9-4.6 0-1.5-.6-2.8-1.4-3.7-.1 1-.6 1.8-1.4 2.2.4-2.8-.4-5.6-.9-7.9Z" />
    </svg>
  );
}

function HeatToggle({
  heat,
  disabled,
  onChange,
}: {
  heat: boolean;
  disabled: boolean;
  onChange: (heat: boolean) => void;
}) {
  const on = heat && !disabled;
  const option = (value: boolean, label: string, icon?: React.ReactNode) => (
    <button
      type="button"
      role="radio"
      aria-checked={on === value}
      disabled={disabled}
      onClick={() => onChange(value)}
      className={`relative z-10 flex w-[70px] items-center justify-center gap-1 rounded-full py-1.5 text-[11px] font-semibold transition-colors ${
        on === value
          ? value
            ? 'text-white'
            : 'text-gray-900 dark:text-white'
          : 'text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
      } ${disabled ? 'cursor-not-allowed' : ''}`}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div
      role="radiogroup"
      aria-label="Chart style"
      title={disabled ? 'Heat view is available on Shots, SoT and Goals' : undefined}
      className={`relative ml-auto inline-flex shrink-0 rounded-full border border-gray-200 bg-gray-100 p-0.5 transition-opacity dark:border-gray-700/70 dark:bg-[#071321] ${
        disabled ? 'opacity-40' : ''
      }`}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0.5 left-0.5 w-[70px] rounded-full shadow transition-all duration-300 ease-out ${
          on
            ? 'translate-x-[70px] bg-gradient-to-r from-orange-500 to-rose-500 shadow-orange-500/30'
            : 'translate-x-0 bg-white dark:bg-[#1c2f4a]'
        }`}
      />
      {option(false, 'Standard')}
      {option(true, 'Heat', <FlameIcon />)}
    </div>
  );
}

function filterPointsForView(
  points: SoccerShotChartPoint[],
  view: PitchView
): SoccerShotChartPoint[] {
  if (view === 'goals') return points.filter((p) => isGoalOutcome(p.outcome));
  if (view === 'sot') return points.filter((p) => isSotOutcome(p.outcome));
  return points;
}

function volumeForView(zone: SoccerShotZoneStat, view: PitchView): number {
  if (view === 'goals') return zone.goals;
  if (view === 'sot') return zone.sot;
  return zone.attempts;
}

export function SoccerShotChart({
  isDark = true,
  playerName,
  playerTeam,
  opponentTeam,
  leagueId,
  leagueName,
  valuesLocked = false,
}: SoccerShotChartProps) {
  const [showTooltip, setShowTooltip] = useState(false);
  const [activeView, setActiveView] = useState<PitchView>('shots');
  const [heatView, setHeatView] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playerData, setPlayerData] = useState<SoccerShotChartPlayerPayload | null>(null);
  const [defenseData, setDefenseData] = useState<SoccerShotChartDefensePayload | null>(null);
  const [defenseLoading, setDefenseLoading] = useState(false);
  const [analysisOpen, setAnalysisOpen] = useState(false);

  const showOppDef = activeView === 'oppDef';
  const playerOutcomeView: PitchView =
    activeView === 'oppDef' ? 'shots' : activeView;

  const seasonLabel = useMemo(() => {
    const seasons = showOppDef ? defenseData?.seasons : playerData?.seasons;
    if (seasons?.length) return seasons.slice(0, 3).join(' + ');
    return '';
  }, [showOppDef, defenseData, playerData]);

  const clipId = `soccerPitch-${useId().replace(/:/g, '')}`;
  const hasOpponent = Boolean(opponentTeam && opponentTeam !== 'N/A');
  const selectView = (view: PitchView) => setActiveView(view);

  useEffect(() => {
    if (hasOpponent) return;
    if (activeView === 'oppDef') setActiveView('shots');
  }, [hasOpponent, activeView]);

  const canShowHeat = !showOppDef;
  const showHeat = heatView && canShowHeat;

  useEffect(() => {
    if (!playerName) {
      setPlayerData(null);
      setError(null);
      setLoading(false);
      return;
    }
    // Soft key is player+team only — leagueId often arrives a tick later and must
    // not wipe a painted chart / flash skeleton (then hide) on the remount.
    const softKey = `soccerShotChart:v2:${playerName}|${playerTeam || ''}`;
    const softTtlMs = 6 * 60 * 60 * 1000;
    const readSoft = (): SoccerShotChartPlayerPayload | null => {
      try {
        const raw = sessionStorage.getItem(softKey);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { at?: number; data?: SoccerShotChartPlayerPayload };
        if (
          parsed?.data &&
          parsed.at != null &&
          Date.now() - Number(parsed.at) < softTtlMs &&
          Number(parsed.data.shotCount || 0) > 0
        ) {
          return parsed.data;
        }
      } catch {
        /* ignore */
      }
      return null;
    };
    const writeSoft = (data: SoccerShotChartPlayerPayload) => {
      if (!data?.shotCount) return;
      try {
        sessionStorage.setItem(softKey, JSON.stringify({ at: Date.now(), data }));
      } catch {
        /* ignore */
      }
    };

    const soft = readSoft();
    let softHit = false;
    if (soft) {
      setPlayerData(soft);
      setError(null);
      setLoading(false);
      softHit = true;
    }

    let cancelled = false;
    (async () => {
      if (!softHit) {
        setLoading(true);
        setError(null);
        // Keep prior paint for same player while leagueId catches up; only clear
        // when switching to a different player with no soft-paint.
        setPlayerData((prev) =>
          prev && String(prev.playerName || '').trim() === String(playerName).trim() && prev.shotCount > 0
            ? prev
            : null
        );
      }
      try {
        const params = new URLSearchParams({ mode: 'player', playerName });
        if (playerTeam) params.set('team', playerTeam);
        if (leagueId != null) params.set('leagueId', String(leagueId));
        if (leagueName) params.set('leagueName', leagueName);
        const res = await fetch(`/api/soccer/shot-chart?${params.toString()}`, { cache: 'default' });
        const json = (await res.json()) as SoccerShotChartPlayerPayload & { error?: string };
        if (cancelled) return;
        if (!res.ok) {
          if (!softHit) {
            setError("Couldn't load shot chart. Try again.");
            setPlayerData((prev) => (prev?.shotCount ? prev : null));
          }
          return;
        }
        if (!json?.success || json.empty || !json.shotCount) {
          // Never wipe a good soft-paint / in-flight paint with an empty miss
          // (common while leagueId is still resolving or xgstats name miss).
          setError(null);
          setPlayerData((prev) => {
            if (prev && prev.shotCount > 0) return prev;
            return {
              success: true,
              mode: 'player',
              playerName,
              teamName: playerTeam || null,
              leagueSlug: json?.leagueSlug ?? null,
              xgstatsPlayerId: json?.xgstatsPlayerId ?? null,
              xgstatsUrl: json?.xgstatsUrl ?? null,
              shotCount: 0,
              points: [],
              zones: Array.isArray(json?.zones) ? json.zones : [],
              seasons: Array.isArray(json?.seasons) ? json.seasons : [],
              empty: true,
              message: json?.message,
            };
          });
          return;
        }
        setPlayerData(json);
        writeSoft(json);
      } catch {
        if (!cancelled && !softHit) {
          setError("Couldn't load shot chart. Try again.");
          setPlayerData((prev) => (prev?.shotCount ? prev : null));
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [playerName, playerTeam, leagueId, leagueName]);

  useEffect(() => {
    if (!opponentTeam || opponentTeam === 'N/A') {
      setDefenseData(null);
      return;
    }
    let cancelled = false;
    (async () => {
      setDefenseLoading(true);
      try {
        const params = new URLSearchParams({ mode: 'defense', team: opponentTeam });
        if (leagueId != null) params.set('leagueId', String(leagueId));
        if (leagueName) params.set('leagueName', leagueName);
        const res = await fetch(`/api/soccer/shot-chart?${params.toString()}`, { cache: 'default' });
        const json = (await res.json()) as SoccerShotChartDefensePayload;
        if (cancelled) return;
        if (!res.ok || !json?.success) {
          setDefenseData(null);
          return;
        }
        setDefenseData(json);
      } catch {
        if (!cancelled) setDefenseData(null);
      } finally {
        if (!cancelled) setDefenseLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [opponentTeam, leagueId, leagueName]);

  const z = useMemo(() => zoneLookup(playerData?.zones), [playerData]);
  const defenseZones = useMemo(() => zoneLookup(defenseData?.zones), [defenseData]);

  const distByZone = useMemo(() => {
    const source = z;
    const total = SOCCER_SHOT_ZONE_IDS.reduce(
      (s, id) => s + volumeForView(source[id], playerOutcomeView),
      0
    );
    const out = {} as Record<SoccerShotZoneId, number>;
    for (const id of SOCCER_SHOT_ZONE_IDS) {
      out[id] = total > 0 ? (volumeForView(source[id], playerOutcomeView) / total) * 100 : 0;
    }
    return out;
  }, [z, playerOutcomeView]);

  const defenseDistByZone = useMemo(() => {
    const total = SOCCER_SHOT_ZONE_IDS.reduce((s, id) => s + defenseZones[id].attempts, 0);
    const out = {} as Record<SoccerShotZoneId, number>;
    for (const id of SOCCER_SHOT_ZONE_IDS) {
      out[id] = total > 0 ? (defenseZones[id].attempts / total) * 100 : 0;
    }
    return out;
  }, [defenseZones]);

  const playerSelfRanks = useMemo(() => {
    const vols = SOCCER_SHOT_ZONE_IDS.map((id) => volumeForView(z[id], playerOutcomeView));
    const ranks = selfRanksToScale(vols, SOCCER_ZONE_SELF_RANK_SCALE);
    const map = {} as Partial<Record<SoccerShotZoneId, ZoneRank>>;
    SOCCER_SHOT_ZONE_IDS.forEach((id, i) => {
      map[id] = {
        ...z[id],
        rank: ranks[i] || null,
        teamsCompared: SOCCER_ZONE_SELF_RANK_SCALE,
        goalsPct: z[id].attempts > 0 ? (z[id].goals / z[id].attempts) * 100 : 0,
      };
    });
    return map;
  }, [z, playerOutcomeView]);

  const defenseRanks = useMemo(() => {
    const map = {} as Partial<Record<SoccerShotZoneId, ZoneRank>>;
    for (const row of defenseData?.ranks || []) {
      map[row.zone] = {
        ...defenseZones[row.zone],
        ...row,
        rank: row.rank,
        teamsCompared: row.teamsCompared,
        goalsPct: row.goalsPct,
      };
    }
    // Fallback if API ranks missing (old cache): self-rank zones only.
    if (!Object.keys(map).length) {
      const vols = SOCCER_SHOT_ZONE_IDS.map((id) => defenseZones[id].attempts);
      const ranks = defenseRanksFromVolumes(vols, SOCCER_ZONE_SELF_RANK_SCALE);
      SOCCER_SHOT_ZONE_IDS.forEach((id, i) => {
        map[id] = {
          ...defenseZones[id],
          rank: ranks[i] || null,
          teamsCompared: SOCCER_ZONE_SELF_RANK_SCALE,
          goalsPct:
            defenseZones[id].attempts > 0
              ? (defenseZones[id].goals / defenseZones[id].attempts) * 100
              : 0,
        };
      });
    }
    return map;
  }, [defenseData, defenseZones]);

  const leagueTeamsCompared = Math.max(
    1,
    Number(defenseData?.teamsCompared || SOCCER_LEAGUE_RANK_DEFAULT)
  );
  const rankMap = showOppDef ? defenseRanks : playerSelfRanks;
  const showRankView = showOppDef;
  const canShowPlayerBreakdown = Boolean(playerName);
  const canShowBreakdown = Boolean(opponentTeam && opponentTeam !== 'N/A');

  const heatPoints = useMemo(() => {
    const pts = filterPointsForView(playerData?.points || [], playerOutcomeView);
    return pts.map((p) => [p.x, p.y] as SoccerHeatPoint);
  }, [playerData, playerOutcomeView]);

  const zoneHasVolume = (zone: SoccerShotZoneId) =>
    showOppDef
      ? defenseZones[zone].attempts > 0
      : volumeForView(z[zone], playerOutcomeView) > 0;

  const distLabel = (zone: SoccerShotZoneId) => {
    if (valuesLocked) return 'TBD';
    if (!zoneHasVolume(zone)) return '-';
    const val = showOppDef ? defenseDistByZone[zone] : distByZone[zone];
    return `${(Number.isFinite(val) ? val : 0).toFixed(0)}%`;
  };

  const rankLabel = (zone: SoccerShotZoneId) => {
    if (valuesLocked) return 'TBD';
    const r = rankMap[zone]?.rank;
    return r != null && r > 0 ? `#${r}` : '-';
  };

  const rankEmpty = (zone: SoccerShotZoneId) => {
    const r = rankMap[zone]?.rank;
    return r == null || r <= 0;
  };

  const fillDist = (zone: SoccerShotZoneId) => {
    if (valuesLocked) return EMPTY_ZONE_FILL;
    const pct = showOppDef ? defenseDistByZone[zone] : distByZone[zone];
    return zoneHasVolume(zone) ? getColorForDistribution(pct || 0) : EMPTY_ZONE_FILL;
  };

  const fillRank = (zone: SoccerShotZoneId) => {
    if (valuesLocked) return EMPTY_ZONE_FILL;
    const r = rankMap[zone];
    if (r?.rank == null || r.rank <= 0) return EMPTY_ZONE_FILL;
    return getColorForRank(r.rank, r.teamsCompared || leagueTeamsCompared);
  };

  const playerBreakdownRows = useMemo((): BreakdownRow[] => {
    return BREAKDOWN_GROUPS.map((group) => {
      let attempts = 0;
      let sot = 0;
      let goals = 0;
      let xgSum = 0;
      const ranks: number[] = [];
      for (const zone of group.zones) {
        attempts += z[zone].attempts;
        sot += z[zone].sot;
        goals += z[zone].goals;
        xgSum += z[zone].xgSum;
        const rank = playerSelfRanks[zone]?.rank;
        if (rank != null && rank > 0) ranks.push(rank);
      }
      const volume = volumeForView(
        { attempts, sot, goals, xgSum, share: 0, zone: group.id, label: group.label },
        playerOutcomeView
      );
      const empty = volume <= 0 && ranks.length === 0;
      const shareTotal = SOCCER_SHOT_ZONE_IDS.reduce(
        (s, id) => s + volumeForView(z[id], playerOutcomeView),
        0
      );
      const share = shareTotal > 0 ? (volume / shareTotal) * 100 : 0;
      const unit =
        playerOutcomeView === 'goals' ? 'goals' : playerOutcomeView === 'sot' ? 'SoT' : 'shots';
      return {
        id: group.id,
        label: group.label,
        rankPills: ranks.length ? [{ rank: ranks[0]!, label: `#${ranks[0]}` }] : [],
        rank: ranks.length ? Math.min(...ranks) : 0,
        compared: SOCCER_ZONE_SELF_RANK_SCALE,
        ptsPerGame: empty ? '—' : String(volume),
        valueUnit: unit,
        rateLabel: empty
          ? '—'
          : `${share.toFixed(0)}% share · ${xgSum.toFixed(1)} xG · ${sot} SoT · ${goals} G`,
      };
    });
  }, [z, playerSelfRanks, playerOutcomeView]);

  const breakdownRows = useMemo((): BreakdownRow[] => {
    return BREAKDOWN_GROUPS.map((group) => {
      let attempts = 0;
      let sot = 0;
      let goals = 0;
      let xgSum = 0;
      let compared = leagueTeamsCompared;
      const ranks: number[] = [];
      for (const zone of group.zones) {
        attempts += defenseZones[zone].attempts;
        sot += defenseZones[zone].sot;
        goals += defenseZones[zone].goals;
        xgSum += defenseZones[zone].xgSum;
        const rank = defenseRanks[zone]?.rank;
        if (defenseRanks[zone]?.teamsCompared) compared = defenseRanks[zone]!.teamsCompared;
        if (rank != null && rank > 0) ranks.push(rank);
      }
      const empty = attempts <= 0 && ranks.length === 0;
      const shareTotal = SOCCER_SHOT_ZONE_IDS.reduce((s, id) => s + defenseZones[id].attempts, 0);
      const share = shareTotal > 0 ? (attempts / shareTotal) * 100 : 0;
      const goalsPct = attempts > 0 ? (goals / attempts) * 100 : 0;
      const best = ranks.length ? Math.min(...ranks) : 0;
      return {
        id: group.id,
        label: group.label,
        rankPills: best > 0 ? [{ rank: best, label: `#${best}` }] : [],
        rank: best,
        compared,
        ptsPerGame: empty ? '—' : String(attempts),
        valueUnit: 'allowed',
        rateLabel: empty
          ? '—'
          : `${share.toFixed(0)}% · ${goalsPct.toFixed(0)}% goals · ${sot} SoT · ${xgSum.toFixed(1)} xG`,
      };
    });
  }, [defenseZones, defenseRanks, leagueTeamsCompared]);

  const hasShots = Boolean(playerData && playerData.shotCount > 0);
  // Keep shell + skeleton while league resolves or the first fetch is in flight.
  const showSkeleton =
    Boolean(playerName) &&
    !hasShots &&
    !error &&
    (leagueId == null || loading || playerData === null);
  const showEmpty =
    Boolean(playerName) &&
    leagueId != null &&
    !loading &&
    !error &&
    playerData != null &&
    playerData.shotCount <= 0;

  const pitchSvg = (pulse?: boolean) => (
    <svg
      viewBox={`0 0 ${pitchWidth} ${pitchHeight}`}
      className="w-full"
      style={{ height: 'auto', width: '100%' }}
      preserveAspectRatio="xMidYMid meet"
    >
      <defs>
        <clipPath id={pulse ? `${clipId}-skel` : clipId}>
          <rect x="0" y="0" width={pitchWidth} height={pitchHeight} rx="15" ry="15" />
        </clipPath>
      </defs>
      <rect
        x="0"
        y="0"
        width={pitchWidth}
        height={pitchHeight}
        rx="15"
        ry="15"
        fill={isDark ? '#1e293b' : '#d4a574'}
      />
      <g clipPath={`url(#${pulse ? `${clipId}-skel` : clipId})`}>
        <g style={{ shapeRendering: 'crispEdges' }}>
          <rect
            x={0}
            y={0}
            width={pitchWidth}
            height={pitchHeight}
            fill={pulse ? '#d1d5db' : showRankView ? fillRank('outside') : fillDist('outside')}
            className={pulse ? 'dark:fill-gray-700 animate-pulse' : undefined}
            opacity={pulse ? 0.6 : 1}
          />
          <path
            d={penaltyZonePath}
            fill={pulse ? '#d1d5db' : showRankView ? fillRank('penalty') : fillDist('penalty')}
            className={pulse ? 'dark:fill-gray-700 animate-pulse' : undefined}
            opacity={pulse ? 0.6 : 1}
            stroke="none"
          />
          <rect
            x={sixX}
            y={sixY}
            width={sixW}
            height={sixH}
            fill={pulse ? '#d1d5db' : showRankView ? fillRank('sixYard') : fillDist('sixYard')}
            className={pulse ? 'dark:fill-gray-700 animate-pulse' : undefined}
            opacity={pulse ? 0.6 : 1}
          />
        </g>

        {/* Pitch markings on top (NBA-style black strokes) */}
        <rect
          x="0"
          y="0"
          width={pitchWidth}
          height={pitchHeight}
          rx="15"
          ry="15"
          fill="none"
          stroke="#000"
          strokeWidth="3"
        />
        <rect x={boxX} y={boxY} width={boxW} height={boxH} fill="none" stroke="#000" strokeWidth="3" />
        <rect x={sixX} y={sixY} width={sixW} height={sixH} fill="none" stroke="#000" strokeWidth="3" />
        <circle cx={34 * SCALE} cy={11 * SCALE} r={3.5} fill="#000" />
        <path
          d={`M ${27 * SCALE} ${16.5 * SCALE} A ${9.15 * SCALE} ${9.15 * SCALE} 0 0 0 ${41 * SCALE} ${16.5 * SCALE}`}
          fill="none"
          stroke="#000"
          strokeWidth="3"
        />
        <rect x={goalX} y={-0.9 * SCALE} width={goalW} height={0.9 * SCALE} fill="none" stroke="#000" strokeWidth="3" />

        {!pulse &&
          (showRankView ? (
            <>
              <CourtLabel
                x={centerX}
                y={sixH * 0.65}
                fontSize={26}
                value={rankLabel('sixYard')}
                empty={rankEmpty('sixYard')}
              />
              <CourtLabel
                x={centerX}
                y={sixH + (boxH - sixH) * 0.55}
                fontSize={30}
                value={rankLabel('penalty')}
                empty={rankEmpty('penalty')}
              />
              <CourtLabel
                x={centerX}
                y={boxH + (pitchHeight - boxH) * 0.45}
                fontSize={32}
                value={rankLabel('outside')}
                empty={rankEmpty('outside')}
              />
            </>
          ) : (
            <>
              <CourtLabel
                x={centerX}
                y={sixH * 0.65}
                fontSize={26}
                value={distLabel('sixYard')}
                empty={!zoneHasVolume('sixYard')}
              />
              <CourtLabel
                x={centerX}
                y={sixH + (boxH - sixH) * 0.55}
                fontSize={30}
                value={distLabel('penalty')}
                empty={!zoneHasVolume('penalty')}
              />
              <CourtLabel
                x={centerX}
                y={boxH + (pitchHeight - boxH) * 0.45}
                fontSize={32}
                value={distLabel('outside')}
                empty={!zoneHasVolume('outside')}
              />
            </>
          ))}
      </g>
    </svg>
  );

  const renderSkeleton = () => (
    <>
      <div className="flex items-center justify-between w-full">
        <div className="flex items-center gap-2 relative">
          <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Pitch Breakdown</h2>
          <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">{seasonLabel}</span>
          <div className="h-5 w-5 rounded-full bg-gray-200 dark:bg-gray-700 animate-pulse" />
        </div>
        <div className="h-8 w-[148px] rounded-full bg-gray-200 dark:bg-gray-700 animate-pulse" />
      </div>
      <div className="h-9 w-full max-w-md rounded-xl bg-gray-200 dark:bg-gray-700 animate-pulse" />
      {pitchSvg(true)}
    </>
  );

  const renderMessage = (message: string, isError = false) => (
    <>
      <div className="flex items-center gap-2">
        <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Pitch Breakdown</h2>
        <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">{seasonLabel}</span>
      </div>
      <p
        className={`text-sm ${
          isError
            ? 'text-red-500 dark:text-red-400'
            : isDark
              ? 'text-gray-400'
              : 'text-gray-500'
        }`}
      >
        {message}
      </p>
    </>
  );

  // No player / unsupported league → drop the card. While loading, keep the shell + skeleton
  // so the layout doesn't pop in after the fetch. Confirmed empty (no xgstats coverage) hides.
  if (!playerName) return null;
  if (leagueId != null && !soccerLeagueSupportsXgstats(leagueId)) return null;
  if (showEmpty) return null;

  return (
    <div className="w-full flex flex-col bg-white dark:bg-[#0a1929] rounded-lg shadow-sm p-4 gap-3 border border-gray-200 dark:border-gray-700">
      {showSkeleton ? (
        renderSkeleton()
      ) : error && !hasShots ? (
        renderMessage(error, true)
      ) : (
        <>
          <div className="flex items-center justify-between w-full gap-2 flex-wrap">
            <div className="flex items-center gap-2 relative">
              <h2 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Pitch Breakdown</h2>
              <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">{seasonLabel}</span>
              <button
                type="button"
                onMouseEnter={() => setShowTooltip(true)}
                onMouseLeave={() => setShowTooltip(false)}
                className="w-5 h-5 rounded-full text-xs font-bold flex items-center justify-center bg-gray-300 dark:bg-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-400 dark:hover:bg-gray-500 transition-colors"
              >
                ?
              </button>
              {showTooltip && (
                <div className="absolute z-50 left-0 top-8 w-64 px-3 py-2 text-xs leading-relaxed rounded border shadow-lg bg-white dark:bg-[#0a1929] border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100">
                  <strong>Pitch Breakdown Views</strong>
                  <br />
                  Shot maps by pitch zone
                  {seasonLabel ? ` (${seasonLabel})` : ''}.
                  <br />
                  Zones: <strong>6-yard</strong>, <strong>penalty area</strong>,{' '}
                  <strong>outside box</strong>.
                  <br />
                  <span className="text-blue-600 dark:text-blue-400">Shots</span> - all shot share by
                  zone
                  <br />
                  <span className="text-sky-600 dark:text-sky-400">SoT</span> - shots on target (goal /
                  saved / post)
                  <br />
                  <span className="text-green-600 dark:text-green-400">Goals</span> - goals by zone
                  <br />
                  <span className="text-orange-500 dark:text-orange-400">Standard / Heat</span> - Heat
                  plots every spot (brighter = more often)
                  <br />
                  Current season only.
                  <br />
                  <span className="text-purple-600 dark:text-purple-400">Opp Def</span> - ranks this
                  club vs the rest of the league by shots allowed in each zone (#1 = toughest /
                  fewest allowed).
                </div>
              )}
            </div>
            <HeatToggle heat={heatView} disabled={!canShowHeat} onChange={setHeatView} />
          </div>

          <div className="flex flex-wrap gap-x-3 gap-y-2">
            <ViewGroup className="min-w-[280px] flex-[3]">
              <ViewButton view="shots" active={activeView === 'shots'} onSelect={selectView}>
                Shots
              </ViewButton>
              <ViewButton view="sot" active={activeView === 'sot'} onSelect={selectView}>
                SoT
              </ViewButton>
              <ViewButton view="goals" active={activeView === 'goals'} onSelect={selectView}>
                Goals
              </ViewButton>
              <ViewButton
                view="oppDef"
                active={activeView === 'oppDef'}
                onSelect={selectView}
                disabled={!hasOpponent}
                title={
                  hasOpponent
                    ? 'Opponent shots allowed by zone'
                    : 'Available once the next opponent is known'
                }
              >
                {defenseLoading ? 'Opp Def…' : 'Opp Def'}
              </ViewButton>
            </ViewGroup>
          </div>

          {showHeat ? (
            <>
              {!valuesLocked && !loading && heatPoints.length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {activeView === 'goals'
                    ? 'No goal locations this season.'
                    : activeView === 'sot'
                      ? 'No shots on target this season.'
                      : 'No shot locations this season.'}
                </p>
              ) : null}
              <SoccerShotHeatMap
                points={valuesLocked ? NO_HEAT_POINTS : heatPoints}
                isDark={isDark}
                locked={valuesLocked}
                clipId={clipId}
                label={
                  activeView === 'goals'
                    ? 'Goal frequency'
                    : activeView === 'sot'
                      ? 'SoT frequency'
                      : 'Shot frequency'
                }
                countLabel={
                  activeView === 'goals' ? 'goals' : activeView === 'sot' ? 'SoT' : 'shots'
                }
              />
            </>
          ) : (
            <>
              {pitchSvg(false)}
              {showRankView ? (
                <div className="flex items-center gap-3 text-sm font-medium flex-wrap justify-center">
                  <span className="text-gray-700 dark:text-gray-300">
                    Defense Ranking vs league ({leagueTeamsCompared}):
                  </span>
                  {defenseRankLegendBands(leagueTeamsCompared).map((band) => (
                    <div key={band.label} className="flex items-center gap-1">
                      <div className="w-5 h-5 rounded" style={{ backgroundColor: band.color }} />
                      <span className="text-gray-600 dark:text-gray-400">{band.label}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-3 text-sm font-medium flex-wrap justify-center">
                  <span className="text-gray-700 dark:text-gray-300">
                    {activeView === 'goals'
                      ? 'Goal Distribution (% of goals):'
                      : activeView === 'sot'
                        ? 'SoT Distribution (% of SoT):'
                        : 'Shot Distribution:'}
                  </span>
                  <div className="flex items-center gap-1">
                    <div className="w-5 h-5 rounded" style={{ backgroundColor: '#10b981' }} />
                    <span className="text-gray-600 dark:text-gray-400">≥30%</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <div className="w-5 h-5 rounded" style={{ backgroundColor: '#22c55e' }} />
                    <span className="text-gray-600 dark:text-gray-400">25-29%</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <div className="w-5 h-5 rounded" style={{ backgroundColor: '#f97316' }} />
                    <span className="text-gray-600 dark:text-gray-400">10-24%</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <div className="w-5 h-5 rounded" style={{ backgroundColor: '#ef4444' }} />
                    <span className="text-gray-600 dark:text-gray-400">&lt;10%</span>
                  </div>
                </div>
              )}
            </>
          )}

          {(!showOppDef && canShowPlayerBreakdown) || (showOppDef && canShowBreakdown) ? (
            <div className="w-full space-y-2 border-t border-gray-200 dark:border-[#463e6b]/70 pt-2">
              <AnalysisAccordion
                title={
                  showOppDef
                    ? 'Defensive Analysis'
                    : activeView === 'goals'
                      ? 'Goal Analysis'
                      : activeView === 'sot'
                        ? 'SoT Analysis'
                        : 'Shot Analysis'
                }
                open={analysisOpen}
                onToggle={() => setAnalysisOpen((open) => !open)}
                isDark={isDark}
                loading={showOppDef ? defenseLoading && !defenseData : loading && !playerData}
                rows={
                  valuesLocked
                    ? redactBreakdownRows(showOppDef ? breakdownRows : playerBreakdownRows)
                    : showOppDef
                      ? breakdownRows
                      : playerBreakdownRows
                }
                invert={!showOppDef}
                valuesLocked={valuesLocked}
                teamsCompared={leagueTeamsCompared}
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

export default SoccerShotChart;
