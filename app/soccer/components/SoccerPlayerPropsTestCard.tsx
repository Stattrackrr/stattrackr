'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import SimpleChart from '@/app/nba/research/dashboard/components/charts/SimpleChart';
import StatPill from '@/app/nba/research/dashboard/components/ui/StatPill';
import { canonicalSoccerStatKey, readPlayerMatchStatNumber } from '@/lib/soccerStatKeyAliases';
import type { PlayerMatchStats } from '@/lib/soccerPlayerStatsScrape';
import type {
  SoccerPlayerChartTimeframe,
  SoccerPlayerPropsChartSnapshot,
} from '@/app/soccer/components/soccerPlayerPropsTypes';
import { buildPlayerMainChartTiles } from '@/app/soccer/components/soccerPlayerStatCatalog';
import { isAfPlayerId, isAfTeamHref } from '@/lib/soccer/clubIds';
import {
  loadSoccerPlayerLogs,
  readSoccerPlayerLogsCache,
  writeSoccerPlayerLogsCache,
} from '@/lib/soccer/playerLogsClientCache';

type PlayerPropsResponse = {
  success?: boolean;
  error?: string;
  player?: string;
  matches?: PlayerMatchStats[];
};

type SoccerPlayerPropsTestCardProps = {
  teamHref: string | null;
  /** Squad slug from cached batch (e.g. haaland-erling) or numeric API-Football player id. */
  playerKey?: string | null;
  /** Display name for player-stats matching; recommended when playerKey is set. */
  displayName?: string | null;
  /** Roster / AF position — drives outfield vs GK pill catalogs. */
  playerPosition?: string | null;
  nextOpponentName?: string | null;
  isDark: boolean;
  emptyTextClass: string;
  /** NBA parity: bookmaker/odds chip left of the numeric line input (shows even when null). */
  slotLeftOfLine?: ReactNode;
  /** When set, drives the chart betting line from the parent (odds LineSelector). */
  controlledLineValue?: number | null;
  /** Props→dash / URL preferred main chart stat (canonical key, e.g. fouls_committed). */
  preferredStatKey?: string | null;
  /** Posted odds-line counts per canonical stat key (StatPill badges). */
  statLineCounts?: Record<string, number>;
  onChartSnapshotChange?: (snapshot: SoccerPlayerPropsChartSnapshot) => void;
  /** Fired when the user picks a different chart stat pill (not initial hydrate). */
  onSelectedStatKeyChange?: (statKey: string) => void;
};

type PlayerStatCategory = keyof PlayerMatchStats['categories'];
type StatTile = {
  id: string;
  label: string;
  category: PlayerStatCategory;
  key: string;
};

const DEFAULT_MAIN_STAT_TILE: StatTile = {
  id: 'general:goals',
  label: 'Goals',
  category: 'general',
  key: 'goals',
};

const TIMEFRAME_OPTIONS = [
  'last5',
  'last10',
  'last15',
  'last20',
  'last50',
  'h2h',
  'thisSeason',
  'lastSeason',
  'all',
] as const;

type ChartTimeframe = SoccerPlayerChartTimeframe;

function parseLeadingNumber(value: string | null | undefined): number | null {
  const match = String(value || '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const n = Number.parseFloat(match[0]);
  return Number.isFinite(n) ? n : null;
}

function average(values: Array<number | null>): number | null {
  const valid = values.filter((value): value is number => value != null);
  if (!valid.length) return null;
  return valid.reduce((sum, value) => sum + value, 0) / valid.length;
}

function formatMatchDate(kickoffUnix: number | null): string {
  if (!kickoffUnix) return '-';
  return new Date(kickoffUnix * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatTickDate(kickoffUnix: number | null): string {
  if (!kickoffUnix) return '';
  return new Date(kickoffUnix * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function getTeamAbbrev(team: string): string {
  const parts = team.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 3).toUpperCase();
  return parts.slice(0, 3).map((part) => part[0]).join('').toUpperCase();
}

function getCompetitionKey(match: PlayerMatchStats): string {
  return `${String(match.competitionCountry || '').trim()}:::${String(match.competitionName || '').trim()}`;
}

function getCompetitionLabel(match: PlayerMatchStats): string {
  const competition = String(match.competitionName || '').trim();
  if (competition) return competition;
  const country = String(match.competitionCountry || '').trim();
  if (country) return country;
  return 'Unknown competition';
}

function getTimeframeLabel(value: ChartTimeframe): string {
  if (value === 'last5') return 'L5';
  if (value === 'last10') return 'L10';
  if (value === 'last15') return 'L15';
  if (value === 'last20') return 'L20';
  if (value === 'last50') return 'L50';
  if (value === 'h2h') return 'H2H';
  if (value === 'thisSeason') return 'This season';
  if (value === 'lastSeason') return 'Last season';
  return 'ALL';
}

function getSoccerSeasonYear(kickoff: Date | null): number {
  if (!kickoff) return 0;
  const month = kickoff.getUTCMonth();
  const year = kickoff.getUTCFullYear();
  return month >= 6 ? year : year - 1;
}

function normalizeOpponentName(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s*\([^)]+\)\s*/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function opponentNamesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = normalizeOpponentName(a);
  const right = normalizeOpponentName(b);
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}

/** NBA NbaStatsChart Y-domain parity: ceil(peak) + 1. */
function buildPositiveAxis(values: number[], lineValue: number): { domain: [number, number]; ticks: number[] } {
  if (!values.length) {
    return { domain: [0, 10], ticks: [0, 3, 7, 10] };
  }
  const maxValue = Math.max(...values);
  const peak = Math.max(maxValue, lineValue, 0);
  const max = Math.max(Math.ceil(peak) + 1, 1);
  const step = max / 3;
  const useDecimals =
    values.some((value) => Math.abs(value - Math.round(value)) > 0.001) ||
    Math.abs(lineValue - Math.round(lineValue)) > 0.001;
  const ticks: number[] = [
    0,
    useDecimals ? Math.round(step * 10) / 10 : Math.round(step),
    useDecimals ? Math.round(step * 2 * 10) / 10 : Math.round(step * 2),
    max,
  ];
  return {
    domain: [0, max],
    ticks,
  };
}

function formatMinutesApostrophe(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes)) return "0'";
  return `${Math.round(minutes)}'`;
}

function formatTooltipDate(kickoffUnix: number | null | undefined, fallback: string): string {
  if (kickoffUnix != null && Number.isFinite(kickoffUnix)) {
    const d = new Date(kickoffUnix * 1000);
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const year = String(d.getFullYear());
    return `${day}/${month}/${year}`;
  }
  return fallback || '';
}

function soccerGameResultLabel(
  result: string | null | undefined,
  scoreline: string | null | undefined
): string | null {
  const r = String(result || '').trim().toUpperCase();
  if (!r) return null;
  const scoreMatch = String(scoreline || '').match(/(\d+)\s*[-–]\s*(\d+)/);
  if (scoreMatch) {
    const a = Number.parseInt(scoreMatch[1], 10);
    const b = Number.parseInt(scoreMatch[2], 10);
    if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
      const margin = Math.abs(a - b);
      if (r === 'W') return `W by ${margin}`;
      if (r === 'L') return `L by ${margin}`;
    }
  }
  if (r === 'W' || r === 'L' || r === 'D') return r;
  return String(result);
}

/** Attack / finishing — Goals hover shows Shots + SOT (NBA shooting-family parity). */
const SOCCER_TOOLTIP_ATTACK_STATS = new Set([
  'goals',
  'expected_goals_xg',
  'xg_on_target_xgot',
  'big_chances_missed',
  'total_shots',
  'shots_on_target',
  'shots_off_target',
  'shots_blocked',
  'blocked_shots',
  'shots_inside_the_box',
  'shots_on_target_inside_the_box',
  'headed_shots',
  'penalty_scored',
  'penalty_missed',
]);
/** Creation / passing — Assists hover shows Passes + Key Passes. */
const SOCCER_TOOLTIP_PASS_STATS = new Set([
  'assists',
  'expected_assists_xa',
  'accurate_passes',
  'passes_total',
  'key_passes',
  'pass_accuracy_pct',
  'accurate_crosses',
  'accurate_long_passes',
  'accurate_passes_in_final_third',
]);
const SOCCER_TOOLTIP_DRIBBLE_STATS = new Set([
  'successful_dribbles',
  'dribbles_attempted',
  'touches',
  'touches_in_opposition_box',
]);
const SOCCER_TOOLTIP_DEFENSE_STATS = new Set([
  'tackles_won',
  'interceptions',
  'blocks',
  'clearances',
  'duels_won',
  'duels_total',
  'aerials_won',
  'ground_duels_won',
  'fouls_committed',
  'fouls_suffered',
  'yellow_cards',
  'red_cards',
]);
const SOCCER_TOOLTIP_GK_STATS = new Set([
  'goalkeeper_saves',
  'goals_conceded',
  'goals_prevented',
  'xgot_faced',
  'punches',
  'throws',
  'act_as_sweeper',
  'penalty_saved',
]);

type SoccerTooltipTip = {
  minutes: number | null;
  goals: number | null;
  assists: number | null;
  totalShots: number | null;
  shotsOnTarget: number | null;
  keyPasses: number | null;
  passes: number | null;
  dribbles: number | null;
  tackles: number | null;
  interceptions: number | null;
  duelsWon: number | null;
  saves: number | null;
  conceded: number | null;
  fouls: number | null;
};

/** Map tooltip companion labels → canonical keys so we can drop the hovered stat. */
const SOCCER_TOOLTIP_LABEL_STAT: Record<string, string[]> = {
  Goals: ['goals'],
  Shots: ['total_shots', 'shots'],
  SOT: ['shots_on_target', 'sot'],
  Assists: ['assists'],
  'Key Passes': ['key_passes'],
  Passes: ['accurate_passes', 'passes_total'],
  Dribbles: ['successful_dribbles', 'dribbles_attempted'],
  Tackles: ['tackles_won'],
  Interceptions: ['interceptions'],
  'Duels Won': ['duels_won'],
  Saves: ['goalkeeper_saves'],
  Conceded: ['goals_conceded'],
  Fouls: ['fouls_committed', 'fouls_suffered'],
};

function soccerTooltipStatRows(
  selectedStat: string | undefined,
  tip: SoccerTooltipTip
): Array<{ label: string; value: string }> {
  const num = (v: number | null | undefined) => {
    if (v == null || !Number.isFinite(v)) return '0';
    const rounded = Math.round(v * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  };
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Minutes', value: formatMinutesApostrophe(tip.minutes) },
  ];
  const stat = canonicalSoccerStatKey(selectedStat || '');
  if (SOCCER_TOOLTIP_ATTACK_STATS.has(stat)) {
    rows.push({ label: 'Goals', value: num(tip.goals) });
    rows.push({ label: 'Shots', value: num(tip.totalShots) });
    rows.push({ label: 'SOT', value: num(tip.shotsOnTarget) });
    rows.push({ label: 'Assists', value: num(tip.assists) });
  } else if (SOCCER_TOOLTIP_PASS_STATS.has(stat)) {
    rows.push({ label: 'Assists', value: num(tip.assists) });
    rows.push({ label: 'Key Passes', value: num(tip.keyPasses) });
    rows.push({ label: 'Passes', value: num(tip.passes) });
    rows.push({ label: 'Goals', value: num(tip.goals) });
  } else if (SOCCER_TOOLTIP_DRIBBLE_STATS.has(stat)) {
    rows.push({ label: 'Dribbles', value: num(tip.dribbles) });
    rows.push({ label: 'Shots', value: num(tip.totalShots) });
    rows.push({ label: 'Goals', value: num(tip.goals) });
  } else if (SOCCER_TOOLTIP_DEFENSE_STATS.has(stat)) {
    rows.push({ label: 'Tackles', value: num(tip.tackles) });
    rows.push({ label: 'Interceptions', value: num(tip.interceptions) });
    rows.push({ label: 'Duels Won', value: num(tip.duelsWon) });
  } else if (SOCCER_TOOLTIP_GK_STATS.has(stat)) {
    rows.push({ label: 'Saves', value: num(tip.saves) });
    rows.push({ label: 'Conceded', value: num(tip.conceded) });
    rows.push({ label: 'Passes', value: num(tip.passes) });
  } else {
    rows.push({ label: 'Goals', value: num(tip.goals) });
    rows.push({ label: 'Assists', value: num(tip.assists) });
    rows.push({ label: 'Shots', value: num(tip.totalShots) });
    rows.push({ label: 'SOT', value: num(tip.shotsOnTarget) });
  }
  rows.push({ label: 'Fouls', value: num(tip.fouls) });
  // Don't repeat the selected stat — it's already the large value in the header.
  return rows.filter((row) => {
    const keys = SOCCER_TOOLTIP_LABEL_STAT[row.label];
    if (!keys) return true;
    return !keys.some((key) => canonicalSoccerStatKey(key) === stat);
  });
}

function SoccerPlayerChartTooltip({
  active,
  payload,
  coordinate,
  isDark,
  statLabel,
  selectedStatKey,
}: {
  active?: boolean;
  payload?: Array<{ payload?: Record<string, unknown> }>;
  coordinate?: { x?: number; y?: number };
  isDark: boolean;
  statLabel: string;
  selectedStatKey: string;
}) {
  const [mousePosition, setMousePosition] = useState<{ x: number; y: number } | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(typeof window !== 'undefined' && window.innerWidth < 640);
    };
    checkMobile();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', checkMobile);
      return () => window.removeEventListener('resize', checkMobile);
    }
  }, []);

  useEffect(() => {
    if (!active) {
      setMousePosition(null);
      return;
    }
    const handleMouseMove = (e: MouseEvent) => {
      setMousePosition({ x: e.clientX, y: e.clientY });
    };
    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches?.length > 0) {
        const t = e.touches[0];
        setMousePosition({ x: t.clientX, y: t.clientY });
      }
    };
    if (coordinate?.x != null && coordinate?.y != null) {
      setMousePosition({ x: coordinate.x, y: coordinate.y });
    }
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('touchstart', handleTouchStart);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('touchstart', handleTouchStart);
    };
  }, [active, coordinate?.x, coordinate?.y]);

  if (!active || !payload?.length) return null;
  const point = payload[0]?.payload ?? {};
  const value = typeof point.value === 'number' ? point.value : null;
  const tooltipBg = isDark ? '#1f2937' : '#ffffff';
  const tooltipBorder = isDark ? '#374151' : '#e5e7eb';
  const tooltipText = isDark ? '#f9fafb' : '#111827';
  const labelColor = isDark ? '#9ca3af' : '#6b7280';
  const winColor = '#10b981';
  const lossColor = '#ef4444';

  const getTooltipPosition = () => {
    const currentPosition =
      mousePosition ??
      (coordinate?.x != null && coordinate?.y != null ? { x: coordinate.x, y: coordinate.y } : null);
    if (!currentPosition) return { left: undefined, top: undefined };
    if (isMobile) {
      const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
      const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0;
      const tooltipWidth = 280;
      const tooltipHeight = 220;
      const left = Math.max(10, (viewportWidth - tooltipWidth) / 2);
      const top = Math.max(10, Math.min(viewportHeight * 0.4, viewportHeight - tooltipHeight - 20));
      return { left: `${left}px`, top: `${top}px` };
    }
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
    const tooltipWidth = 280;
    const offsetX = 15;
    const offsetY = -10;
    let left = currentPosition.x + offsetX;
    if (left + tooltipWidth > viewportWidth - 10) left = viewportWidth - tooltipWidth - 10;
    return { left: `${left}px`, top: `${currentPosition.y + offsetY}px` };
  };

  const position = getTooltipPosition();
  const dateShort = formatTooltipDate(
    typeof point.kickoffUnix === 'number' ? point.kickoffUnix : null,
    String(point.gameDate || '')
  );
  const gameResultLabel = soccerGameResultLabel(
    typeof point.result === 'string' ? point.result : null,
    typeof point.scoreline === 'string' ? point.scoreline : null
  );
  const isWin = String(point.result || '').toUpperCase() === 'W';
  const isDraw = String(point.result || '').toUpperCase() === 'D';
  const resultColor = gameResultLabel
    ? isDraw
      ? labelColor
      : isWin
        ? winColor
        : lossColor
    : labelColor;
  const formattedValue =
    value == null
      ? '-'
      : Number.isInteger(value)
        ? String(value)
        : value.toFixed(1);
  const tipNum = (key: string): number | null =>
    typeof point[key] === 'number' && Number.isFinite(point[key] as number)
      ? (point[key] as number)
      : null;
  const tipStats: SoccerTooltipTip = {
    minutes: tipNum('minutes'),
    goals: tipNum('goals'),
    assists: tipNum('assists'),
    totalShots: tipNum('totalShots'),
    shotsOnTarget: tipNum('shotsOnTarget'),
    keyPasses: tipNum('keyPasses'),
    passes: tipNum('passes'),
    dribbles: tipNum('dribbles'),
    tackles: tipNum('tackles'),
    interceptions: tipNum('interceptions'),
    duelsWon: tipNum('duelsWon'),
    saves: tipNum('saves'),
    conceded: tipNum('conceded'),
    fouls: tipNum('fouls'),
  };
  const statRows = soccerTooltipStatRows(selectedStatKey, tipStats);

  const tooltipStyle: CSSProperties = {
    backgroundColor: tooltipBg,
    border: `1px solid ${tooltipBorder}`,
    borderRadius: '12px',
    padding: '12px 14px',
    width: isMobile ? 'min(280px, 90vw)' : '248px',
    boxShadow: isDark
      ? '0 12px 28px -8px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255,255,255,0.04)'
      : '0 12px 28px -8px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(15, 23, 42, 0.04)',
    zIndex: 999999,
    pointerEvents: 'none',
    position: 'fixed',
    left: position.left,
    top: position.top,
    transform: 'none',
  };

  const tooltipContent = (
    <div style={tooltipStyle}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          marginBottom: 10,
        }}
      >
        <div style={{ minWidth: 0 }}>
          {dateShort ? (
            <div style={{ fontSize: 11, fontWeight: 500, color: labelColor, letterSpacing: '0.01em' }}>
              {dateShort}
            </div>
          ) : null}
          <div
            style={{
              marginTop: dateShort ? 3 : 0,
              fontSize: 13,
              fontWeight: 600,
              color: tooltipText,
              lineHeight: 1.3,
            }}
          >
            {point.opponent ? `vs ${String(point.opponent)}` : dateShort ? '' : '-'}
          </div>
        </div>
        {gameResultLabel ? (
          <span
            style={{
              flexShrink: 0,
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.02em',
              color: resultColor,
              backgroundColor: isDraw
                ? isDark
                  ? 'rgba(156, 163, 175, 0.16)'
                  : 'rgba(107, 114, 128, 0.14)'
                : isWin
                  ? 'rgba(16, 185, 129, 0.16)'
                  : 'rgba(239, 68, 68, 0.16)',
              padding: '4px 8px',
              borderRadius: 999,
              lineHeight: 1,
            }}
          >
            {gameResultLabel}
          </span>
        ) : null}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: statRows.length ? 10 : 0,
          padding: '10px 12px',
          backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#f3f4f6',
          borderRadius: 8,
        }}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            color: labelColor,
            letterSpacing: '0.06em',
            textTransform: 'uppercase',
          }}
        >
          {statLabel}
        </span>
        <span
          style={{
            fontSize: 22,
            fontWeight: 700,
            color: tooltipText,
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1,
          }}
        >
          {formattedValue}
        </span>
      </div>

      {statRows.length > 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          {statRows.map((row) => (
            <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ color: labelColor }}>{row.label}:</span>
              <span style={{ color: tooltipText, fontWeight: 500 }}>{row.value}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );

  const shouldRender = typeof window !== 'undefined' && active && (mousePosition ?? (isMobile && coordinate));
  if (shouldRender) {
    return createPortal(tooltipContent, document.body);
  }
  return null;
}

function SoccerPlayerXAxisTick({ x, y, payload, data, isDark, hideTickDetails }: any) {
  const point = data?.find((item: Record<string, unknown>) => item.xKey === payload.value);
  if (!point) return null;

  return (
    <g transform={`translate(${x},${y})`}>
      {!hideTickDetails && typeof point.opponentLogoUrl === 'string' && point.opponentLogoUrl ? (
        <image
          href={point.opponentLogoUrl}
          x={-10}
          y={4}
          width={20}
          height={20}
          preserveAspectRatio="xMidYMid meet"
        />
      ) : !hideTickDetails ? (
        <text
          x={0}
          y={0}
          dy={18}
          textAnchor="middle"
          fill={isDark ? '#cbd5e1' : '#475569'}
          fontSize={10}
          fontWeight={700}
        >
          {String(point.tickLabel || '')}
        </text>
      ) : null}
      <text
        x={0}
        y={0}
        dy={!hideTickDetails && typeof point.opponentLogoUrl === 'string' && point.opponentLogoUrl ? 36 : !hideTickDetails ? 34 : 18}
        textAnchor="middle"
        fill={isDark ? '#c084fc' : '#9333ea'}
        fontSize={9}
        fontWeight={700}
      >
        {point.venue === 'HOME' ? 'H' : 'A'}
      </text>
      {!hideTickDetails ? (
        <text
          x={0}
          y={0}
          dy={50}
          textAnchor="middle"
          fill={isDark ? '#94a3b8' : '#64748b'}
          fontSize={9}
          fontWeight={600}
        >
          {String(point.tickDateLabel || '')}
        </text>
      ) : null}
    </g>
  );
}

const PLAYER_KEY_PARAM_RE = /^[a-z0-9-]{2,80}$/;

// v3: drop 0-minute DNP games from chart windows (only 1+ min appearances).
const PLAYER_PROPS_CHART_CACHE_PREFIX = 'soccer-player-props-chart:v3:';

function normalizeChartCacheHref(raw: string): string {
  const href = String(raw || '').trim();
  if (!href) return '';
  return (href.startsWith('/') ? href : `/${href}`).replace(/\/+$/, '');
}

function readPlayerPropsChartCache(href: string, playerKey: string): PlayerMatchStats[] | null {
  if (typeof window === 'undefined') return null;
  const h = normalizeChartCacheHref(href);
  const pk = String(playerKey || '').trim().toLowerCase();
  if (!h || !pk) return null;
  try {
    const raw = window.sessionStorage.getItem(`${PLAYER_PROPS_CHART_CACHE_PREFIX}${h}:::${pk}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { matches?: PlayerMatchStats[] } | null;
    const m = parsed?.matches;
    return Array.isArray(m) && m.length > 0 ? m : null;
  } catch {
    return null;
  }
}

function writePlayerPropsChartCache(href: string, playerKey: string, matches: PlayerMatchStats[]): void {
  if (typeof window === 'undefined') return;
  const h = normalizeChartCacheHref(href);
  const pk = String(playerKey || '').trim().toLowerCase();
  if (!h || !pk || !matches.length) return;
  try {
    const payload = JSON.stringify({ matches });
    if (payload.length > 4_500_000) return;
    window.sessionStorage.setItem(`${PLAYER_PROPS_CHART_CACHE_PREFIX}${h}:::${pk}`, payload);
  } catch {
    /* ignore quota / private mode */
  }
}

/** Bar heights as % of row (same pattern as team chart skeleton on `app/soccer/page.tsx`). */
const CHART_SKELETON_BAR_HEIGHTS_PCT = [45, 62, 38, 71, 55, 48, 65, 42, 58, 51, 47, 63, 39, 72, 56, 49, 66, 43, 59, 52];

function SoccerPlayerPropsChartSkeleton({ isDark }: { isDark: boolean }) {
  const bar = isDark ? 'bg-gray-800' : 'bg-gray-200';
  return (
    <div className="flex min-h-0 w-full flex-1 flex-col gap-3 px-1 pt-1">
      <div className="flex flex-wrap gap-1.5">
        {['w-[4.5rem]', 'w-16', 'w-20', 'w-14', 'w-[4.25rem]', 'w-[5.25rem]'].map((w, i) => (
          <div key={i} className={`h-8 ${w} flex-shrink-0 rounded-full animate-pulse ${bar}`} />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className={`h-8 w-20 flex-shrink-0 rounded-lg animate-pulse ${bar}`} />
        <div className={`h-8 w-20 flex-shrink-0 rounded-xl animate-pulse ${bar}`} />
        <div className={`h-8 w-36 flex-shrink-0 rounded-xl animate-pulse sm:ml-auto ${bar}`} />
      </div>
      <div className="flex min-h-[200px] flex-1 flex-col px-0 pb-1">
        <div className="flex h-full min-h-[180px] flex-1 items-end justify-center gap-0.5 px-1 sm:gap-1">
          {CHART_SKELETON_BAR_HEIGHTS_PCT.map((pct, idx) => (
            <div
              key={idx}
              className="flex h-full max-w-[50px] flex-1 flex-col justify-end"
              style={{ height: '100%' }}
            >
              <div
                className={`w-full min-w-[6px] rounded-t-md animate-pulse sm:min-w-[7px] ${bar}`}
                style={{
                  height: `${pct}%`,
                  minHeight: '28px',
                  animationDelay: `${idx * 0.05}s`,
                }}
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SoccerPlayerPropsTestCard({
  teamHref,
  playerKey = null,
  displayName = null,
  playerPosition = null,
  nextOpponentName = null,
  isDark,
  emptyTextClass,
  slotLeftOfLine = null,
  controlledLineValue = null,
  preferredStatKey = null,
  statLineCounts,
  onChartSnapshotChange,
  onSelectedStatKeyChange,
}: SoccerPlayerPropsTestCardProps) {
  const [matches, setMatches] = useState<PlayerMatchStats[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedStat, setSelectedStat] = useState(DEFAULT_MAIN_STAT_TILE.id);
  const [selectedTimeframe, setSelectedTimeframe] = useState<ChartTimeframe>('last10');
  const [selectedCompetition, setSelectedCompetition] = useState('all');
  const [isTimeframeDropdownOpen, setIsTimeframeDropdownOpen] = useState(false);
  const [isCompetitionDropdownOpen, setIsCompetitionDropdownOpen] = useState(false);
  const [manualLineValue, setManualLineValue] = useState<number | null>(null);
  const [lineDraft, setLineDraft] = useState<string | null>(null);
  const timeframeDropdownRef = useRef<HTMLDivElement>(null);
  const competitionDropdownRef = useRef<HTMLDivElement>(null);
  const previousPlayerIdentityRef = useRef<string | null>(null);
  const preferredStatAppliedRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const href = String(teamHref || '').trim();
    const pk = String(playerKey || '').trim().toLowerCase();
    const useAf = isAfTeamHref(href) || isAfPlayerId(pk);
    if (!pk || (!useAf && (!href || !PLAYER_KEY_PARAM_RE.test(pk)))) {
      setMatches([]);
      return;
    }
    if (useAf && !isAfPlayerId(pk)) {
      setMatches([]);
      return;
    }
    // AF: shared memory+localStorage cache (NBA parity). Soccerway: session soft-paint.
    if (useAf && isAfPlayerId(pk)) {
      const cached = readSoccerPlayerLogsCache(pk);
      if (cached?.matches.length) {
        setMatches(cached.matches);
        setError(null);
        return;
      }
      setMatches([]);
      return;
    }
    const cacheHref = href || '';
    const cached = cacheHref ? readPlayerPropsChartCache(cacheHref, pk) : null;
    if (cached?.length) {
      setMatches(cached);
      setError(null);
    } else {
      setMatches([]);
    }
  }, [teamHref, playerKey]);

  useEffect(() => {
    const href = String(teamHref || '').trim();
    const pk = String(playerKey || '').trim().toLowerCase();
    const useAf = isAfTeamHref(href) || isAfPlayerId(pk);
    if (!pk || (!useAf && (!href || !PLAYER_KEY_PARAM_RE.test(pk)))) {
      setMatches([]);
      setLoading(false);
      setError(null);
      return;
    }
    if (useAf && !isAfPlayerId(pk)) {
      setMatches([]);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setError(null);

    // AF path: join props-prefetch in-flight + soft-paint stale/fresh like NBA.
    if (useAf && isAfPlayerId(pk)) {
      const cached = readSoccerPlayerLogsCache(pk);
      if (cached?.matches.length) {
        setMatches(cached.matches);
        setLoading(false);
        if (cached.fresh) return;
      } else {
        setLoading(true);
      }

      void loadSoccerPlayerLogs(pk)
        .then((next) => {
          if (cancelled) return;
          setMatches(next.matches);
          if (next.matches.length) writeSoccerPlayerLogsCache(pk, next.matches, next.playerName);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          if (!cached?.matches.length) setMatches([]);
          setError(err instanceof Error ? err.message : 'Failed to load player props');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });

      return () => {
        cancelled = true;
      };
    }

    const controller = new AbortController();
    const cacheHref = href;
    const snapshot = cacheHref ? readPlayerPropsChartCache(cacheHref, pk) : null;
    setLoading(!snapshot?.length);

    // Soccerway fallback (legacy).
    const params = new URLSearchParams({
      href,
      cacheOnly: '1',
      limit: '0',
      categories: 'all',
      season: 'current',
    });
    params.set('playerKey', pk);
    const dn = String(displayName || '').trim();
    if (dn) params.set('player', dn);
    const url = `/api/soccer/player-props-test?${params.toString()}`;

    fetch(url, { signal: controller.signal, cache: 'default' })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as PlayerPropsResponse | null;
        if (!response.ok || payload?.success === false) {
          throw new Error(payload?.error || `Player props request failed (${response.status})`);
        }
        return payload;
      })
      .then((payload) => {
        if (cancelled) return;
        const next = Array.isArray(payload?.matches) ? payload.matches : [];
        setMatches(next);
        if (next.length && cacheHref) writePlayerPropsChartCache(cacheHref, pk, next);
      })
      .catch((err: unknown) => {
        if (cancelled || (err instanceof Error && err.name === 'AbortError')) return;
        if (!snapshot?.length) setMatches([]);
        setError(err instanceof Error ? err.message : 'Failed to load player props');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [teamHref, playerKey, displayName]);

  useEffect(() => {
    const onDocMouseDown = (event: MouseEvent) => {
      const timeframeEl = timeframeDropdownRef.current;
      if (timeframeEl && event.target instanceof Node && !timeframeEl.contains(event.target)) {
        setIsTimeframeDropdownOpen(false);
      }
      const competitionEl = competitionDropdownRef.current;
      if (competitionEl && event.target instanceof Node && !competitionEl.contains(event.target)) {
        setIsCompetitionDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  const availableStatTiles = useMemo(
    () => buildPlayerMainChartTiles(matches, playerPosition),
    [matches, playerPosition]
  );
  const selectedPlayerIdentity = `${String(teamHref || '').trim()}::${String(playerKey || '').trim().toLowerCase()}`;

  useEffect(() => {
    if (!availableStatTiles.length) return;
    const playerChanged = previousPlayerIdentityRef.current !== selectedPlayerIdentity;
    if (playerChanged) {
      previousPlayerIdentityRef.current = selectedPlayerIdentity;
      preferredStatAppliedRef.current = null;
    }

    const preferred = canonicalSoccerStatKey(String(preferredStatKey || '').trim());
    if (preferred) {
      const preferredTile = availableStatTiles.find(
        (tile) => canonicalSoccerStatKey(tile.key) === preferred
      );
      if (preferredTile) {
        preferredStatAppliedRef.current = `${selectedPlayerIdentity}::${preferred}`;
        if (selectedStat !== preferredTile.id) setSelectedStat(preferredTile.id);
        return;
      }
    }

    if (availableStatTiles.some((tile) => tile.id === selectedStat)) return;

    // Tile ids can change category prefix when matches hydrate — keep same canonical key.
    const currentKey = canonicalSoccerStatKey(selectedStat.split(':').pop() || selectedStat);
    const byKey = availableStatTiles.find((tile) => canonicalSoccerStatKey(tile.key) === currentKey);
    if (byKey) {
      setSelectedStat(byKey.id);
      return;
    }

    const goalkeeperSavesTile = availableStatTiles.find(
      (tile) => canonicalSoccerStatKey(tile.key) === 'goalkeeper_saves'
    );
    if (goalkeeperSavesTile && playerChanged && !preferred) {
      setSelectedStat(goalkeeperSavesTile.id);
      return;
    }
    setSelectedStat(availableStatTiles[0].id);
  }, [availableStatTiles, preferredStatKey, selectedPlayerIdentity, selectedStat]);

  const selectedStatMeta =
    availableStatTiles.find((tile) => tile.id === selectedStat) ?? availableStatTiles[0] ?? DEFAULT_MAIN_STAT_TILE;

  useEffect(() => {
    onChartSnapshotChange?.({
      matches,
      mainStatKey: canonicalSoccerStatKey(selectedStatMeta.key),
      timeframe: selectedTimeframe,
      competitionFilter: selectedCompetition,
      loading,
    });
  }, [loading, matches, onChartSnapshotChange, selectedCompetition, selectedStatMeta.key, selectedTimeframe]);

  useEffect(() => {
    setManualLineValue(null);
  }, [selectedStat, selectedTimeframe]);

  const competitionOptions = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (const match of matches) {
      if ((readPlayerMatchStatNumber(match.categories, 'minutes_played') ?? 0) <= 0) continue;
      const key = getCompetitionKey(match);
      const existing = counts.get(key);
      if (existing) existing.count += 1;
      else counts.set(key, { label: getCompetitionLabel(match), count: 1 });
    }
    return Array.from(counts.entries())
      .map(([key, value]) => ({ key, label: value.label, count: value.count }))
      .sort((a, b) => (b.count - a.count) || a.label.localeCompare(b.label));
  }, [matches]);

  useEffect(() => {
    if (selectedCompetition === 'all') return;
    if (competitionOptions.some((option) => option.key === selectedCompetition)) return;
    setSelectedCompetition('all');
  }, [competitionOptions, selectedCompetition]);

  const selectedCompetitionLabel = useMemo(() => {
    if (selectedCompetition === 'all') return 'All comps';
    return competitionOptions.find((option) => option.key === selectedCompetition)?.label ?? 'Competition';
  }, [competitionOptions, selectedCompetition]);

  const filteredMatches = useMemo(() => {
    const played = matches.filter(
      (match) => (readPlayerMatchStatNumber(match.categories, 'minutes_played') ?? 0) > 0
    );
    if (selectedCompetition === 'all') return played;
    return played.filter((match) => getCompetitionKey(match) === selectedCompetition);
  }, [matches, selectedCompetition]);

  const currentSeasonYear = useMemo(() => getSoccerSeasonYear(new Date()), []);

  const chartMatches = useMemo(() => {
    const sortedNewestFirst = [...filteredMatches].sort((a, b) => (b.kickoffUnix ?? 0) - (a.kickoffUnix ?? 0));
    if (selectedTimeframe === 'h2h') {
      if (!nextOpponentName?.trim()) return [];
      return sortedNewestFirst
        .filter((match) => opponentNamesMatch(match.opponent, nextOpponentName))
        .slice(0, 15)
        .sort((a, b) => (a.kickoffUnix ?? 0) - (b.kickoffUnix ?? 0));
    }
    if (selectedTimeframe === 'thisSeason' || selectedTimeframe === 'lastSeason') {
      const targetSeason = selectedTimeframe === 'thisSeason' ? currentSeasonYear : currentSeasonYear - 1;
      return sortedNewestFirst
        .filter((match) => {
          const kickoff = match.kickoffUnix ? new Date(match.kickoffUnix * 1000) : null;
          return getSoccerSeasonYear(kickoff) === targetSeason;
        })
        .sort((a, b) => (a.kickoffUnix ?? 0) - (b.kickoffUnix ?? 0));
    }
    const limited =
      selectedTimeframe === 'last5'
        ? sortedNewestFirst.slice(0, 5)
        : selectedTimeframe === 'last10'
          ? sortedNewestFirst.slice(0, 10)
          : selectedTimeframe === 'last15'
            ? sortedNewestFirst.slice(0, 15)
            : selectedTimeframe === 'last20'
              ? sortedNewestFirst.slice(0, 20)
              : selectedTimeframe === 'last50'
                ? sortedNewestFirst.slice(0, 50)
                : sortedNewestFirst;
    return limited.sort((a, b) => (a.kickoffUnix ?? 0) - (b.kickoffUnix ?? 0));
  }, [currentSeasonYear, filteredMatches, nextOpponentName, selectedTimeframe]);

  const chartData = useMemo(() => {
    return chartMatches.map((match) => {
      const cats = match.categories;
      const value = readPlayerMatchStatNumber(cats, selectedStatMeta.key);
      return {
        key: match.matchId,
        xKey: match.matchId,
        tickLabel: getTeamAbbrev(match.opponent),
        tickDateLabel: formatTickDate(match.kickoffUnix),
        opponent: match.opponent,
        opponentLogoUrl: match.opponentLogoUrl ?? null,
        value: value ?? 0,
        gameDate: formatMatchDate(match.kickoffUnix),
        kickoffUnix: match.kickoffUnix,
        result: match.result,
        scoreline: match.scoreline,
        venue: match.venue,
        minutes: readPlayerMatchStatNumber(cats, 'minutes_played'),
        goals: readPlayerMatchStatNumber(cats, 'goals'),
        assists: readPlayerMatchStatNumber(cats, 'assists'),
        totalShots: readPlayerMatchStatNumber(cats, 'total_shots'),
        shotsOnTarget: readPlayerMatchStatNumber(cats, 'shots_on_target'),
        keyPasses: readPlayerMatchStatNumber(cats, 'key_passes'),
        passes: readPlayerMatchStatNumber(cats, 'accurate_passes'),
        dribbles: readPlayerMatchStatNumber(cats, 'successful_dribbles'),
        tackles: readPlayerMatchStatNumber(cats, 'tackles_won'),
        interceptions: readPlayerMatchStatNumber(cats, 'interceptions'),
        duelsWon: readPlayerMatchStatNumber(cats, 'duels_won'),
        saves: readPlayerMatchStatNumber(cats, 'goalkeeper_saves'),
        conceded: readPlayerMatchStatNumber(cats, 'goals_conceded'),
        fouls: readPlayerMatchStatNumber(cats, 'fouls_committed'),
      };
    });
  }, [chartMatches, selectedStatMeta.category, selectedStatMeta.key]);

  const chartAverage = useMemo(() => average(chartData.map((row) => row.value)), [chartData]);
  const averageLineValue = chartAverage == null ? 0.5 : Math.round(chartAverage * 2) / 2;
  useEffect(() => {
    if (controlledLineValue != null && Number.isFinite(controlledLineValue)) {
      setManualLineValue(controlledLineValue);
      setLineDraft(null);
    }
  }, [controlledLineValue]);
  const lineValue =
    controlledLineValue != null && Number.isFinite(controlledLineValue)
      ? controlledLineValue
      : manualLineValue ?? averageLineValue;
  const yAxisConfig = useMemo(
    () => buildPositiveAxis(chartData.map((row) => row.value), lineValue),
    [chartData, lineValue]
  );
  // Only hide logos/labels on dense windows — keep them for this/last season.
  const hideTickDetails = selectedTimeframe === 'last50' || selectedTimeframe === 'all';
  const playerXAxisTick = useMemo(
    () => <SoccerPlayerXAxisTick data={chartData} isDark={isDark} hideTickDetails={hideTickDetails} />,
    [chartData, hideTickDetails, isDark]
  );
  const customTooltip = useCallback(
    (props: {
      active?: boolean;
      payload?: Array<{ payload?: Record<string, unknown> }>;
      coordinate?: { x?: number; y?: number };
    }) => (
      <SoccerPlayerChartTooltip
        active={props.active}
        payload={props.payload}
        coordinate={props.coordinate}
        isDark={isDark}
        statLabel={selectedStatMeta.label}
        selectedStatKey={selectedStatMeta.key}
      />
    ),
    [isDark, selectedStatMeta.key, selectedStatMeta.label]
  );

  const hrefTrimmed = String(teamHref || '').trim();
  const pkTrimmed = String(playerKey || '').trim().toLowerCase();
  const afPlayerReady = isAfPlayerId(pkTrimmed);
  const hasValidPlayerKey = Boolean(pkTrimmed && PLAYER_KEY_PARAM_RE.test(pkTrimmed));
  const playerLabel = displayName?.trim() || 'this player';

  // AF path: playerId alone is enough (NBA parity — don't wait on teamHref/roster).
  if (!afPlayerReady && !hrefTrimmed) {
    return (
      <div className={`flex h-full min-h-[220px] items-center justify-center px-4 text-center text-sm ${emptyTextClass}`}>
        Search for a player above — pick someone with cached games to load their chart.
      </div>
    );
  }

  if (!afPlayerReady && !hasValidPlayerKey) {
    return (
      <div className={`flex h-full min-h-[220px] items-center justify-center px-4 text-center text-sm ${emptyTextClass}`}>
        Use the player search above to pick a player. The chart fills once cached match rows exist for that player.
      </div>
    );
  }

  return (
    <div className="h-full w-full pt-3 pb-2 flex flex-col px-0 sm:px-1 md:px-2 overflow-hidden">
      {loading ? (
        <SoccerPlayerPropsChartSkeleton isDark={isDark} />
      ) : error ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </div>
      ) : matches.length === 0 ? (
        <div className={`flex flex-1 items-center justify-center px-4 text-center text-sm ${emptyTextClass}`}>
          No cached player-stat rows for {playerLabel} yet. Run the batch scrape for this team, then pick the player again.
        </div>
      ) : (
        <>
          <div className="mb-4 sm:mb-5 md:mb-4 mt-0 w-full max-w-full">
            <div
              className="w-full max-w-full min-w-0 overflow-x-auto overflow-y-hidden overscroll-x-contain touch-pan-x custom-scrollbar stats-slider-scrollbar"
              style={{ scrollbarWidth: 'thin' }}
            >
              <div className="inline-flex flex-nowrap gap-1.5 sm:gap-1.5 md:gap-2 pb-1 pl-2">
                {availableStatTiles.map((tile) => (
                  <StatPill
                    key={tile.id}
                    label={tile.label}
                    value={tile.id}
                    isSelected={selectedStat === tile.id}
                    onSelect={(nextId) => {
                      setSelectedStat(nextId);
                      const tileHit = availableStatTiles.find((t) => t.id === nextId);
                      if (tileHit) {
                        onSelectedStatKeyChange?.(canonicalSoccerStatKey(tileHit.key));
                      }
                    }}
                    isDark={isDark}
                    darker
                    lineCount={
                      statLineCounts?.[canonicalSoccerStatKey(tile.key)] ??
                      statLineCounts?.[tile.key]
                    }
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-2 sm:space-y-3 md:space-y-4 mb-2 sm:mb-3 md:mb-4 lg:mb-6">
            <div className="flex items-center flex-wrap gap-1 sm:gap-2 md:gap-3 pl-0 sm:pl-0 ml-0 sm:ml-1">
              {slotLeftOfLine}
              <input
                id="betting-line-input"
                key={`line-${selectedStat}`}
                type="number"
                step={0.5}
                value={lineDraft ?? String(lineValue)}
                min={0}
                onChange={(e) => {
                  const text = e.target.value;
                  setLineDraft(text);
                  const next = Number(text);
                  if (Number.isFinite(next)) {
                    setManualLineValue(next);
                    try {
                      window.dispatchEvent(new CustomEvent('transient-line', { detail: { value: next } }));
                    } catch {
                      /* ignore */
                    }
                  }
                }}
                onBlur={() => {
                  const parsed = Number(lineDraft ?? lineValue);
                  if (Number.isFinite(parsed)) setManualLineValue(parsed);
                  setLineDraft(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                className="w-20 sm:w-20 md:w-22 px-2.5 py-1.5 bg-white dark:bg-gray-900 dark:border-gray-700 border border-gray-300 rounded-lg text-sm font-medium text-gray-900 dark:text-white text-center focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
                aria-label={`Set line value for ${selectedStatMeta.label}`}
              />
              <div className="relative" ref={timeframeDropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsTimeframeDropdownOpen((prev) => !prev)}
                  className="w-20 px-2 py-1.5 h-[32px] bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-center flex items-center justify-center hover:bg-gray-50 dark:hover:bg-gray-600"
                >
                  <span className="truncate">{getTimeframeLabel(selectedTimeframe)}</span>
                  <svg className="w-3 h-3 flex-shrink-0 ml-0.5 sm:ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {isTimeframeDropdownOpen ? (
                  <div className="absolute top-full right-0 mt-1 w-20 bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg z-50 max-h-64 overflow-y-auto">
                    {TIMEFRAME_OPTIONS.map((timeframe) => (
                      <button
                        key={timeframe}
                        type="button"
                        onClick={() => {
                          setSelectedTimeframe(timeframe);
                          setIsTimeframeDropdownOpen(false);
                        }}
                        className={`w-full px-2 py-1.5 text-xs font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 first:rounded-t-lg last:rounded-b-lg ${
                          selectedTimeframe === timeframe
                            ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                            : 'text-gray-900 dark:text-white'
                        }`}
                      >
                        {getTimeframeLabel(timeframe)}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="relative sm:ml-auto" ref={competitionDropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsCompetitionDropdownOpen((prev) => !prev)}
                  className={`w-36 sm:w-40 px-2 py-1.5 h-[32px] bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-center flex items-center justify-center hover:bg-gray-50 dark:hover:bg-gray-600 ${
                    isCompetitionDropdownOpen ? 'bg-purple-100 dark:bg-purple-900/30 border-purple-300 dark:border-purple-600 shadow-[0_0_15px_rgba(139,92,246,0.5)] dark:shadow-[0_0_15px_rgba(139,92,246,0.7)]' : ''
                  }`}
                >
                  <span className="truncate">{selectedCompetitionLabel}</span>
                  <svg className="w-3 h-3 flex-shrink-0 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {isCompetitionDropdownOpen ? (
                  <div className="absolute top-full right-0 mt-1 w-56 bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg z-50 max-h-64 overflow-y-auto">
                    {[
                      {
                        key: 'all',
                        label: `All competitions (${competitionOptions.reduce((sum, option) => sum + option.count, 0)})`,
                      },
                      ...competitionOptions.map((option) => ({
                        key: option.key,
                        label: `${option.label} (${option.count})`,
                      })),
                    ].map((option) => (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => {
                          setSelectedCompetition(option.key);
                          setIsCompetitionDropdownOpen(false);
                        }}
                        className={`w-full px-2 py-1.5 text-xs font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 first:rounded-t-lg last:rounded-b-lg ${
                          selectedCompetition === option.key
                            ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                            : 'text-gray-900 dark:text-white'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-0 relative">
            {chartData.length === 0 ? (
              <div className="h-full w-full flex items-center justify-center p-4">
                <p className={`text-sm ${emptyTextClass}`}>
                  {selectedTimeframe === 'h2h'
                    ? nextOpponentName?.trim()
                      ? 'No cached H2H matches found for the upcoming opponent'
                      : 'No upcoming opponent found for H2H timeframe'
                    : `No chart data for ${selectedStatMeta.label}.`}
                </p>
              </div>
            ) : (
              <SimpleChart
                key={`soccer-player-chart-${selectedStat}-${selectedTimeframe}`}
                chartData={chartData}
                yAxisConfig={yAxisConfig}
                isDark={isDark}
                bettingLine={lineValue}
                selectedStat={selectedStatMeta.key}
                selectedTimeframe={selectedTimeframe}
                disableBarAnimation={false}
                barAnimationDuration={180}
                chartAnimationKey={`${selectedStat}-${selectedTimeframe}-${chartData.map((row) => row.xKey).join('|')}`}
                customXAxisTick={playerXAxisTick}
                customTooltip={customTooltip}
                yAxisTickFormatter={(value) => String(Math.round(value))}
                centerAverageOverlay={true}
                averageOverlayLowerOnMobile={true}
                desktopChartLeftInset={24}
                desktopChartRightInset={8}
                desktopChartRightMargin={8}
                yAxisWidth={26}
                xAxisHeight={hideTickDetails ? 28 : 56}
                chartBottomMargin={8}
                hideBarValueLabels={selectedTimeframe === 'all'}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}
