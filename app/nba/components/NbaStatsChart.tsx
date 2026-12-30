'use client';

import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { NbaGameFilterDataItem } from '@/app/nba/components/NbaGameFilters';
import { isLineInputFocused, writeLineInputValue } from '@/lib/bettingLineInput';
import SimpleChart from '@/app/nba/research/dashboard/components/charts/SimpleChart';
import StatPill from '@/app/nba/research/dashboard/components/ui/StatPill';
import NbaXAxisTick from '@/app/nba/components/NbaXAxisTick';
import {
  matchesRestDaysMode,
  restDaysBySourceIndex,
  type ChartRestDaysMode,
} from '@/lib/chartRestDays';
import {
  NBA_CURRENT_SEASON_YEAR,
  NBA_SHOT_CHART_SEASON_YEAR,
  getNbaClubByCode,
  resolveNbaClub,
  resolveNbaClubName,
  normalizeTeamKey,
  nbaTeamCode,
} from '@/lib/nba/dash/teams';
import { normalizeAbbr } from '@/lib/nbaAbbr';
import {
  NBA_TEAM_QUARTER_STAT_KEYS,
  NBA_TEAM_STAT_OPTIONS,
} from '@/lib/nba/dash/teamGameLogsShared';
import {
  isNbaPlayerQuarterStat,
  isNbaQuarterParentStat,
  nbaPlayerQuarterKeysForParent,
  nbaPlayerQuarterStatKey,
  parseNbaPlayerQuarterStat,
  type NbaQuarterParentStat,
} from '@/lib/nba/dash/pbpShared';
import {
  resolveNbaSteTeamCode,
  type NbaSteStatsPayload,
} from '@/lib/nba/dash/teamSteStatsShared';
import {
  buildUpcomingOpponentRanks,
  buildUpcomingTeamAllowed,
  buildSteReboundSplitTeamAllowed,
  dvpMetricsForStat,
  estimateUpcomingFromLogs,
  familyOfStat,
  formatDvpAllowedValue,
  pickHighestScoringShotZone,
  steMetricForSelectedStat,
  type UpcomingGameBarContext,
  type UpcomingRankRow,
  type UpcomingTeamAllowed,
} from '@/lib/charts/upcomingGameBar';
import { secondAxisIsDrawn } from '@/components/charts/supportingPlotLayout';
import {
  UpcomingGameTooltipCard,
  upcomingGhostBarValue,
} from '@/components/charts/UpcomingGameTooltip';
import {
  fetchNbaDvpAllowedForOpponent,
  fetchNbaDvpRanksForOpponent,
} from '@/lib/nba/dvpRankClient';

type NbaAdvancedFilterKey =
  | 'dvp_rank'
  | 'minutes'
  | 'rank_points'
  | 'rank_rebounds'
  | 'rank_assists'
  | 'rank_steals'
  | 'rank_blocks'
  | 'rank_threes'
  | null;
type NbaSplitResultFilter = 'all' | 'wins' | 'losses';
const NBA_ADVANCED_OPPONENT_RANK_FILTERS: Array<{
  key: Exclude<NbaAdvancedFilterKey, 'dvp_rank' | 'minutes' | null>;
  label: string;
  oaStatCode: string;
}> = [
  { key: 'rank_points', label: 'Points', oaStatCode: 'PTS' },
  { key: 'rank_rebounds', label: 'Rebounds', oaStatCode: 'REB' },
  { key: 'rank_assists', label: 'Assists', oaStatCode: 'AST' },
  { key: 'rank_steals', label: 'Steals', oaStatCode: 'STL' },
  { key: 'rank_blocks', label: 'Blocks', oaStatCode: 'BLK' },
  { key: 'rank_threes', label: '3PM', oaStatCode: '3PM' },
];
const NBA_ADVANCED_FILTER_OPTIONS: { key: NbaAdvancedFilterKey; label: string }[] = [
  { key: 'minutes', label: 'Minutes' },
  { key: 'dvp_rank', label: 'DVP Rank' },
  ...NBA_ADVANCED_OPPONENT_RANK_FILTERS.map(({ key, label }) => ({ key, label })),
];

function isOpponentRankAdvancedFilter(
  key: NbaAdvancedFilterKey
): key is Exclude<NbaAdvancedFilterKey, 'dvp_rank' | 'minutes' | null> {
  return key != null && key.startsWith('rank_');
}

const CHART_STAT_TO_ADVANCED_OPPONENT_FILTER: Record<
  string,
  Exclude<NbaAdvancedFilterKey, 'dvp_rank' | 'minutes' | null>
> = {
  points: 'rank_points',
  q1_pts: 'rank_points',
  q2_pts: 'rank_points',
  q3_pts: 'rank_points',
  q4_pts: 'rank_points',
  rebounds: 'rank_rebounds',
  q1_reb: 'rank_rebounds',
  q2_reb: 'rank_rebounds',
  q3_reb: 'rank_rebounds',
  q4_reb: 'rank_rebounds',
  assists: 'rank_assists',
  q1_ast: 'rank_assists',
  q2_ast: 'rank_assists',
  q3_ast: 'rank_assists',
  q4_ast: 'rank_assists',
  steals: 'rank_steals',
  blocks: 'rank_blocks',
  threeMade: 'rank_threes',
};

/** Same order as NBA `PLAYER_STAT_OPTIONS` (app/nba/research/dashboard/constants.ts), then NBA-only extras. */
const STAT_PRIORITY = [
  'minutes',
  'points',
  'rebounds',
  'assists',
  'pra',
  'pr',
  'pa',
  'ra',
  'threeMade',
  'threePct',
  'fgMade',
  'fgAttempted',
  'steals',
  'blocks',
  'offensiveRebounds',
  'defensiveRebounds',
  'fgPct',
  'ftMade',
  'ftAttempted',
  'ftPct',
  'turnovers',
  'fouls',
  // NBA extras (not on NBA player pill rail)
  'threeAttempted',
  'twoMade',
  'twoAttempted',
  'twoPct',
];
const META_SKIP = new Set(['season', 'game_number', 'matchId', 'date', 'game_date', 'opponent', 'opponentCode', 'isHome', 'team', 'teamCode', 'result', 'venue', 'round', '__nbaGameIndex']);
/** Hidden from the main chart pill rail (everything after 2P%, plus unused %). */
const STATS_HIDDEN = new Set<string>([
  'possessions',
  'trebPct',
  'orebPct',
  'drebPct',
  'trebOnCourt',
  'orebOnCourt',
  'drebOnCourt',
  // After 2P% — keep off the main chart
  'plusMinus',
  'efficiency',
  'tsPct',
  'pace',
  'stocks',
  'potentialRebounds',
  'potentialOffRebounds',
  'potentialDefRebounds',
  'potentialAssists',
  'touches',
  'passes',
  'secondaryAssists',
  'ftAssists',
  'usgPct',
  'offRtg',
  'defRtg',
  'pointsPaint',
  'pointsFastBreak',
  'pointsSecondChance',
  'contestedFga',
  'uncontestedFga',
  'deflections',
  'distanceMiles',
]);
const PCT_STATS = new Set(['fgPct', 'twoPct', 'threePct', 'ftPct', 'usgPct', 'tsPct', 'trebPct', 'orebPct', 'drebPct']);
const TIMEFRAME_OPTIONS = ['last5', 'last10', 'last15', 'last20', 'last50', 'h2h', 'season2026', 'season2025', 'season2024', 'season2023'] as const;

function quarterPickerOptions(parent: NbaQuarterParentStat) {
  return ([1, 2, 3, 4] as const).map((n) => ({ n, key: nbaPlayerQuarterStatKey(parent, n) }));
}

type NbaTooltipStats = {
  pts: number;
  reb: number;
  ast: number;
  stl: number;
  blk: number;
  min: number;
  oreb: number;
  dreb: number;
  fgm: number;
  fga: number;
  fg3m: number;
  fg3a: number;
  ftm: number;
  fta: number;
  turnover: number;
  pf: number;
  /** Rebound chances (potential rebounds), at least `reb`; null when not tracked. */
  rebChances: number | null;
  /** Potential assists, at least `ast`; null when not tracked. */
  astChances: number | null;
};

const NBA_TOOLTIP_SHOOTING_STATS = new Set([
  'points',
  'threeMade',
  'threeAttempted',
  'threePct',
  'fgMade',
  'fgAttempted',
  'fgPct',
  'ftMade',
  'ftAttempted',
  'ftPct',
  'twoMade',
  'twoAttempted',
  'twoPct',
  'tsPct',
  'q1_pts',
  'q2_pts',
  'q3_pts',
  'q4_pts',
]);

const NBA_TOOLTIP_REBOUND_STATS = new Set([
  'rebounds',
  'offensiveRebounds',
  'defensiveRebounds',
  'trebPct',
  'orebPct',
  'drebPct',
  'q1_reb',
  'q2_reb',
  'q3_reb',
  'q4_reb',
]);

const NBA_TOOLTIP_ASSIST_STATS = new Set([
  'assists',
  'q1_ast',
  'q2_ast',
  'q3_ast',
  'q4_ast',
]);

function formatMinutesApostrophe(minutes: number | null | undefined): string {
  if (minutes == null || !Number.isFinite(minutes)) return "0'";
  return `${Math.round(minutes)}'`;
}

function madeAttempted(made: number, attempted: number): string {
  const pct = attempted > 0 ? ` (${Math.round((made / attempted) * 100)}%)` : '';
  return `${made}/${attempted}${pct}`;
}

/** Same hover rows as NBA CustomChartTooltip, mapped to NBA stat keys. */
function nbaTooltipStatRows(
  selectedStat: string | undefined,
  stats: NbaTooltipStats
): Array<{ label: string; value: string }> {
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Minutes', value: formatMinutesApostrophe(stats.min) },
  ];
  const stat = selectedStat || '';
  if (NBA_TOOLTIP_SHOOTING_STATS.has(stat)) {
    rows.push({ label: 'Points', value: String(Number(stats.pts || 0)) });
    rows.push({ label: 'FT Made', value: madeAttempted(stats.ftm, stats.fta) });
    rows.push({ label: '3PT Made', value: madeAttempted(stats.fg3m, stats.fg3a) });
    rows.push({ label: 'FG Made', value: madeAttempted(stats.fgm, stats.fga) });
  } else if (NBA_TOOLTIP_ASSIST_STATS.has(stat)) {
    rows.push({ label: 'Assists', value: String(Number(stats.ast || 0)) });
    if (stats.astChances != null) rows.push({ label: 'Pot. Assists', value: String(stats.astChances) });
  } else if (NBA_TOOLTIP_REBOUND_STATS.has(stat)) {
    rows.push({ label: 'OREB', value: String(Number(stats.oreb || 0)) });
    rows.push({ label: 'DREB', value: String(Number(stats.dreb || 0)) });
    if (stats.rebChances != null) rows.push({ label: 'Reb Chances', value: String(stats.rebChances) });
  } else {
    rows.push({ label: 'Points', value: String(Number(stats.pts || 0)) });
    rows.push({ label: 'Rebounds', value: String(Number(stats.reb || 0)) });
    rows.push({ label: 'Assists', value: String(Number(stats.ast || 0)) });
  }
  rows.push({ label: 'Fouls', value: String(Number(stats.pf || 0)) });
  return rows;
}

interface NbaChartTooltipProps {
  active?: boolean;
  payload?: any[];
  coordinate?: { x: number; y: number };
  isDark: boolean;
  selectedStatLabel: string;
  selectedStat?: string;
  mode?: 'player' | 'team';
  gamePropsTeam?: string | null;
  perGameFilterData?: NbaGameFilterDataItem[] | null;
}

function NbaChartTooltip({ active, payload, coordinate, isDark, selectedStatLabel, selectedStat, mode = 'player', gamePropsTeam, perGameFilterData }: NbaChartTooltipProps) {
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
  const point = payload[0]?.payload as
    | {
        round?: string;
        opponent?: string;
        result?: string;
        value?: number;
        gameDate?: string;
        sourceGameIndex?: number | null;
        venue?: string;
        minutes?: number | null;
        stats?: NbaTooltipStats;
      }
    | undefined;
  if (!point) return null;

  const tooltipBg = isDark ? '#1f2937' : '#ffffff';
  const tooltipText = isDark ? '#ffffff' : '#000000';
  const tooltipBorder = isDark ? '#374151' : '#e5e7eb';
  const labelColor = isDark ? '#9ca3af' : '#6b7280';
  const winColor = isDark ? '#10b981' : '#059669';
  const lossColor = isDark ? '#ef4444' : '#dc2626';

  const upcomingCtx = (point as { upcomingContext?: UpcomingGameBarContext }).upcomingContext;
  const isUpcomingPoint = Boolean((point as { isUpcoming?: boolean }).isUpcoming);

  let minutesVal: number | null = null;
  if (Array.isArray(perGameFilterData) && typeof point.sourceGameIndex === 'number') {
    const match = perGameFilterData.find((row) => row.gameIndex === point.sourceGameIndex);
    if (match) minutesVal = match.minutes ?? null;
  }
  // Fallback: minutes attached on chart row
  if (minutesVal == null && typeof (point as { minutes?: unknown }).minutes === 'number') {
    minutesVal = (point as { minutes: number }).minutes;
  }

  // Date formatting: day/month/year (AU-style)
  let dateShort = point.gameDate ?? '';
  if (point.gameDate) {
    const ts = Date.parse(point.gameDate);
    if (!Number.isNaN(ts)) {
      const d = new Date(ts);
      const day = String(d.getDate()).padStart(2, '0');
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const year = String(d.getFullYear());
      dateShort = `${day}/${month}/${year}`;
    }
  }

  const getTooltipPosition = () => {
    const currentPosition = mousePosition ?? (coordinate ? { x: coordinate.x, y: coordinate.y } : null);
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

  if (isUpcomingPoint && upcomingCtx) {
    const upcomingTooltip = (
      <UpcomingGameTooltipCard
        ctx={upcomingCtx}
        isDark={isDark}
        isMobile={isMobile}
        style={{
          zIndex: 999999,
          position: 'fixed',
          left: position.left,
          top: position.top,
          transform: 'none',
        }}
      />
    );
    const shouldRenderUpcoming =
      typeof window !== 'undefined' && active && (mousePosition ?? (isMobile && coordinate));
    if (shouldRenderUpcoming) return createPortal(upcomingTooltip, document.body);
    return null;
  }

  const isWin = point.result?.toLowerCase().startsWith('w');
  const resultColor = point.result ? (isWin ? winColor : lossColor) : labelColor;

  // Derive W/L by margin from result string (e.g. "Win 145-83").
  let gameResultLabel: string | null = null;
  if (point.result) {
    const raw = String(point.result);
    const lower = raw.toLowerCase();
    // Try to parse scores like "Win 145-83" or "Loss 83-90"
    const scoreMatch = raw.match(/(\d+)\s*[-–]\s*(\d+)/);
    if (scoreMatch) {
      const a = parseInt(scoreMatch[1], 10);
      const b = parseInt(scoreMatch[2], 10);
      if (Number.isFinite(a) && Number.isFinite(b) && a !== b) {
        const margin = Math.abs(a - b);
        const inferredWin = lower.includes('win') || a > b;
        gameResultLabel = inferredWin ? `W by ${margin}` : `L by ${margin}`;
      }
    }
    // Fallback if we couldn't parse scores
    if (!gameResultLabel) {
      if (lower.includes('won by') || lower.includes('lost by')) {
        const cleaned = raw.trim();
        // Normalise to W/L by N
        const marginMatch = cleaned.match(/(\d+)\s*$/);
        const margin = marginMatch ? parseInt(marginMatch[1], 10) : null;
        if (!Number.isNaN(margin as number) && margin != null) {
          gameResultLabel = lower.includes('won') ? `W by ${margin}` : `L by ${margin}`;
        } else {
          gameResultLabel = lower.includes('won') ? 'W' : 'L';
        }
      } else if (lower.includes('win')) {
        gameResultLabel = 'W';
      } else if (lower.includes('loss') || lower.includes('lost')) {
        gameResultLabel = 'L';
      } else {
        gameResultLabel = raw;
      }
    }
  }

  const tooltipStyle: React.CSSProperties = {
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

  const isMoneylineStat =
    selectedStat === 'moneyline' || /^q[1-4]_moneyline$/.test(selectedStat || '');
  const stats = point.stats;
  let formattedValue = '-';
  if (selectedStat === 'threeMade' && stats) {
    formattedValue = `${stats.fg3m}/${stats.fg3a}`;
  } else if (selectedStat === 'rebounds' && stats?.rebChances != null) {
    formattedValue = `${stats.reb}/${stats.rebChances}`;
  } else if (selectedStat === 'assists' && stats?.astChances != null) {
    formattedValue = `${stats.ast}/${stats.astChances}`;
  } else if (typeof point.value === 'number') {
    if (isMoneylineStat) {
      formattedValue = point.value >= 1 ? 'W' : 'L';
    } else if (PCT_STATS.has(selectedStat || '')) {
      formattedValue = `${point.value.toFixed(1)}%`;
    } else {
      formattedValue = Number.isInteger(point.value) ? String(point.value) : point.value.toFixed(1);
    }
  }

  const statRows =
    mode === 'player' && stats
      ? nbaTooltipStatRows(selectedStat, {
          ...stats,
          min: minutesVal ?? stats.min,
        })
      : [];
  const teamScoreMatch = String(point.result || '').match(/(\d+)\s*[-–]\s*(\d+)/);
  const teamScoreLine =
    mode === 'team' && teamScoreMatch
      ? `${gamePropsTeam || 'Team'} ${teamScoreMatch[1]} - ${teamScoreMatch[2]} ${point.opponent || ''}`.trim()
      : null;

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
            {point.opponent ? `vs ${point.opponent}` : dateShort ? '' : '-'}
          </div>
        </div>
        {gameResultLabel && (
          <span
            style={{
              flexShrink: 0,
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.02em',
              color: resultColor,
              backgroundColor: isWin ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.16)',
              padding: '4px 8px',
              borderRadius: 999,
              lineHeight: 1,
            }}
          >
            {gameResultLabel}
          </span>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: 12,
          marginBottom: statRows.length || teamScoreLine ? 10 : 0,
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
          {selectedStatLabel}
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

      {teamScoreLine && (
        <div style={{ fontSize: 13, color: tooltipText, marginBottom: statRows.length ? 8 : 0 }}>
          {/^q[1-4]_/.test(selectedStat || '') ? `Q${selectedStat?.charAt(1)}: ` : ''}
          {teamScoreLine}
        </div>
      )}

      {statRows.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
          {statRows.map((row) => (
            <div
              key={row.label}
              style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}
            >
              <span style={{ color: labelColor }}>{row.label}:</span>
              <span style={{ color: tooltipText, fontWeight: 500 }}>{row.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );

  const shouldRender = typeof window !== 'undefined' && active && (mousePosition ?? (isMobile && coordinate));
  if (shouldRender) {
    return createPortal(tooltipContent, document.body);
  }
  return null;
}

function formatStatLabel(key: string): string {
  // Labels aligned with NBA PLAYER_STAT_OPTIONS / TEAM_STAT_OPTIONS where possible.
  const map: Record<string, string> = {
    moneyline: 'MONEYLINE',
    spread: 'SPREAD',
    total_pts: 'TOTAL PTS',
    home_total: 'HOME TOTAL',
    away_total: 'AWAY TOTAL',
    first_half_total: '1H TOTAL',
    second_half_total: '2H TOTAL',
    q1_moneyline: 'Q1 ML',
    q1_total: 'Q1 TOTAL',
    q2_moneyline: 'Q2 ML',
    q2_total: 'Q2 TOTAL',
    q3_moneyline: 'Q3 ML',
    q3_total: 'Q3 TOTAL',
    q4_moneyline: 'Q4 ML',
    q4_total: 'Q4 TOTAL',
    minutes: 'MINS',
    points: 'PTS',
    rebounds: 'REB',
    assists: 'AST',
    pra: 'PRA',
    pr: 'PR',
    pa: 'PA',
    ra: 'RA',
    threeMade: '3PM',
    threeAttempted: '3PA',
    threePct: '3P%',
    q1_pts: 'Q1 PTS',
    q2_pts: 'Q2 PTS',
    q3_pts: 'Q3 PTS',
    q4_pts: 'Q4 PTS',
    q1_reb: 'Q1 REB',
    q2_reb: 'Q2 REB',
    q3_reb: 'Q3 REB',
    q4_reb: 'Q4 REB',
    q1_ast: 'Q1 AST',
    q2_ast: 'Q2 AST',
    q3_ast: 'Q3 AST',
    q4_ast: 'Q4 AST',
    fgMade: 'FGM',
    fgAttempted: 'FGA',
    steals: 'STL',
    blocks: 'BLK',
    offensiveRebounds: 'OREB',
    defensiveRebounds: 'DREB',
    fgPct: 'FG%',
    ftMade: 'FTM',
    ftAttempted: 'FTA',
    ftPct: 'FT%',
    turnovers: 'TO',
    fouls: 'PF',
    twoMade: '2PM',
    twoAttempted: '2PA',
    twoPct: '2P%',
    plusMinus: '+/-',
    efficiency: 'EFF',
    usgPct: 'USG%',
    tsPct: 'TS%',
    trebPct: 'TREB%',
    orebPct: 'OREB%',
    drebPct: 'DREB%',
    pace: 'PACE',
    stocks: 'STOCKS',
    potentialRebounds: 'POT REB',
    potentialOffRebounds: 'POT OREB',
    potentialDefRebounds: 'POT DREB',
    potentialAssists: 'POT AST',
    touches: 'TOUCHES',
    passes: 'PASSES',
    secondaryAssists: '2ND AST',
    ftAssists: 'FT AST',
    offRtg: 'ORTG',
    defRtg: 'DRTG',
    pointsPaint: 'PAINT PTS',
    pointsFastBreak: 'FB PTS',
    pointsSecondChance: '2ND CH PTS',
    contestedFga: 'CONT FGA',
    uncontestedFga: 'OPEN FGA',
    deflections: 'DEFL',
    distanceMiles: 'MILES',
  };
  if (map[key]) return map[key];
  return key
    .replace(/_/g, ' ')
    .replace(/([A-Z])/g, ' $1')
    .replace(/^\w/, (c) => c.toUpperCase())
    .trim();
}

function toNumericValue(v: unknown): number | null {
  if (typeof v === 'number' && !Number.isNaN(v)) return v;
  if (typeof v === 'string') {
    const n = parseFloat(v);
    if (!Number.isNaN(n)) return n;
  }
  return null;
}

/** Shooting % may arrive as 0–1; chart as 0–100. */
/** Advanced/tracking stats that BDL leaves blank for some games; those games are skipped, not charted as 0. */
const NBA_TRACKED_PLAYER_STATS = new Set([
  'usgPct', 'tsPct', 'trebPct', 'orebPct', 'drebPct', 'pace', 'offRtg', 'defRtg', 'possessions',
  'potentialRebounds', 'potentialOffRebounds', 'potentialDefRebounds', 'potentialAssists',
  'touches', 'passes', 'secondaryAssists', 'ftAssists', 'contestedFga', 'uncontestedFga', 'deflections',
  'pointsPaint', 'pointsFastBreak', 'pointsSecondChance', 'distanceMiles',
]);

function toChartStatValue(stat: string, raw: unknown, row?: Record<string, unknown>): number {
  if (row && (stat === 'pr' || stat === 'pa' || stat === 'ra' || stat === 'pra')) {
    const pts = toNumericValue(row.points) ?? 0;
    const reb = toNumericValue(row.rebounds) ?? 0;
    const ast = toNumericValue(row.assists) ?? 0;
    const existing = toNumericValue(raw);
    if (existing != null && existing > 0) return existing;
    if (stat === 'pra') return pts + reb + ast;
    if (stat === 'pr') return pts + reb;
    if (stat === 'pa') return pts + ast;
    if (stat === 'ra') return reb + ast;
  }
  if (row && stat === 'efficiency') {
    const existing = toNumericValue(raw);
    if (existing != null) return existing;
    const pts = toNumericValue(row.points) ?? 0;
    const reb = toNumericValue(row.rebounds) ?? 0;
    const ast = toNumericValue(row.assists) ?? 0;
    const stl = toNumericValue(row.steals) ?? 0;
    const blk = toNumericValue(row.blocks) ?? 0;
    const fgm = toNumericValue(row.fgMade) ?? 0;
    const fga = toNumericValue(row.fgAttempted) ?? 0;
    const ftm = toNumericValue(row.ftMade) ?? 0;
    const fta = toNumericValue(row.ftAttempted) ?? 0;
    const to = toNumericValue(row.turnovers) ?? 0;
    return pts + reb + ast + stl + blk - (fga - fgm) - (fta - ftm) - to;
  }
  const n = toNumericValue(raw) ?? 0;
  if (PCT_STATS.has(stat) && n <= 1) return n * 100;
  // Minutes are fractional; round to whole numbers for the chart.
  if (stat === 'minutes') return Math.round(n);
  return n;
}

function normalizeTeamName(value: string): string {
  return normalizeTeamKey(value);
}

function normalizeLogoUrl(url: string): string {
  const raw = String(url || '').trim();
  if (!raw) return '';
  return raw.replace(/^http:\/\//i, 'https://');
}

function extractVenueFromGameLog(game: Record<string, unknown>): string {
  const candidates = [
    game.venue,
    game.ground,
    game.stadium,
    game.location,
    game.match_venue,
    game.game_venue,
  ];
  for (const value of candidates) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  // Pseudo-venues from home/away when no venue string
  if (typeof game.isHome === 'boolean') return game.isHome ? 'Home' : 'Away';
  return '';
}

function getGameOutcome(resultRaw: unknown): 'wins' | 'losses' | null {
  const result = String(resultRaw ?? '').trim().toLowerCase();
  if (!result) return null;
  if (result.startsWith('w') || result.includes('win') || result.includes('won')) return 'wins';
  if (result.startsWith('l') || result.includes('loss') || result.includes('lost')) return 'losses';
  return null;
}

function parseRoundIndex(round: unknown): number {
  const text = String(round ?? '').trim().toUpperCase();
  if (!text) return Number.POSITIVE_INFINITY;
  const match = text.match(/(?:ROUND|R)?\s*(\d+)/);
  if (match) return parseInt(match[1], 10);

  // Finals ordering after regular rounds so "last X" includes recent finals.
  if (/\b(GF|GRAND\s*FINAL)\b/.test(text)) return 29;
  if (/\b(PF|PRELIM)\b/.test(text)) return 28;
  if (/\b(SF|SEMI)\b/.test(text)) return 27;
  if (/\b(QF|QUAL)\b/.test(text)) return 26;
  if (/\b(EF|ELIM)\b/.test(text)) return 25;

  return Number.POSITIVE_INFINITY;
}

export type NbaChartTimeframe = (typeof TIMEFRAME_OPTIONS)[number];

interface NbaStatsChartProps {
  stats: Record<string, string | number>;
  gameLogs?: Array<Record<string, unknown>>;
  allGameLogs?: Array<Record<string, unknown>>;
  isDark: boolean;
  logoByTeam?: Record<string, string>;
  isLoading?: boolean;
  hasSelectedPlayer?: boolean;
  mode?: 'player' | 'team';
  apiErrorHint?: string | null;
  teammateFilterName?: string | null;
  withWithoutMode?: 'with' | 'without';
  setTeammateFilterName?: (name: string | null) => void;
  setWithWithoutMode?: (mode: 'with' | 'without') => void;
  season?: number;
  clearTeammateFilter?: () => void;
  /** Roster used to resolve teammate names → playerIds for with/without. */
  rosterPlayers?: Array<{ name: string; playerId: string | null; team?: string | null }>;
  /** When provided, chart timeframe is controlled by parent (e.g. to sync Supporting stats). */
  selectedTimeframe?: NbaChartTimeframe;
  onTimeframeChange?: (timeframe: NbaChartTimeframe) => void;
  /** When provided, the currently selected main stat is controlled by the parent (e.g. AFL page). */
  selectedStat?: string;
  /** Called when the selected stat changes (e.g. to show TOG/Kicks/Handballs toggle when Disposals). Required when selectedStat is controlled. */
  onSelectedStatChange?: (stat: string) => void;
  /** Advanced filter toggle (inline with chart, like NBA). */
  showAdvancedFilters?: boolean;
  setShowAdvancedFilters?: (show: boolean) => void;
  nbaGameFilters?: import('@/app/nba/components/NbaGameFilters').NbaGameFiltersState;
  setNbaGameFilters?: (f: import('@/app/nba/components/NbaGameFilters').NbaGameFiltersState) => void;
  perGameFilterData?: import('@/app/nba/components/NbaGameFilters').NbaGameFilterDataItem[] | null;
  playerPositionForFilters?: string | null;
  /** Renders to the left of the "Line" label (e.g. bookmaker selector). */
  slotLeftOfLine?: React.ReactNode;
  /** Renders on the far right of the controls row (e.g. Team filter). */
  slotRightOfControls?: React.ReactNode;
  /** When set, syncs the chart line to this value (e.g. from selected bookmaker's line). */
  externalLineValue?: number | null;
  /** Upcoming opponent (official name). When H2H is selected, chart shows only games vs this opponent. */
  nextOpponent?: string | null;
  /** ISO tipoff for the dashed upcoming bar. */
  nextGameTipoff?: string | Date | null;
  /** true = player's/team's next game is at home. */
  nextGameIsHome?: boolean | null;
  /** Team/player spread for upcoming game tooltip. */
  nextGameSpread?: number | null;
  /** Game total for upcoming game tooltip. */
  nextGameTotal?: number | null;
  /** Selected team name (for STE lookups / home-away context). */
  selectedTeamName?: string | null;
  /** In team (game props) mode, chart is for this team vs various opponents. Used for Team dropdown + H2H. */
  gamePropsTeam?: string | null;
  /** Increment/change to force-close chart UI controls (splits/advanced) on context changes. */
  uiResetToken?: string | number;
  /** Free accounts opened from a prop can only keep that stat selected. */
  lockOtherStats?: boolean;
  /** Distinct odds lines per stat pill. Hidden when a stat has none. */
  statLineCounts?: Record<string, number>;
  /** Games currently plotted (after splits + timeframe), oldest→newest — keeps Supporting stats aligned. */
  onVisibleGameLogsChange?: (logs: Array<Record<string, unknown>>) => void;
  /** Whether the right-hand axis is drawn (keeps supporting stats lined up with these bars). */
  onSecondAxisVisibleChange?: (visible: boolean) => void;
}

export function NbaStatsChart({
  stats,
  gameLogs = [],
  allGameLogs = [],
  isDark,
  logoByTeam: externalLogoByTeam,
  isLoading,
  hasSelectedPlayer,
  mode = 'player',
  apiErrorHint,
  teammateFilterName,
  withWithoutMode = 'with',
  setTeammateFilterName,
  setWithWithoutMode,
  season = NBA_CURRENT_SEASON_YEAR,
  clearTeammateFilter,
  rosterPlayers = [],
  selectedStat: selectedStatProp,
  selectedTimeframe: controlledTimeframe,
  onTimeframeChange,
  onSelectedStatChange,
  showAdvancedFilters = false,
  setShowAdvancedFilters,
  nbaGameFilters,
  setNbaGameFilters,
  perGameFilterData = null,
  playerPositionForFilters = null,
  slotLeftOfLine = null,
  slotRightOfControls = null,
  externalLineValue = null,
  nextOpponent = null,
  nextGameTipoff = null,
  nextGameIsHome = null,
  nextGameSpread = null,
  nextGameTotal = null,
  selectedTeamName = null,
  gamePropsTeam = null,
  uiResetToken,
  lockOtherStats = false,
  statLineCounts,
  onVisibleGameLogsChange,
  onSecondAxisVisibleChange,
}: NbaStatsChartProps) {
  const [chartLogoByTeam, setChartLogoByTeam] = useState<Record<string, string>>({});
  const [teammateGameKeys, setTeammateGameKeys] = useState<Set<string>>(new Set());
  const [teammateKeysReady, setTeammateKeysReady] = useState(false);
  const [upcomingRanks, setUpcomingRanks] = useState<UpcomingRankRow[]>([]);
  const [upcomingTeamAllowedRows, setUpcomingTeamAllowedRows] = useState<UpcomingTeamAllowed[]>([]);
  const [upcomingExpectedPace, setUpcomingExpectedPace] = useState<number | null>(null);
  const [internalTimeframe, setInternalTimeframe] =
    useState<NbaChartTimeframe>('last10');
  const [selectedAdvancedFilter, setSelectedAdvancedFilter] = useState<NbaAdvancedFilterKey>(null);
  const resetAdvancedRanges = useCallback(() => {
    if (!nbaGameFilters || !setNbaGameFilters) return;
    setNbaGameFilters({
      ...nbaGameFilters,
      dvpRankMin: null,
      dvpRankMax: null,
      opponentRankMin: null,
      opponentRankMax: null,
      minutesMin: null,
      minutesMax: null,
    });
  }, [nbaGameFilters, setNbaGameFilters]);
  const selectedTimeframe = controlledTimeframe ?? internalTimeframe;
  const setSelectedTimeframe = useCallback(
    (t: NbaChartTimeframe) => {
      if (onTimeframeChange) onTimeframeChange(t);
      if (controlledTimeframe == null) setInternalTimeframe(t);
    },
    [onTimeframeChange, controlledTimeframe]
  );

  const resolveGameSeason = useCallback((g: Record<string, unknown>): number | null => {
    if (typeof g.season === 'number' && Number.isFinite(g.season)) return g.season;
    const dateStr = String(g.date ?? g.game_date ?? '');
    const year = dateStr ? parseInt(dateStr.slice(0, 4), 10) : NaN;
    return Number.isFinite(year) ? year : null;
  }, []);

  const dedupeNbaGames = useCallback((games: Array<Record<string, unknown>>) => {
    const seen = new Set<string>();
    const out: Array<Record<string, unknown>> = [];
    for (const g of games) {
      const id = String(g.matchId ?? g.id ?? [g.date, g.opponent, g.round].join('-'));
      if (seen.has(id)) continue;
      seen.add(id);
      out.push(g);
    }
    return out;
  }, []);

  const dedupedGameLogs = useMemo(
    () => dedupeNbaGames(gameLogs as Record<string, unknown>[]) as typeof gameLogs,
    [gameLogs]
  );
  const dedupedAllGameLogs = useMemo(
    () => dedupeNbaGames(allGameLogs as Record<string, unknown>[]) as typeof allGameLogs,
    [allGameLogs]
  );

  useEffect(() => {
    if (!teammateFilterName?.trim()) {
      setTeammateGameKeys(new Set());
      setTeammateKeysReady(false);
      return;
    }
    let cancelled = false;
    setTeammateKeysReady(false);
    const want = teammateFilterName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
    const rosterHit =
      rosterPlayers.find((p) => {
        const n = String(p.name || '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '');
        return n === want || n.includes(want) || want.includes(n);
      }) || null;

    if (!rosterHit?.playerId) {
      setTeammateGameKeys(new Set());
      setTeammateKeysReady(true);
      return;
    }

    fetch(
      `/api/nba/dash/player-game-logs?playerId=${encodeURIComponent(rosterHit.playerId)}&years=${season},${season - 1}`
    )
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        const games = Array.isArray(json?.games) ? json.games : [];
        const keys = new Set<string>();
        for (const g of games as Record<string, unknown>[]) {
          const matchId = String(g.matchId ?? g.id ?? '').trim();
          if (matchId) {
            keys.add(`id:${matchId}`);
            continue;
          }
          const date = String(g.date ?? g.game_date ?? '').trim().slice(0, 10);
          const opp = String(g.opponent ?? '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '');
          if (date && opp) keys.add(`d:${date}|${opp}`);
        }
        setTeammateGameKeys(keys);
        setTeammateKeysReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setTeammateGameKeys(new Set());
          setTeammateKeysReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [teammateFilterName, season, rosterPlayers]);

  useEffect(() => {
    if (externalLogoByTeam && Object.keys(externalLogoByTeam).length > 0) {
      const normalizedExternal = Object.fromEntries(
        Object.entries(externalLogoByTeam).map(([k, v]) => [k, normalizeLogoUrl(v)])
      );
      setChartLogoByTeam(normalizedExternal);
      return;
    }
    let cancelled = false;

    const loadTeamLogos = async () => {
      try {
        const nextMap: Record<string, string> = {};
        const res = await fetch('/api/nba/dash/team-logos');
        if (!res.ok) return;
        const json = await res.json();
        const logos =
          (json?.logoByTeam && typeof json.logoByTeam === 'object' ? json.logoByTeam : null) ||
          (json?.logos && typeof json.logos === 'object' ? json.logos : {});
        for (const [name, rawLogo] of Object.entries(logos as Record<string, unknown>)) {
          const normalizedName = normalizeTeamName(String(name));
          const logo = normalizeLogoUrl(String(rawLogo ?? ''));
          if (!normalizedName || !logo) continue;
          nextMap[normalizedName] = logo;
        }

        if (!cancelled && Object.keys(nextMap).length > 0) {
          setChartLogoByTeam(nextMap);
        }
      } catch {
        // Leave fallback text ticks when logos are unavailable.
      }
    };

    loadTeamLogos();
    return () => {
      cancelled = true;
    };
  }, [externalLogoByTeam]);

  const hasActiveAdvancedRangeFilter =
    !!nbaGameFilters &&
    (
      nbaGameFilters.dvpRankMin != null ||
      nbaGameFilters.dvpRankMax != null ||
      nbaGameFilters.opponentRankMin != null ||
      nbaGameFilters.opponentRankMax != null ||
      nbaGameFilters.minutesMin != null ||
      nbaGameFilters.minutesMax != null
    );

  const logsForStatOptions = useMemo(
    () => (dedupedGameLogs.length > 0 ? dedupedGameLogs : dedupedAllGameLogs),
    [dedupedGameLogs, dedupedAllGameLogs]
  );

  const availableStats = useMemo(() => {
    if (mode === 'team') {
      return logsForStatOptions.length ? NBA_TEAM_STAT_OPTIONS.map((s) => s.key) : [];
    }
    const keys = new Set<string>();
    for (const row of logsForStatOptions) {
      for (const [k, v] of Object.entries(row)) {
        if (META_SKIP.has(k) || STATS_HIDDEN.has(k)) continue;
        const num = toNumericValue(v);
        if (num !== null) keys.add(k);
      }
    }
    // NBA combo markets — always available when components exist (even on older caches).
    if (keys.has('points') && keys.has('rebounds') && keys.has('assists')) keys.add('pra');
    if (keys.has('points') && keys.has('rebounds')) keys.add('pr');
    if (keys.has('points') && keys.has('assists')) keys.add('pa');
    if (keys.has('rebounds') && keys.has('assists')) keys.add('ra');
    const ordered: string[] = [];
    for (const k of STAT_PRIORITY) if (keys.has(k)) ordered.push(k);
    // Keep quarter splits for the Q1–Q4 picker; do not append other post-2P% extras.
    for (const k of keys) {
      if (!ordered.includes(k) && isNbaPlayerQuarterStat(k)) ordered.push(k);
    }
    return ordered;
  }, [logsForStatOptions, mode]);

  const pillStats = useMemo(
    () => availableStats.filter((k) => !isNbaPlayerQuarterStat(k)),
    [availableStats]
  );

  const hasPlayerQuarterSplits = useCallback(
    (parent: NbaQuarterParentStat | null) =>
      mode !== 'team' &&
      !!parent &&
      nbaPlayerQuarterKeysForParent(parent).some((k) => availableStats.includes(k)),
    [availableStats, mode]
  );

  const preferredDefaultStat = useMemo(() => {
    if (!availableStats.length) return '';
    if (mode === 'team') {
      if (availableStats.includes('moneyline')) return 'moneyline';
      return availableStats[0];
    }
    if (availableStats.includes('points')) return 'points';
    return availableStats[0];
  }, [availableStats, mode]);

  const [internalSelectedStat, setInternalSelectedStat] = useState<string>('');
  const [lineValue, setLineValue] = useState(0);
  const [isTimeframeDropdownOpen, setIsTimeframeDropdownOpen] = useState(false);
  const [isQuarterDropdownOpen, setIsQuarterDropdownOpen] = useState(false);
  const [showSplitsFilters, setShowSplitsFilters] = useState(false);
  const [splitResultFilter, setSplitResultFilter] = useState<NbaSplitResultFilter>('all');
  const [splitVenueFilter, setSplitVenueFilter] = useState<string>('all');
  const [restDaysMode, setRestDaysMode] = useState<ChartRestDaysMode>('all');
  const timeframeDropdownRef = useRef<HTMLDivElement>(null);
  const quarterDropdownRef = useRef<HTMLDivElement>(null);
  const venueDropdownRef = useRef<HTMLDivElement>(null);
  const homeAwayDropdownRef = useRef<HTMLDivElement>(null);
  const restDaysDropdownRef = useRef<HTMLDivElement>(null);
  const teammateMenuRef = useRef<HTMLDivElement>(null);
  const [isVenueDropdownOpen, setIsVenueDropdownOpen] = useState(false);
  const [isHomeAwayDropdownOpen, setIsHomeAwayDropdownOpen] = useState(false);
  const [isRestDaysDropdownOpen, setIsRestDaysDropdownOpen] = useState(false);
  const [teammateMenuOpen, setTeammateMenuOpen] = useState(false);
  const [teammateImportanceRank, setTeammateImportanceRank] = useState<{
    byId: Map<string, number>;
    byName: Map<string, number>;
  }>({ byId: new Map(), byName: new Map() });
  const lineSyncDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoSyncedStatRef = useRef<string | null>(null);

  const selectedStat = selectedStatProp ?? internalSelectedStat;
  const selectedQuarterMeta = parseNbaPlayerQuarterStat(selectedStat);
  const selectedQuarter = selectedQuarterMeta?.n ?? null;
  const quarterParent: NbaQuarterParentStat | null = selectedQuarterMeta?.parent
    ?? (isNbaQuarterParentStat(selectedStat) ? selectedStat : null);
  const showQuarterPicker = hasPlayerQuarterSplits(quarterParent);

  const applySelectedStat = useCallback((v: string) => {
    if (lockOtherStats && v !== selectedStat) return;
    setIsQuarterDropdownOpen(false);
    if (onSelectedStatChange) {
      onSelectedStatChange(v);
    } else {
      setInternalSelectedStat(v);
    }
  }, [lockOtherStats, onSelectedStatChange, selectedStat]);

  useEffect(() => {
    if (!isNbaQuarterParentStat(selectedStat) && !isNbaPlayerQuarterStat(selectedStat)) {
      setIsQuarterDropdownOpen(false);
    }
  }, [selectedStat]);

  // NBA Splits is H/A + Rest only (no Opp D slider / second axis). Keep opponentStat
  // wiring available via perGameFilterData, but do not auto-select a rank filter.
  useEffect(() => {
    if (!showAdvancedFilters) {
      lastAutoSyncedStatRef.current = null;
      return;
    }
    if (nbaGameFilters && setNbaGameFilters) {
      const mapped = CHART_STAT_TO_ADVANCED_OPPONENT_FILTER[selectedStat || ''];
      const option = mapped
        ? NBA_ADVANCED_OPPONENT_RANK_FILTERS.find((o) => o.key === mapped)
        : null;
      if (option && nbaGameFilters.opponentStat !== option.oaStatCode) {
        setNbaGameFilters({ ...nbaGameFilters, opponentStat: option.oaStatCode });
      }
    }
  }, [showAdvancedFilters, selectedStat, nbaGameFilters, setNbaGameFilters]);

  // Ensure we always have a valid selected stat. When the parent controls the stat,
  // ask it to adopt the preferred default; otherwise, fall back to internal state.
  useEffect(() => {
    if (lockOtherStats && selectedStat) return;
    if (!availableStats.length) {
      if (selectedStatProp == null) {
        setInternalSelectedStat('');
      }
      return;
    }
    const current = selectedStat;
    if (!current || !availableStats.includes(current)) {
      const next = preferredDefaultStat;
      if (onSelectedStatChange) {
        onSelectedStatChange(next);
      } else {
        setInternalSelectedStat(next);
      }
    }
  }, [availableStats, preferredDefaultStat, selectedStat, selectedStatProp, onSelectedStatChange, lockOtherStats]);

  // When game logs change significantly (e.g. new player), ensure we have a sensible default.
  // If the user has already picked a valid stat, don't override their choice.
  useEffect(() => {
    if (lockOtherStats && selectedStat) return;
    if (!availableStats.length) return;
    if (selectedStat && availableStats.includes(selectedStat)) return;
    const next = preferredDefaultStat;
    if (onSelectedStatChange) {
      onSelectedStatChange(next);
    } else {
      setInternalSelectedStat(next);
    }
  }, [gameLogs, availableStats, preferredDefaultStat, selectedStat, onSelectedStatChange, lockOtherStats]);

  const filteredGameLogs = useMemo(() => {
    if (!teammateFilterName?.trim()) return dedupedGameLogs;
    // Keep current bars up until teammate game keys finish loading — avoids empty flash.
    if (!teammateKeysReady) return dedupedGameLogs;
    if (teammateGameKeys.size === 0) {
      return withWithoutMode === 'with' ? [] : dedupedGameLogs;
    }
    return dedupedGameLogs.filter((g) => {
      const matchId = String(g.matchId ?? g.id ?? '').trim();
      const date = String(g.date ?? g.game_date ?? '').trim().slice(0, 10);
      const opp = String(g.opponent ?? '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '');
      const key = matchId ? `id:${matchId}` : date && opp ? `d:${date}|${opp}` : '';
      const playedWithTeammate = !!key && teammateGameKeys.has(key);
      if (withWithoutMode === 'with') return playedWithTeammate;
      return !playedWithTeammate;
    });
  }, [dedupedGameLogs, teammateFilterName, teammateGameKeys, teammateKeysReady, withWithoutMode]);

  const venueOptions = useMemo(() => {
    const fromGames = new Set<string>();
    let hasRealVenue = false;
    for (const game of filteredGameLogs) {
      const raw = (game as Record<string, unknown>).venue;
      if (typeof raw === 'string' && raw.trim()) {
        fromGames.add(raw.trim());
        hasRealVenue = true;
      }
    }
    if (hasRealVenue) return Array.from(fromGames).sort();
    // No venue strings — use Home/Away pseudo-venues
    return ['Home', 'Away'];
  }, [filteredGameLogs]);
  const venueCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const game of filteredGameLogs) {
      if (splitResultFilter !== 'all') {
        const outcome = getGameOutcome((game as Record<string, unknown>).result);
        if (outcome !== splitResultFilter) continue;
      }
      const venue = extractVenueFromGameLog(game as Record<string, unknown>);
      if (!venue) continue;
      counts.set(venue, (counts.get(venue) ?? 0) + 1);
    }
    return counts;
  }, [filteredGameLogs, splitResultFilter]);
  const visibleVenueOptions = useMemo(
    () => venueOptions.filter((venue) => (venueCounts.get(venue) ?? 0) > 0),
    [venueOptions, venueCounts]
  );
  const totalVenueGames = useMemo(
    () => Array.from(venueCounts.values()).reduce((sum, n) => sum + n, 0),
    [venueCounts]
  );

  useEffect(() => {
    if (splitVenueFilter === 'all') return;
    // H/A splits are always valid (Splits dropdown), even when venue options are stadium names.
    if (splitVenueFilter === 'Home' || splitVenueFilter === 'Away') return;
    if (!(visibleVenueOptions as readonly string[]).includes(splitVenueFilter)) {
      setSplitVenueFilter('all');
    }
  }, [splitVenueFilter, visibleVenueOptions]);

  useEffect(() => {
    setShowSplitsFilters(false);
    setIsVenueDropdownOpen(false);
    setIsHomeAwayDropdownOpen(false);
    setIsRestDaysDropdownOpen(false);
    setTeammateMenuOpen(false);
    setSplitResultFilter('all');
    setSplitVenueFilter('all');
    setRestDaysMode('all');
    setIsTimeframeDropdownOpen(false);
    setSelectedAdvancedFilter(null);
    clearTeammateFilter?.();
    setTeammateFilterName?.(null);
    setWithWithoutMode?.('with');
    if (showAdvancedFilters && setShowAdvancedFilters) {
      setShowAdvancedFilters(false);
    }
    resetAdvancedRanges();
  }, [uiResetToken]);

  const restDaysByIndex = useMemo(
    () => restDaysBySourceIndex(filteredGameLogs as Array<{ date?: string | null; game_date?: string | null }>),
    [filteredGameLogs]
  );

  const opponentRankByGameKey = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const row of perGameFilterData ?? []) {
      const matchId = String((row as { matchId?: string | null }).matchId || '').trim();
      const date = String((row as { date?: string | null }).date || '').trim().slice(0, 10);
      const code = String((row as { opponentCode?: string | null }).opponentCode || row.opponent || '')
        .trim();
      const norm = code ? normalizeAbbr(code) : '';
      if (matchId) map.set(`id:${matchId}`, row.opponentRank);
      if (date && norm) map.set(`d:${date}|${norm}`, row.opponentRank);
    }
    return map;
  }, [perGameFilterData]);

  const splitFilteredGameLogs = useMemo(() => {
    const oppMin = nbaGameFilters?.opponentRankMin ?? null;
    const oppMax = nbaGameFilters?.opponentRankMax ?? null;
    const hasTipTimeRanks = Array.from(opponentRankByGameKey.values()).some(
      (r) => typeof r === 'number' && r > 0
    );
    // Full 1–30 range is a no-op. Missing tip-time ranks must not wipe the chart.
    const hasOppRankFilter =
      (oppMin != null || oppMax != null) &&
      !(oppMin === 1 && oppMax === 30) &&
      hasTipTimeRanks;
    const filtered = filteredGameLogs.filter((g, idx) => {
      // Minutes advanced filter applies from game logs even without perGameFilterData
      if (nbaGameFilters) {
        const mins = toNumericValue((g as Record<string, unknown>).minutes);
        if (nbaGameFilters.minutesMin != null && (mins == null || mins < nbaGameFilters.minutesMin)) return false;
        if (nbaGameFilters.minutesMax != null && (mins == null || mins > nbaGameFilters.minutesMax)) return false;
        if (hasOppRankFilter) {
          const matchId = String(g.matchId ?? '').trim();
          const date = String(g.date ?? (g as { game_date?: string }).game_date ?? '')
            .trim()
            .slice(0, 10);
          const code = normalizeAbbr(String(g.opponentCode || g.opponent || ''));
          const rank =
            (matchId ? opponentRankByGameKey.get(`id:${matchId}`) : undefined) ??
            (date && code ? opponentRankByGameKey.get(`d:${date}|${code}`) : undefined) ??
            null;
          // No tip-time rank yet → don't drop the game; only constrain ranked ones.
          if (rank != null) {
            if (oppMin != null && rank < oppMin) return false;
            if (oppMax != null && rank > oppMax) return false;
          }
        }
      }
      if (splitResultFilter !== 'all') {
        const outcome = getGameOutcome(g.result);
        if (outcome !== splitResultFilter) return false;
      }
      if (splitVenueFilter !== 'all') {
        if (splitVenueFilter === 'Home' || splitVenueFilter === 'Away') {
          const isHome = (g as Record<string, unknown>).isHome;
          if (typeof isHome !== 'boolean') return false;
          if (splitVenueFilter === 'Home' ? !isHome : isHome) return false;
        } else {
          const venue = extractVenueFromGameLog(g as Record<string, unknown>);
          if (venue !== splitVenueFilter) return false;
        }
      }
      if (!matchesRestDaysMode(restDaysByIndex.get(idx) ?? null, restDaysMode)) return false;
      return true;
    });
    return dedupeNbaGames(filtered as Record<string, unknown>[]) as typeof filteredGameLogs;
  }, [
    filteredGameLogs,
    splitResultFilter,
    splitVenueFilter,
    nbaGameFilters,
    restDaysByIndex,
    restDaysMode,
    opponentRankByGameKey,
  ]);

  const chartSourceLogs = useMemo(() => {
    if (mode === 'team' && NBA_TEAM_QUARTER_STAT_KEYS.has(selectedStat)) {
      return splitFilteredGameLogs.filter((g) => Boolean((g as { hasPeriodScores?: boolean }).hasPeriodScores));
    }
    if (mode !== 'team' && (isNbaPlayerQuarterStat(selectedStat) || NBA_TRACKED_PLAYER_STATS.has(selectedStat))) {
      return splitFilteredGameLogs.filter((g) => toNumericValue((g as Record<string, unknown>)[selectedStat]) != null);
    }
    return splitFilteredGameLogs;
  }, [mode, selectedStat, splitFilteredGameLogs]);

  // AI matchup expected pace (same projectNbaGame pace the props model uses).
  useEffect(() => {
    const opp = nextOpponent?.trim();
    const team = String(selectedTeamName || gamePropsTeam || '').trim();
    const oppClub = resolveNbaClub(opp);
    const teamClub = resolveNbaClub(team);
    if (!oppClub || !teamClub) {
      setUpcomingExpectedPace(null);
      return;
    }
    const homeCode = nextGameIsHome === false ? oppClub.code : teamClub.code;
    const awayCode = nextGameIsHome === false ? teamClub.code : oppClub.code;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/nba/dash/expected-pace?home=${encodeURIComponent(homeCode)}&away=${encodeURIComponent(
            awayCode
          )}&year=${season || NBA_CURRENT_SEASON_YEAR}`
        );
        const json = await res.json();
        if (cancelled) return;
        const pace = typeof json?.pace === 'number' && Number.isFinite(json.pace) ? json.pace : null;
        setUpcomingExpectedPace(pace);
      } catch {
        if (!cancelled) setUpcomingExpectedPace(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nextOpponent, nextGameIsHome, selectedTeamName, gamePropsTeam, season]);

  // Team allowed/g (STE) for the selected chart stat (+ OReb/DReb on rebound props).
  useEffect(() => {
    const opp = nextOpponent?.trim();
    const metric = steMetricForSelectedStat(selectedStat);
    const code = resolveNbaSteTeamCode(opp);
    if (!opp || !metric || !code) {
      setUpcomingTeamAllowedRows([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(
          `/api/nba/dash/team-ste-stats?year=${season || NBA_CURRENT_SEASON_YEAR}&window=0`
        );
        const json = (await res.json()) as NbaSteStatsPayload;
        if (!res.ok || cancelled) {
          if (!cancelled) setUpcomingTeamAllowedRows([]);
          return;
        }
        const block = json?.metrics?.[metric as keyof typeof json.metrics];
        const shortName =
          getNbaClubByCode(code)?.shortName ||
          json?.names?.[code]?.split(' ').pop() ||
          code;
        const primary = buildUpcomingTeamAllowed({
          shortName,
          metric,
          value: typeof block?.values?.[code] === 'number' ? block.values[code] : null,
          rank: typeof block?.ranks?.[code] === 'number' ? block.ranks[code] : null,
        });
        const rows: UpcomingTeamAllowed[] = primary ? [primary] : [];
        if (familyOfStat(selectedStat) === 'rebounds') {
          rows.push(
            ...buildSteReboundSplitTeamAllowed({
              shortName,
              opponentCode: code,
              metrics: json?.metrics ?? null,
            })
          );
        }
        if (cancelled) return;
        setUpcomingTeamAllowedRows(rows);
      } catch {
        if (!cancelled) setUpcomingTeamAllowedRows([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [nextOpponent, selectedStat, season]);

  // Position DVP ranks for the dashed upcoming-bar tooltip — same client as Defense vs Position.
  useEffect(() => {
    const opp = nextOpponent?.trim();
    if (!opp || !playerPositionForFilters) {
      setUpcomingRanks([]);
      return;
    }

    const playerName = String(stats?.name || '').trim();
    const teamName = String(selectedTeamName || gamePropsTeam || '').trim();
    const metricsList = dvpMetricsForStat(selectedStat);
    let cancelled = false;

    (async () => {
      try {
        const [dvpRanks, dvpAllowed] = await Promise.all([
          fetchNbaDvpRanksForOpponent({
            position: playerPositionForFilters,
            opponent: opp,
            metrics: metricsList,
          }),
          fetchNbaDvpAllowedForOpponent({
            position: playerPositionForFilters,
            opponent: opp,
            metrics: metricsList,
          }),
        ]);

        let shotZone: {
          key: string;
          label: string;
          rank: number | null;
          allowed?: string | null;
        } | null = null;
        let assistZone: {
          key: string;
          label: string;
          rank: number | null;
          allowed?: string | null;
        } | null = null;

        try {
          const [defenseRes, playerRes] = await Promise.all([
            fetch(`/api/nba/dash/shot-chart?mode=defense&team=${encodeURIComponent(opp)}`),
            playerName
              ? fetch(
                  `/api/nba/dash/shot-chart?mode=player&playerName=${encodeURIComponent(playerName)}${
                    teamName ? `&team=${encodeURIComponent(teamName)}` : ''
                  }`
                )
              : Promise.resolve(null),
          ]);
          const defenseJson = defenseRes.ok ? await defenseRes.json() : null;
          const playerJson = playerRes && playerRes.ok ? await playerRes.json() : null;
          const defenseGames = Math.max(0, Number(defenseJson?.gamesUsed || 0));

          const topZone = pickHighestScoringShotZone(playerJson?.zones);
          if (topZone && Array.isArray(defenseJson?.ranks)) {
            const match = defenseJson.ranks.find(
              (z: { zone?: string; fgPct?: number; fgm?: number; fga?: number }) =>
                String(z.zone || '') === topZone.key
            );
            const fgPct =
              typeof match?.fgPct === 'number' && Number.isFinite(match.fgPct)
                ? match.fgPct
                : match?.fga
                  ? ((Number(match.fgm) || 0) / Number(match.fga)) * 100
                  : null;
            shotZone = {
              key: topZone.key,
              label: `${topZone.label} Def`,
              rank: typeof match?.rank === 'number' ? match.rank : null,
              allowed: formatDvpAllowedValue('fg_pct', fgPct),
            };
          }

          if (Array.isArray(defenseJson?.assistRanks) && defenseJson.assistRanks.length) {
            let best: {
              key: string;
              label: string;
              rank: number | null;
              rate: number;
            } | null = null;
            for (const z of defenseJson.assistRanks as Array<{
              zone?: string;
              label?: string;
              rank?: number | null;
              astPerGame?: number;
              fga?: number;
            }>) {
              const key = String(z.zone || '').trim();
              if (!key) continue;
              const rate =
                typeof z.astPerGame === 'number'
                  ? z.astPerGame
                  : defenseGames > 0
                    ? (Number(z.fga) || 0) / defenseGames
                    : 0;
              if (!best || rate > best.rate) {
                best = {
                  key,
                  label: String(z.label || key),
                  rank: typeof z.rank === 'number' ? z.rank : null,
                  rate,
                };
              }
            }
            if (best) {
              assistZone = {
                key: best.key,
                label: best.label,
                rank: best.rank,
                allowed: best.rate > 0 ? `${(Math.round(best.rate * 10) / 10).toFixed(1)}/g` : null,
              };
            }
          }
        } catch {
          // Shot-chart enrichment is optional.
        }

        if (cancelled) return;
        setUpcomingRanks(
          buildUpcomingOpponentRanks({
            selectedStat,
            position: playerPositionForFilters,
            dvpRanks,
            dvpAllowed,
            shotZone,
            assistZone,
          })
        );
      } catch {
        if (!cancelled) setUpcomingRanks([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    nextOpponent,
    selectedStat,
    playerPositionForFilters,
    stats?.name,
    selectedTeamName,
    gamePropsTeam,
  ]);

  const effectiveSeason = useCallback((g: Record<string, unknown>) => resolveGameSeason(g) ?? 0, [resolveGameSeason]);

  const gameToChartRow = useCallback((g: Record<string, unknown>, idx: number) => {
    const gameNum = typeof g.game_number === 'number' ? g.game_number : idx + 1;
    const round = String(g.round ?? '-');
    const opponent = String(g.opponent ?? '-');
    const result = String(g.result ?? '-');
    const gameDate = String(g.date ?? g.game_date ?? '');
    const matchId = String(g.matchId ?? g.id ?? '').trim() || null;
    const opponentCode = normalizeAbbr(String(g.opponentCode || g.opponent || '')) || null;
    const venue = extractVenueFromGameLog(g);
    const pts = toNumericValue(g.points) ?? 0;
    const reb = toNumericValue(g.rebounds) ?? 0;
    const rebChances = toNumericValue(g.potentialRebounds);
    const ast = toNumericValue(g.assists) ?? 0;
    const astChances = toNumericValue(g.potentialAssists);
    const value = toChartStatValue(selectedStat, g[selectedStat], g);
    const minutesRaw = toNumericValue(g.minutes);
    const minutes = minutesRaw == null ? null : Math.round(minutesRaw);
    const key = `${gameNum}-${round}-${opponent}-${idx}`;
    const gameSeason = effectiveSeason(g);
    const sourceGameIndexRaw = g.__nbaGameIndex;
    const sourceGameIndex = typeof sourceGameIndexRaw === 'number' && Number.isFinite(sourceGameIndexRaw) ? sourceGameIndexRaw : idx;
    // NBA SimpleChart composite bars (PRA/PR/PA/RA) read payload.stats.pts/reb/ast
    const stats = {
      pts,
      reb,
      ast,
      stl: toNumericValue(g.steals) ?? 0,
      blk: toNumericValue(g.blocks) ?? 0,
      min: minutes ?? 0,
      oreb: toNumericValue(g.offensiveRebounds) ?? 0,
      dreb: toNumericValue(g.defensiveRebounds) ?? 0,
      fgm: toNumericValue(g.fgMade) ?? 0,
      fga: toNumericValue(g.fgAttempted) ?? 0,
      fg3m: toNumericValue(g.threeMade) ?? 0,
      fg3a: toNumericValue(g.threeAttempted) ?? 0,
      ftm: toNumericValue(g.ftMade) ?? 0,
      fta: toNumericValue(g.ftAttempted) ?? 0,
      turnover: toNumericValue(g.turnovers) ?? 0,
      pf: toNumericValue(g.fouls) ?? 0,
      fg_pct: toChartStatValue('fgPct', g.fgPct),
      fg3_pct: toChartStatValue('threePct', g.threePct),
      ft_pct: toChartStatValue('ftPct', g.ftPct),
      rebChances: rebChances == null ? null : Math.max(rebChances, reb),
      rebChancesBar: rebChances == null ? reb : Math.max(rebChances, reb),
      astChances: astChances == null ? null : Math.max(astChances, ast),
      astChancesBar: astChances == null ? ast : Math.max(astChances, ast),
    };
    return {
      key,
      xKey: key,
      tickLabel: opponent,
      round,
      opponent,
      result,
      value,
      minutes,
      stats,
      gameId: key,
      matchId,
      opponentCode,
      gameDate,
      venue,
      gameSeason,
      sourceGameIndex,
      game: { id: key, date: gameDate, home_team: { abbreviation: opponent.toUpperCase() }, visitor_team: { abbreviation: opponent.toUpperCase() } },
    };
  }, [selectedStat, effectiveSeason]);

  const baseChartData = useMemo(() => {
    if (!selectedStat) return [];
    return [...chartSourceLogs]
      .sort((a, b) => {
        const aSeason = effectiveSeason(a as Record<string, unknown>);
        const bSeason = effectiveSeason(b as Record<string, unknown>);
        if (aSeason !== bSeason) return aSeason - bSeason;
        const aDate = new Date(String(a.date ?? a.game_date ?? '')).getTime();
        const bDate = new Date(String(b.date ?? b.game_date ?? '')).getTime();
        if (Number.isFinite(aDate) && Number.isFinite(bDate) && aDate !== bDate) return aDate - bDate;
        const aRound = parseRoundIndex(a.round);
        const bRound = parseRoundIndex(b.round);
        if (Number.isFinite(aRound) && Number.isFinite(bRound) && aRound !== bRound) return aRound - bRound;
        const aNum = typeof a.game_number === 'number' ? a.game_number : Number(a.game_number ?? 0);
        const bNum = typeof b.game_number === 'number' ? b.game_number : Number(b.game_number ?? 0);
        const hasANum = Number.isFinite(aNum) && aNum > 0;
        const hasBNum = Number.isFinite(bNum) && bNum > 0;
        if (hasANum && hasBNum && aNum !== bNum) return aNum - bNum;
        return 0;
      })
      .map((g, idx) => gameToChartRow(g as Record<string, unknown>, idx));
  }, [chartSourceLogs, selectedStat, effectiveSeason, gameToChartRow]);

  const chartData = useMemo(() => {
    if (!baseChartData.length) return [];

    let data: typeof baseChartData;
    if (selectedTimeframe === 'season2026') {
      data = baseChartData.filter((row) => (row as { gameSeason?: number }).gameSeason === 2026);
    } else if (selectedTimeframe === 'season2025') {
      data = baseChartData.filter((row) => (row as { gameSeason?: number }).gameSeason === 2025);
    } else if (selectedTimeframe === 'season2024') {
      data = baseChartData.filter((row) => (row as { gameSeason?: number }).gameSeason === 2024);
    } else if (selectedTimeframe === 'season2023') {
      data = baseChartData.filter((row) => (row as { gameSeason?: number }).gameSeason === 2023);
    } else if (selectedTimeframe === 'h2h') {
      // Use upcoming opponent when provided; otherwise fall back to last game's opponent
      const targetOpponent = nextOpponent?.trim() || baseChartData[baseChartData.length - 1]?.opponent;
      if (!targetOpponent) data = baseChartData;
      else {
        const resolveOpp = (opp: string | undefined) =>
          opp ? (resolveNbaClubName(opp) || opp.trim()) : '';
        const targetOfficial = resolveOpp(targetOpponent);
        const h2hData = baseChartData.filter((row) => {
          const rowOpp = row.opponent;
          if (!rowOpp || typeof rowOpp !== 'string') return false;
          return resolveOpp(rowOpp) === targetOfficial || rowOpp.trim() === targetOpponent;
        });
        // When no H2H games, show empty so we can display "No recent H2H found" instead of falling back to all games
        data = h2hData;
      }
    } else {
      // L5/L10/L15/L20 = N most recent games.
      // Use baseChartData rows directly so xKey/sourceGameIndex stay stable and
      // advanced second-axis values (TOG/DvP/Opp ranks) can join correctly.
      const lastN = parseInt(selectedTimeframe.replace('last', ''), 10);
      if (Number.isFinite(lastN) && lastN > 0) {
        const sortedNewestFirst = [...baseChartData].sort((a, b) => {
          const aDate = new Date(a.gameDate || '').getTime();
          const bDate = new Date(b.gameDate || '').getTime();
          if (Number.isFinite(aDate) && Number.isFinite(bDate) && aDate !== bDate) return bDate - aDate;
          const aSeason = (a as { gameSeason?: number }).gameSeason ?? 0;
          const bSeason = (b as { gameSeason?: number }).gameSeason ?? 0;
          if (aSeason !== bSeason) return bSeason - aSeason;
          const aRound = parseRoundIndex(a.round);
          const bRound = parseRoundIndex(b.round);
          if (aRound !== bRound) return bRound - aRound;
          return 0;
        });
        data = sortedNewestFirst.slice(0, lastN);
      } else {
        data = baseChartData;
      }
    }
    // Ensure oldest is left, newest is right: sort by season then date (chronological)
    const ordered = [...data];
    ordered.sort((a, b) => {
      const aSeason = (a as { gameSeason?: number }).gameSeason ?? 0;
      const bSeason = (b as { gameSeason?: number }).gameSeason ?? 0;
      if (aSeason !== bSeason) return aSeason - bSeason;
      const aDate = new Date(a.gameDate || 0).getTime();
      const bDate = new Date(b.gameDate || 0).getTime();
      if (Number.isFinite(aDate) && Number.isFinite(bDate) && aDate !== bDate) return aDate - bDate;
      const aRi = parseRoundIndex(a.round);
      const bRi = parseRoundIndex(b.round);
      if (aRi !== bRi) return aRi - bRi;
      return 0;
    });

    const opp = nextOpponent?.trim();
    if (!opp || ordered.length === 0) return ordered;

    const tipIso =
      nextGameTipoff instanceof Date
        ? nextGameTipoff.toISOString()
        : typeof nextGameTipoff === 'string' && nextGameTipoff
          ? nextGameTipoff
          : null;
    const estimates = estimateUpcomingFromLogs(
      chartSourceLogs as Array<Record<string, unknown>>
    );
    const finiteVals = ordered
      .map((row) => row.value)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const isMoneyline =
      selectedStat === 'moneyline' || /^q[1-4]_moneyline$/.test(selectedStat || '');
    // Match the tallest plotted bar so the ghost outline sits at peak chart height.
    const ghostValue = upcomingGhostBarValue(finiteVals, {
      isMoneyline,
      // Every game at 0 (e.g. blocks): keep the axis tight instead of stretching it to 20.
      fallback: 1,
    });
    // Each stacked total peaks on its own stat: one shared peak put rebound chances on the assists axis.
    const overlayPeak = (key: 'fg3a' | 'rebChancesBar' | 'astChancesBar') =>
      Math.max(
        0,
        ...ordered.map((row) => {
          const total = Number((row as { stats?: Record<string, unknown> }).stats?.[key]);
          return Number.isFinite(total) ? total : 0;
        })
      ) || ghostValue;
    const upcomingContext: UpcomingGameBarContext = {
      opponent: opp,
      tipoff: tipIso,
      isHome: nextGameIsHome,
      spread: nextGameSpread,
      total: nextGameTotal,
      expectedMinutes: estimates.expectedMinutes,
      expectedMinutesLow: estimates.expectedMinutesLow,
      expectedMinutesHigh: estimates.expectedMinutesHigh,
      usagePct: estimates.usagePct,
      pace: upcomingExpectedPace ?? estimates.pace,
      avgPotentialRebounds:
        familyOfStat(selectedStat) === 'rebounds' ? estimates.avgPotentialRebounds : null,
      avgPotentialAssists:
        familyOfStat(selectedStat) === 'assists' ? estimates.avgPotentialAssists : null,
      teamAllowedRows: upcomingTeamAllowedRows,
      ranks: upcomingRanks,
    };
    ordered.push({
      key: 'upcoming-next',
      xKey: 'upcoming-next',
      tickLabel: opp,
      round: 'Next',
      opponent: opp,
      result: '',
      value: ghostValue,
      minutes: estimates.expectedMinutes,
      stats: {
        pts: 0,
        reb: 0,
        ast: 0,
        stl: 0,
        blk: 0,
        min: estimates.expectedMinutes ?? 0,
        oreb: 0,
        dreb: 0,
        fgm: 0,
        fga: 0,
        fg3m: 0,
        fg3a: overlayPeak('fg3a'),
        ftm: 0,
        fta: 0,
        turnover: 0,
        pf: 0,
        fg_pct: 0,
        fg3_pct: 0,
        ft_pct: 0,
        rebChances: null,
        rebChancesBar: overlayPeak('rebChancesBar'),
        astChances: null,
        astChancesBar: overlayPeak('astChancesBar'),
      },
      gameId: 'upcoming-next',
      matchId: null,
      opponentCode: normalizeAbbr(opp) || null,
      gameDate: tipIso || '',
      venue: nextGameIsHome === true ? 'Home' : nextGameIsHome === false ? 'Away' : '',
      gameSeason: season,
      sourceGameIndex: null,
      isUpcoming: true,
      upcomingContext,
      game: {
        id: 'upcoming-next',
        date: tipIso || '',
        home_team: { abbreviation: opp.toUpperCase() },
        visitor_team: { abbreviation: opp.toUpperCase() },
      },
    } as unknown as (typeof ordered)[number]);

    return ordered;
  }, [
    baseChartData,
    selectedTimeframe,
    season,
    nextOpponent,
    nextGameTipoff,
    nextGameIsHome,
    nextGameSpread,
    nextGameTotal,
    upcomingRanks,
    upcomingTeamAllowedRows,
    upcomingExpectedPace,
    externalLineValue,
    selectedStat,
    chartSourceLogs,
    filteredGameLogs,
    gameToChartRow,
    effectiveSeason,
  ]);

  // Keep Supporting stats on the exact same game set / order as the main chart (incl. H/A + Rest).
  useEffect(() => {
    if (!onVisibleGameLogsChange) return;
    if (!chartData.length) {
      onVisibleGameLogsChange([]);
      return;
    }
    const byMatchId = new Map<string, Record<string, unknown>>();
    const byDateOpp = new Map<string, Record<string, unknown>>();
    const byIndex = new Map<number, Record<string, unknown>>();
    for (const g of chartSourceLogs as Array<Record<string, unknown>>) {
      const matchId = String(g.matchId ?? g.id ?? '').trim();
      const date = String(g.date ?? g.game_date ?? '').trim().slice(0, 10);
      const opp = String(g.opponent ?? '').trim();
      const idx = typeof g.__nbaGameIndex === 'number' ? g.__nbaGameIndex : null;
      if (matchId) byMatchId.set(matchId, g);
      if (date && opp) byDateOpp.set(`${date}|${opp}`, g);
      if (idx != null) byIndex.set(idx, g);
    }
    const logs: Array<Record<string, unknown>> = [];
    for (const row of chartData) {
      if ((row as { isUpcoming?: boolean }).isUpcoming) continue;
      const matchId = String((row as { matchId?: string | null }).matchId ?? '').trim();
      const date = String(row.gameDate ?? '').trim().slice(0, 10);
      const opp = String(row.opponent ?? '').trim();
      const idx = typeof (row as { sourceGameIndex?: number }).sourceGameIndex === 'number'
        ? (row as { sourceGameIndex: number }).sourceGameIndex
        : null;
      const found =
        (matchId ? byMatchId.get(matchId) : undefined) ??
        (date && opp ? byDateOpp.get(`${date}|${opp}`) : undefined) ??
        (idx != null ? byIndex.get(idx) : undefined);
      if (found) logs.push(found);
    }
    onVisibleGameLogsChange(logs);
  }, [chartData, chartSourceLogs, onVisibleGameLogsChange]);

  const secondAxisData = useMemo(() => {
    if (!showAdvancedFilters || !selectedAdvancedFilter) return null;

    // Minutes second axis can be built from game logs without perGameFilterData
    if (selectedAdvancedFilter === 'minutes') {
      return baseChartData.map((row) => ({
        gameId: row.xKey,
        gameDate: row.gameDate,
        value: typeof (row as { minutes?: number | null }).minutes === 'number'
          ? (row as { minutes: number }).minutes
          : null,
      }));
    }

    if (!perGameFilterData?.length) return null;

    const byGameIndex = new Map<number, number | null>();
    const byMatchId = new Map<string, number | null>();
    const byDateOpp = new Map<string, number | null>();
    for (const row of perGameFilterData) {
      const value =
        selectedAdvancedFilter === 'dvp_rank'
          ? row.dvpRank
          : isOpponentRankAdvancedFilter(selectedAdvancedFilter)
            ? row.opponentRank
            : row.minutes;
      const v = value ?? null;
      byGameIndex.set(row.gameIndex, v);
      const matchId = String((row as { matchId?: string | null }).matchId || '').trim();
      if (matchId) byMatchId.set(matchId, v);
      const date = String((row as { date?: string | null }).date || '').trim().slice(0, 10);
      const code = normalizeAbbr(String((row as { opponentCode?: string | null }).opponentCode || row.opponent || ''));
      if (date && code) byDateOpp.set(`d:${date}|${code}`, v);
    }

    return baseChartData.map((row) => {
      const gameIndex = typeof (row as { sourceGameIndex?: unknown }).sourceGameIndex === 'number'
        ? (row as { sourceGameIndex: number }).sourceGameIndex
        : null;
      const matchId = String((row as { matchId?: string | null }).matchId || '').trim();
      const date = String(row.gameDate || '').trim().slice(0, 10);
      const code = normalizeAbbr(String((row as { opponentCode?: string | null }).opponentCode || row.opponent || ''));
      const value =
        (matchId ? byMatchId.get(matchId) : undefined) ??
        (date && code ? byDateOpp.get(`d:${date}|${code}`) : undefined) ??
        (gameIndex != null ? byGameIndex.get(gameIndex) : undefined) ??
        null;
      return {
        gameId: row.xKey,
        gameDate: row.gameDate,
        value,
      };
    });
  }, [showAdvancedFilters, selectedAdvancedFilter, perGameFilterData, baseChartData]);

  const secondAxisVisible = secondAxisIsDrawn(
    showAdvancedFilters ? selectedAdvancedFilter : null,
    secondAxisData
  );
  useEffect(() => {
    onSecondAxisVisibleChange?.(secondAxisVisible);
  }, [secondAxisVisible, onSecondAxisVisibleChange]);

  const statAverage = useMemo(() => {
    const played = chartData.filter((row) => !(row as { isUpcoming?: boolean }).isUpcoming);
    if (!played.length) return 0;
    const total = played.reduce((sum, row) => sum + row.value, 0);
    return total / played.length;
  }, [chartData]);

  const hasDecimalValues = useMemo(() => (
    chartData
      .filter((d) => !(d as { isUpcoming?: boolean }).isUpcoming)
      .some((d) => Math.abs(d.value - Math.round(d.value)) > 0.001)
  ), [chartData]);

  const sliderStep = hasDecimalValues ? 0.1 : 0.5;

  const reboundOverlay = useMemo(
    () =>
      selectedStat === 'rebounds' &&
      chartData.some((d) => (d as { stats?: { rebChances?: number | null } }).stats?.rebChances != null)
        ? { madeKey: 'reb', totalKey: 'rebChancesBar' }
        : null,
    [selectedStat, chartData]
  );

  const assistOverlay = useMemo(
    () =>
      selectedStat === 'assists' &&
      chartData.some((d) => (d as { stats?: { astChances?: number | null } }).stats?.astChances != null)
        ? { madeKey: 'ast', totalKey: 'astChancesBar' }
        : null,
    [selectedStat, chartData]
  );

  const chancesOverlay = reboundOverlay ?? assistOverlay;

  // Y-axis: defaults to positive-only stats; spread uses symmetric negative/positive domain like NBA team mode.
  const yAxisConfig = useMemo(() => {
    if (!chartData.length) return { domain: [0, 10] as [number, number], ticks: [0, 3, 7, 10] };

    const values = chartData.map((d) => d.value);

    const isMoneylineStat =
      selectedStat === 'moneyline' || /^q[1-4]_moneyline$/.test(selectedStat);
    if (isMoneylineStat) {
      return {
        domain: [0, 1] as [number, number],
        ticks: [0, 1],
      };
    }

    if (selectedStat === 'plusMinus' || selectedStat === 'spread' || /^q[1-4]_spread$/.test(selectedStat)) {
      const minValue = Math.min(...values);
      const maxValue = Math.max(...values);
      const absMax = Math.max(Math.abs(minValue), Math.abs(maxValue));
      const bound = Math.max(Math.ceil(absMax / 5) * 5, 5);
      const step = bound / 3;
      const useDecimals = values.some((v) => Math.abs(v - Math.round(v)) > 0.001);
      const ticks: number[] = [
        -bound,
        useDecimals ? Math.round((-step) * 10) / 10 : Math.round(-step),
        0,
        useDecimals ? Math.round(step * 10) / 10 : Math.round(step),
        bound,
      ];
      return {
        domain: [-bound, bound] as [number, number],
        ticks,
      };
    }

    const incomingLine =
      externalLineValue != null && Number.isFinite(externalLineValue) ? externalLineValue : null;
    const totalKey = selectedStat === 'threeMade' ? 'fg3a' : chancesOverlay?.totalKey ?? null;
    const maxAttempts = totalKey
      ? Math.max(
          ...chartData.map((d) => {
            const attempts = Number((d as { stats?: Record<string, unknown> }).stats?.[totalKey]);
            return Number.isFinite(attempts) ? attempts : 0;
          })
        )
      : 0;
    const maxValue = totalKey ? maxAttempts : Math.max(...values);
    const lineHigh = incomingLine != null ? incomingLine : 0;
    const peak = Math.max(maxValue, lineHigh, 0);
    const pctCap = PCT_STATS.has(selectedStat) ? Math.max(Math.ceil(peak / 10) * 10, 10) : null;
    const max = pctCap != null
      ? Math.min(100, Math.max(pctCap, 10))
      : totalKey
        ? Math.max(Math.ceil(peak), 1)
        : Math.max(Math.ceil(peak) + 1, 1);
    const step = max / 3;
    const useDecimals = values.some((v) => Math.abs(v - Math.round(v)) > 0.001);
    const ticks: number[] = [
      0,
      useDecimals ? Math.round(step * 10) / 10 : Math.round(step),
      useDecimals ? Math.round(step * 2 * 10) / 10 : Math.round(step * 2),
      max,
    ];

    return {
      domain: [0, max] as [number, number],
      ticks,
    };
  }, [chartData, selectedStat, externalLineValue, chancesOverlay]);

  const selectedStatLabel = useMemo(() => formatStatLabel(selectedStat || 'stat'), [selectedStat]);

  const emitTransientLine = useCallback((value: number) => {
    if (!Number.isFinite(value)) return;
    try {
      window.dispatchEvent(new CustomEvent('transient-line', { detail: { value } }));
    } catch {
      // Ignore event dispatch issues.
    }
  }, []);

  const normalizeLineValue = useCallback((raw: number) => {
    if (!Number.isFinite(raw)) return lineValue;
    const snapped = hasDecimalValues
      ? Math.round(raw * 10) / 10
      : Math.round(raw * 2) / 2;
    const min = yAxisConfig.domain[0];
    const max = yAxisConfig.domain[1];
    return Math.max(min, Math.min(max, snapped));
  }, [hasDecimalValues, lineValue, yAxisConfig.domain]);

  const setLineAndEmit = useCallback((raw: number) => {
    const next = normalizeLineValue(raw);
    setLineValue(next);
    emitTransientLine(next);
  }, [emitTransientLine, normalizeLineValue]);

  // Set line from stat average when stat/external line changes, or when chart data first becomes available
  // (no bookmaker line yet). Do not depend on avg/length so timeframe changes keep the user's line.
  const chartDataReady = chartData.length > 0;
  useEffect(() => {
    if (externalLineValue != null && Number.isFinite(externalLineValue)) return;
    if (!chartDataReady || !Number.isFinite(statAverage)) return;
    const isMoneylineStat =
      selectedStat === 'moneyline' || /^q[1-4]_moneyline$/.test(selectedStat || '');
    const next = isMoneylineStat
      ? 0.5
      : hasDecimalValues
        ? Math.round(statAverage * 10) / 10
        : Math.round(statAverage * 2) / 2;
    setLineValue(next);
    emitTransientLine(next);
    writeLineInputValue(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally omit statAverage so timeframe changes don't reset line
  }, [selectedStat, externalLineValue, hasDecimalValues, emitTransientLine, chartDataReady]);

  // When external line (e.g. from selected bookmaker) changes, sync chart line to it.
  // Never rewrite while focused — parent sync + digit overwrite both fight the spinner.
  // Do NOT depend on yAxisConfig.domain so timeframe changes keep the user's manual line.
  useEffect(() => {
    if (externalLineValue == null || !Number.isFinite(externalLineValue)) return;
    if (isLineInputFocused()) return;
    const [min, max] = yAxisConfig.domain;
    const clamped = Math.max(min, Math.min(max, externalLineValue));
    const next = hasDecimalValues ? Math.round(clamped * 10) / 10 : Math.round(clamped * 2) / 2;
    setLineValue(next);
    writeLineInputValue(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- omit domain so timeframe zoom doesn't fight typing
  }, [externalLineValue, hasDecimalValues]);

  const timeframeLabels: Record<(typeof TIMEFRAME_OPTIONS)[number], string> = {
    last5: 'L5',
    last10: 'L10',
    last15: 'L15',
    last20: 'L20',
    last50: 'L50',
    h2h: 'H2H',
    season2026: '2026',
    season2025: '2025',
    season2024: '2024',
    season2023: '2023',
  };

  useEffect(() => {
    // mousedown only — touchstart-before-click races make H/A/Rest option taps flaky on mobile.
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (timeframeDropdownRef.current && !timeframeDropdownRef.current.contains(target)) {
        setIsTimeframeDropdownOpen(false);
      }
      if (venueDropdownRef.current && !venueDropdownRef.current.contains(target)) {
        setIsVenueDropdownOpen(false);
      }
      if (homeAwayDropdownRef.current && !homeAwayDropdownRef.current.contains(target)) {
        setIsHomeAwayDropdownOpen(false);
      }
      if (restDaysDropdownRef.current && !restDaysDropdownRef.current.contains(target)) {
        setIsRestDaysDropdownOpen(false);
      }
      if (quarterDropdownRef.current && !quarterDropdownRef.current.contains(target)) {
        setIsQuarterDropdownOpen(false);
      }
      if (teammateMenuRef.current && !teammateMenuRef.current.contains(target)) {
        setTeammateMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    return () => {
      if (lineSyncDebounceRef.current) clearTimeout(lineSyncDebounceRef.current);
    };
  }, []);

  const canEditTeammate =
    mode === 'player' && Boolean(setTeammateFilterName && setWithWithoutMode);
  const activeTeammate = teammateFilterName?.trim() || null;

  useEffect(() => {
    const teamName = String(selectedTeamName || '').trim();
    if (!canEditTeammate || !teamName || !showAdvancedFilters) {
      setTeammateImportanceRank({ byId: new Map(), byName: new Map() });
      return;
    }
    const ac = new AbortController();
    const params = new URLSearchParams({
      team: teamName,
      year: String(season || NBA_CURRENT_SEASON_YEAR),
      tf: 'last5',
    });
    fetch(`/api/nba/dash/team-usage?${params}`, { signal: ac.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('usage-rank'))))
      .then((data: { players?: Array<{ playerId?: string; name?: string }> }) => {
        const rows = Array.isArray(data.players) ? data.players : [];
        const byId = new Map<string, number>();
        const byName = new Map<string, number>();
        rows.forEach((p, i) => {
          const id = String(p.playerId || '').trim();
          const name = String(p.name || '').trim().toLowerCase();
          if (id) byId.set(id, i);
          if (name) byName.set(name, i);
        });
        setTeammateImportanceRank({ byId, byName });
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      });
    return () => ac.abort();
  }, [canEditTeammate, selectedTeamName, showAdvancedFilters, season]);

  const teammateOptions = useMemo(() => {
    if (!canEditTeammate) return [] as Array<{ name: string; playerId: string | null }>;
    const selfName = String(stats?.name || '').trim().toLowerCase();
    const teamKey = normalizeTeamKey(resolveNbaClubName(selectedTeamName) || selectedTeamName || '');
    const rankOf = (p: { name: string; playerId: string | null }) => {
      const id = String(p.playerId || '').trim();
      if (id && teammateImportanceRank.byId.has(id)) return teammateImportanceRank.byId.get(id)!;
      const name = String(p.name || '').trim().toLowerCase();
      if (name && teammateImportanceRank.byName.has(name)) return teammateImportanceRank.byName.get(name)!;
      return null;
    };
    return rosterPlayers
      .filter((p) => {
        const id = String(p.playerId || '').trim();
        const name = String(p.name || '').trim();
        if (!id || !name) return false;
        if (selfName && name.toLowerCase() === selfName) return false;
        if (!teamKey) return true;
        const playerTeam = normalizeTeamKey(resolveNbaClubName(p.team) || p.team || '');
        return !playerTeam || playerTeam === teamKey;
      })
      .sort((a, b) => {
        const ar = rankOf(a);
        const br = rankOf(b);
        if (ar != null && br != null && ar !== br) return ar - br;
        if ((ar != null) !== (br != null)) return ar != null ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [canEditTeammate, rosterPlayers, selectedTeamName, stats?.name, teammateImportanceRank]);

  const customTooltip = useCallback((props: any) => {
    return (
      <NbaChartTooltip
        active={props.active}
        payload={props.payload}
        coordinate={props.coordinate}
        isDark={isDark}
        selectedStatLabel={selectedStatLabel}
        selectedStat={selectedStat}
        mode={mode}
        gamePropsTeam={gamePropsTeam}
        perGameFilterData={perGameFilterData ?? undefined}
      />
    );
  }, [isDark, selectedStatLabel, selectedStat, mode, gamePropsTeam, perGameFilterData]);

  const nbaXAxisTick = useMemo(() => (
    <NbaXAxisTick
      data={chartData}
      logoByTeam={chartLogoByTeam}
      isDark={isDark}
      hideLogo={selectedTimeframe === 'last50'}
    />
  ), [chartData, chartLogoByTeam, isDark, selectedTimeframe]);

  const chartLoadingSkeleton = (
    <div className="h-full w-full flex flex-col" style={{ padding: '16px 8px 8px 8px' }}>
      <div className="flex-1 flex items-end justify-center gap-1 px-2 h-full">
        {[...Array(20)].map((_, idx) => {
          const heights = [45, 62, 38, 71, 55, 48, 65, 42, 58, 51, 47, 63, 39, 72, 56, 49, 66, 43, 59, 52];
          const height = heights[idx] || 48;
          return (
            <div
              key={idx}
              className="flex-1 max-w-[50px] flex flex-col items-center justify-end"
              style={{ height: '100%' }}
            >
              <div
                className={`w-full rounded-t animate-pulse ${isDark ? 'bg-gray-800' : 'bg-gray-200'}`}
                style={{
                  height: `${height}%`,
                  animationDelay: `${idx * 0.08}s`,
                  minHeight: '30px',
                  transition: 'height 0.3s ease',
                  minWidth: '28px',
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  );

  if (isLoading) {
    return chartLoadingSkeleton;
  }

  const subjectLabel = mode === 'team' ? 'team' : 'player';

  if (!logsForStatOptions.length) {
    return (
      <div className="h-full w-full flex items-center justify-center p-4">
        <div className="text-center max-w-sm">
          {hasSelectedPlayer ? (
            <>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                {isLoading
                  ? 'Loading game data…'
                  : `No game data for this ${subjectLabel}`}
              </p>
              {apiErrorHint && !isLoading && (
                <p className="mt-2 text-xs text-amber-600 dark:text-amber-400">{apiErrorHint}</p>
              )}
            </>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">{`Select a ${subjectLabel} to see game chart`}</p>
          )}
        </div>
      </div>
    );
  }

  if (hasSelectedPlayer && (!availableStats.length || !selectedStat)) {
    if (!apiErrorHint) {
      return chartLoadingSkeleton;
    }
    return (
      <div className="h-full w-full flex flex-col items-center justify-center p-4 text-center">
        <p className="text-sm text-gray-500 dark:text-gray-400">{`No game stat data for this ${subjectLabel} this season`}</p>
        {apiErrorHint && (
          <p className="mt-3 text-xs text-gray-400 dark:text-gray-500 max-w-md break-words">
            {apiErrorHint}
          </p>
        )}
      </div>
    );
  }

  const splitsToggleActive =
    showAdvancedFilters ||
    restDaysMode !== 'all' ||
    Boolean(activeTeammate) ||
    (splitVenueFilter !== 'all' && (splitVenueFilter === 'Home' || splitVenueFilter === 'Away'));

  const homeAwayButtonLabel =
    splitVenueFilter === 'Home' || splitVenueFilter === 'Away' ? splitVenueFilter : 'H/A';
  const restDaysButtonLabel =
    restDaysMode === '0'
      ? 'B2B'
      : restDaysMode === '1'
        ? '1d'
        : restDaysMode === '2plus'
          ? '2+'
          : 'Rest';

  const rightChartControls = (mlAuto = true) => (
    <div className={`flex items-center gap-1 sm:gap-2 md:gap-3 flex-shrink-0 min-w-0 ${mlAuto ? 'ml-auto' : ''}`}>
      {setShowAdvancedFilters != null && (
        <button
          type="button"
          onClick={() => {
            const next = !showAdvancedFilters;
            if (!next) {
              setSelectedAdvancedFilter(null);
              setRestDaysMode('all');
              setSplitVenueFilter('all');
              setIsHomeAwayDropdownOpen(false);
              setIsRestDaysDropdownOpen(false);
              setTeammateMenuOpen(false);
              clearTeammateFilter?.();
              setTeammateFilterName?.(null);
              setWithWithoutMode?.('with');
              resetAdvancedRanges();
            } else {
              setShowSplitsFilters(false);
              setIsHomeAwayDropdownOpen(false);
              setIsRestDaysDropdownOpen(false);
              setTeammateMenuOpen(false);
              // Keep opponent-rank data wiring for later; no slider UI on NBA for now.
              setSelectedAdvancedFilter(null);
            }
            setShowAdvancedFilters(next);
          }}
          className={`w-16 sm:w-20 px-1 sm:px-2 py-1.5 h-[32px] bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-900 dark:text-white hover:bg-gray-50 dark:hover:bg-gray-600 text-center flex items-center justify-center flex-shrink-0 ${
            splitsToggleActive
              ? 'bg-purple-100 dark:bg-purple-900/30 border-purple-300 dark:border-purple-600 shadow-[0_0_15px_rgba(139,92,246,0.5)] dark:shadow-[0_0_15px_rgba(139,92,246,0.7)]'
              : ''
          }`}
        >
          Splits
        </button>
      )}
      {showQuarterPicker && (
        <div className={`relative flex-shrink-0 ${isQuarterDropdownOpen ? 'z-[60]' : ''}`} ref={quarterDropdownRef}>
          <button
            type="button"
            onClick={() => {
              setIsTimeframeDropdownOpen(false);
              setIsHomeAwayDropdownOpen(false);
              setIsRestDaysDropdownOpen(false);
              setIsQuarterDropdownOpen(!isQuarterDropdownOpen);
            }}
            className={`px-1.5 sm:px-2.5 py-1.5 h-[32px] w-16 sm:w-20 bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-center flex items-center justify-center hover:bg-gray-50 dark:hover:bg-gray-600 ${
              selectedQuarter != null
                ? 'bg-purple-100 dark:bg-purple-900/30 border-purple-300 dark:border-purple-600 shadow-[0_0_15px_rgba(139,92,246,0.5)] dark:shadow-[0_0_15px_rgba(139,92,246,0.7)]'
                : ''
            }`}
            aria-label={`Choose quarter for ${quarterParent || 'stat'}`}
            aria-expanded={isQuarterDropdownOpen}
          >
            <span className="truncate">{selectedQuarter != null ? `Q${selectedQuarter}` : 'Q'}</span>
            <svg className="w-3 h-3 flex-shrink-0 ml-0.5 sm:ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          {isQuarterDropdownOpen && (
            <div className="absolute top-full right-0 mt-1 w-20 bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg z-[70] overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  applySelectedStat(quarterParent || 'points');
                  setIsQuarterDropdownOpen(false);
                }}
                className={`w-full px-2 py-1.5 text-xs font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 ${
                  selectedStat === quarterParent
                    ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                    : 'text-gray-900 dark:text-white'
                }`}
              >
                All
              </button>
              {quarterParent && quarterPickerOptions(quarterParent).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    applySelectedStat(opt.key);
                    setIsQuarterDropdownOpen(false);
                  }}
                  className={`w-full px-2 py-1.5 text-xs font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 ${
                    selectedStat === opt.key
                      ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                      : 'text-gray-900 dark:text-white'
                  }`}
                >
                  {opt.n}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {slotRightOfControls != null && (
        <div className="flex items-center flex-shrink-0">
          {slotRightOfControls}
        </div>
      )}
    </div>
  );

  return (
    <div
      className="h-full w-full pt-3 pb-2 flex flex-col px-2 box-border max-w-full min-w-0"
    >
      <div className="mb-4 sm:mb-5 md:mb-4 mt-0 w-full max-w-full">
        <div
          className="w-full max-w-full min-w-0 overflow-x-auto overflow-y-hidden overscroll-x-contain touch-pan-x custom-scrollbar stats-slider-scrollbar"
          style={{ scrollbarWidth: 'thin' }}
        >
          <div className="inline-flex flex-nowrap gap-1.5 sm:gap-1.5 md:gap-2 pb-1 pl-2">
            {pillStats.map((k) => (
              <StatPill
                key={k}
                label={formatStatLabel(k)}
                value={k}
                isSelected={
                  selectedStat === k ||
                  (quarterParent != null && k === quarterParent && selectedQuarter != null)
                }
                disabled={lockOtherStats && k !== selectedStat && k !== quarterParent}
                onSelect={applySelectedStat}
                isDark={isDark}
                darker
                lineCount={statLineCounts?.[k]}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Line / timeframe row. When Advanced is open, Splits+Rest share the Advanced row below. */}
      <div
        className={`space-y-2 sm:space-y-3 md:space-y-4 ${
          showAdvancedFilters || showSplitsFilters
            ? 'mb-3 sm:mb-4 md:mb-4 lg:mb-5'
            : 'mb-2 sm:mb-3 md:mb-4 lg:mb-6'
        }`}
      >
        <div className="flex items-center flex-wrap gap-1 sm:gap-2 md:gap-3 pl-0 sm:pl-0 ml-0 sm:ml-1">
          {slotLeftOfLine}
          <input
            id="betting-line-input"
            key={`line-${selectedStat}`}
            type="number"
            step={sliderStep}
            defaultValue={lineValue}
            min={yAxisConfig.domain[0]}
            max={yAxisConfig.domain[1]}
            onChange={(e) => {
              const raw = Number((e.target as HTMLInputElement).value);
              if (!Number.isFinite(raw)) return;
              const next = normalizeLineValue(raw);
              // Chart bars update locally (smooth). Emit for LineSelector live chips;
              // parents ignore while focused so the heavy dashboard doesn't re-render.
              setLineValue(next);
              if (lineSyncDebounceRef.current) {
                clearTimeout(lineSyncDebounceRef.current);
                lineSyncDebounceRef.current = null;
              }
              emitTransientLine(next);
            }}
            onBlur={(e) => {
              const raw = Number((e.target as HTMLInputElement).value);
              if (!Number.isFinite(raw)) {
                writeLineInputValue(lineValue, 'betting-line-input', { force: true });
                return;
              }
              const next = normalizeLineValue(raw);
              setLineValue(next);
              writeLineInputValue(next, 'betting-line-input', { force: true });
              if (lineSyncDebounceRef.current) {
                clearTimeout(lineSyncDebounceRef.current);
                lineSyncDebounceRef.current = null;
              }
              emitTransientLine(next);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
            className="w-20 sm:w-20 md:w-22 px-2.5 py-1.5 bg-white dark:bg-gray-900 dark:border-gray-700 border border-gray-300 rounded-lg text-sm font-medium text-gray-900 dark:text-white text-center focus:ring-2 focus:ring-purple-500 focus:border-purple-500"
            aria-label={`Set line value for ${selectedStatLabel}`}
          />
          <div className="relative" ref={timeframeDropdownRef}>
            <button
              type="button"
              onClick={() => {
                setIsQuarterDropdownOpen(false);
                setIsTimeframeDropdownOpen(!isTimeframeDropdownOpen);
              }}
              className="w-20 px-2 py-1.5 h-[32px] bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-center flex items-center justify-center hover:bg-gray-50 dark:hover:bg-gray-600"
            >
              <span className="truncate">{timeframeLabels[selectedTimeframe] || 'L10'}</span>
              <svg className="w-3 h-3 flex-shrink-0 ml-0.5 sm:ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {isTimeframeDropdownOpen && (
              <>
                <div className="absolute top-full right-0 mt-1 w-20 bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg z-50 max-h-64 overflow-y-auto">
                  {TIMEFRAME_OPTIONS.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => {
                        setSelectedTimeframe(tf);
                        setIsTimeframeDropdownOpen(false);
                      }}
                      className={`w-full px-2 py-1.5 text-xs font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 first:rounded-t-lg last:rounded-b-lg ${
                        selectedTimeframe === tf
                          ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                          : 'text-gray-900 dark:text-white'
                      }`}
                    >
                      {timeframeLabels[tf]}
                    </button>
                  ))}
                </div>
                <div className="fixed inset-0 z-40" onClick={() => setIsTimeframeDropdownOpen(false)} aria-hidden />
              </>
            )}
          </div>
          {!showAdvancedFilters && rightChartControls(true)}
        </div>

        {showAdvancedFilters && (
          <div className="relative z-40 flex items-center flex-nowrap gap-1 sm:gap-2 md:gap-3 min-w-0 w-full max-w-full overflow-visible">
            <div className={`relative flex-shrink-0 ${isHomeAwayDropdownOpen ? 'z-[60]' : ''}`} ref={homeAwayDropdownRef}>
              <button
                type="button"
                onClick={() => {
                  setIsTimeframeDropdownOpen(false);
                  setIsQuarterDropdownOpen(false);
                  setIsRestDaysDropdownOpen(false);
                  setTeammateMenuOpen(false);
                  setIsHomeAwayDropdownOpen((prev) => !prev);
                }}
                className={`w-16 sm:w-20 px-1 sm:px-2 py-1.5 h-[32px] bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-900 dark:text-white text-center flex items-center justify-center hover:bg-gray-50 dark:hover:bg-gray-600 ${
                  splitVenueFilter === 'Home' || splitVenueFilter === 'Away'
                    ? 'bg-purple-100 dark:bg-purple-900/30 border-purple-300 dark:border-purple-600'
                    : ''
                }`}
              >
                <span className="truncate">{homeAwayButtonLabel}</span>
                <svg className="w-3 h-3 flex-shrink-0 ml-0.5 sm:ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {isHomeAwayDropdownOpen && (
                <div className="absolute top-full left-0 mt-1 w-24 bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg z-[70] overflow-hidden">
                  {([
                    { key: 'all', label: 'All' },
                    { key: 'Home', label: 'Home' },
                    { key: 'Away', label: 'Away' },
                  ] as const).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onPointerDown={(e) => {
                        // Apply on pointerdown so the option wins before any outside/mousedown close.
                        e.preventDefault();
                        e.stopPropagation();
                        setSplitVenueFilter(option.key);
                        setIsHomeAwayDropdownOpen(false);
                      }}
                      className={`w-full px-2 py-1.5 text-xs font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 ${
                        splitVenueFilter === option.key
                          ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                          : 'text-gray-900 dark:text-white'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className={`relative flex-shrink-0 ${isRestDaysDropdownOpen ? 'z-[60]' : ''}`} ref={restDaysDropdownRef}>
              <button
                type="button"
                onClick={() => {
                  setIsTimeframeDropdownOpen(false);
                  setIsQuarterDropdownOpen(false);
                  setIsHomeAwayDropdownOpen(false);
                  setTeammateMenuOpen(false);
                  setIsRestDaysDropdownOpen((prev) => !prev);
                }}
                className={`w-16 sm:w-20 px-1 sm:px-2 py-1.5 h-[32px] bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-xl text-xs font-medium text-gray-900 dark:text-white text-center flex items-center justify-center hover:bg-gray-50 dark:hover:bg-gray-600 ${
                  restDaysMode !== 'all'
                    ? 'bg-purple-100 dark:bg-purple-900/30 border-purple-300 dark:border-purple-600'
                    : ''
                }`}
              >
                <span className="truncate">{restDaysButtonLabel}</span>
                <svg className="w-3 h-3 flex-shrink-0 ml-0.5 sm:ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {isRestDaysDropdownOpen && (
                <div className="absolute top-full left-0 mt-1 w-28 bg-white dark:bg-[#0a1929] border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg z-[70] overflow-hidden">
                  {([
                    { key: 'all', label: 'All' },
                    { key: '0', label: 'B2B' },
                    { key: '1', label: '1 day' },
                    { key: '2plus', label: '2+ days' },
                  ] as const).map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onPointerDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setRestDaysMode(option.key);
                        setIsRestDaysDropdownOpen(false);
                      }}
                      className={`w-full px-2 py-1.5 text-xs font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 ${
                        restDaysMode === option.key
                          ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                          : 'text-gray-900 dark:text-white'
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {canEditTeammate ? (
              <div
                className={`relative flex h-[32px] flex-shrink-0 items-stretch ${teammateMenuOpen ? 'z-[60]' : ''}`}
                ref={teammateMenuRef}
              >
                <button
                  type="button"
                  onClick={() => {
                    setIsHomeAwayDropdownOpen(false);
                    setIsRestDaysDropdownOpen(false);
                    setIsTimeframeDropdownOpen(false);
                    setIsQuarterDropdownOpen(false);
                    setTeammateMenuOpen((open) => !open);
                  }}
                  className={`flex h-full min-w-0 max-w-[9.5rem] items-center justify-center gap-1 border bg-white px-2 text-xs font-medium text-gray-900 hover:bg-gray-50 dark:bg-[#0a1929] dark:text-white dark:hover:bg-gray-600 sm:max-w-[12rem] sm:px-2.5 ${
                    activeTeammate ? 'rounded-l-xl' : 'rounded-xl'
                  } ${
                    activeTeammate
                      ? 'border-purple-300 bg-purple-100 dark:border-purple-600 dark:bg-purple-900/30'
                      : 'border-gray-300 dark:border-gray-600'
                  }`}
                >
                  <span className="truncate">
                    {activeTeammate
                      ? `${withWithoutMode === 'without' ? 'W/O' : 'With'} ${activeTeammate.split(/\s+/).pop()}`
                      : 'Teammate'}
                  </span>
                  <svg className="h-3 w-3 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {activeTeammate ? (
                  <button
                    type="button"
                    aria-label="Clear teammate"
                    onClick={() => {
                      clearTeammateFilter?.();
                      setTeammateFilterName?.(null);
                      setTeammateMenuOpen(false);
                    }}
                    className="flex h-full w-7 flex-shrink-0 items-center justify-center rounded-r-xl border border-l-0 border-purple-300 bg-purple-100 text-purple-800 hover:bg-purple-200 dark:border-purple-600 dark:bg-purple-900/30 dark:text-purple-200 dark:hover:bg-purple-900/50"
                  >
                    <svg width="8" height="8" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                      <path d="M1 1L7 7M7 1L1 7" />
                    </svg>
                  </button>
                ) : null}
                {teammateMenuOpen ? (
                  <div className="absolute top-full left-0 z-[70] mt-1 w-52 overflow-hidden rounded-lg border border-gray-300 bg-white shadow-lg dark:border-gray-600 dark:bg-[#0a1929] sm:w-56">
                    <div className="flex gap-1 border-b border-gray-200 p-1.5 dark:border-gray-700">
                      {(['with', 'without'] as const).map((modeOption) => {
                        const on = withWithoutMode === modeOption;
                        return (
                          <button
                            key={modeOption}
                            type="button"
                            onPointerDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setWithWithoutMode?.(modeOption);
                            }}
                            className={`flex-1 rounded-md px-2 py-1.5 text-xs font-medium ${
                              on
                                ? 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300'
                                : 'text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800'
                            }`}
                          >
                            {modeOption === 'with' ? 'With' : 'Without'}
                          </button>
                        );
                      })}
                    </div>
                    <div className="max-h-56 overflow-y-auto">
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          clearTeammateFilter?.();
                          setTeammateFilterName?.(null);
                          setTeammateMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 text-left text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-800 ${
                          !activeTeammate
                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300'
                            : 'text-gray-900 dark:text-white'
                        }`}
                      >
                        Any teammate
                      </button>
                      {teammateOptions.map((mate, index) => {
                        const selected = activeTeammate === mate.name;
                        return (
                          <button
                            key={mate.playerId || mate.name}
                            type="button"
                            onPointerDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setTeammateFilterName?.(mate.name);
                              setTeammateMenuOpen(false);
                            }}
                            className={`w-full px-2.5 py-1.5 text-left text-xs font-medium hover:bg-gray-100 dark:hover:bg-gray-800 ${
                              selected
                                ? 'bg-purple-100 text-purple-700 dark:bg-purple-900 dark:text-purple-300'
                                : 'text-gray-900 dark:text-white'
                            } ${index === teammateOptions.length - 1 ? 'rounded-b-lg' : ''}`}
                          >
                            {mate.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
            {rightChartControls(true)}
          </div>
        )}
      </div>

      {showSplitsFilters && (
        <div className="mb-2 px-2 lg:-mt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`text-xs font-semibold ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>Result</span>
            {([
              { key: 'all', label: 'All' },
              { key: 'wins', label: 'Wins' },
              { key: 'losses', label: 'Losses' },
            ] as const).map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setSplitResultFilter(option.key)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  splitResultFilter === option.key
                    ? 'bg-purple-600 text-white border-purple-400/30'
                    : 'bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-800'
                }`}
              >
                {option.label}
              </button>
            ))}

            <div className="flex items-center gap-1.5 w-full lg:w-auto lg:ml-auto">
              <div className="relative" ref={venueDropdownRef}>
                <button
                  type="button"
                  onClick={() => setIsVenueDropdownOpen((prev) => !prev)}
                  className="w-32 sm:w-36 md:w-40 lg:w-40 px-2 py-1.5 sm:px-2 sm:py-1.5 md:px-3 md:py-2 bg-white dark:bg-gray-900 dark:border-gray-700 border border-gray-300 rounded-xl text-xs sm:text-xs md:text-sm font-medium text-gray-900 dark:text-white focus:ring-2 focus:ring-purple-500 focus:border-purple-500 text-center flex items-center justify-center hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  <span className="truncate">
                    {splitVenueFilter === 'all'
                      ? `All venues (${totalVenueGames})`
                      : `${splitVenueFilter} (${venueCounts.get(splitVenueFilter) ?? 0})`}
                  </span>
                  <svg className="w-3 h-3 md:w-4 md:h-4 flex-shrink-0 ml-0.5 sm:ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                  </svg>
                </button>
                {isVenueDropdownOpen && (
                  <>
                    <div className="absolute top-full right-0 mt-1 w-44 sm:w-48 md:w-52 bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg shadow-lg z-50 max-h-64 overflow-y-auto">
                      <button
                        type="button"
                        onClick={() => {
                          setSplitVenueFilter('all');
                          setIsVenueDropdownOpen(false);
                        }}
                        className={`w-full px-2 py-1.5 sm:px-2.5 sm:py-2 text-xs sm:text-sm font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 first:rounded-t-lg ${
                          splitVenueFilter === 'all'
                            ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                            : 'text-gray-900 dark:text-white'
                        }`}
                      >
                        {`All venues (${totalVenueGames})`}
                      </button>
                      {visibleVenueOptions.map((venue, index) => (
                        <button
                          key={venue}
                          type="button"
                          onClick={() => {
                            setSplitVenueFilter(venue);
                            setIsVenueDropdownOpen(false);
                          }}
                          className={`w-full px-2 py-1.5 sm:px-2.5 sm:py-2 text-xs sm:text-sm font-medium text-left hover:bg-gray-100 dark:hover:bg-gray-800 ${
                            splitVenueFilter === venue
                              ? 'bg-purple-100 dark:bg-purple-900 text-purple-700 dark:text-purple-300'
                              : 'text-gray-900 dark:text-white'
                          } ${index === visibleVenueOptions.length - 1 ? 'rounded-b-lg' : ''}`}
                        >
                          {`${venue} (${venueCounts.get(venue) ?? 0})`}
                        </button>
                      ))}
                    </div>
                    <div className="fixed inset-0 z-40" onClick={() => setIsVenueDropdownOpen(false)} aria-hidden />
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 min-h-0 relative">
        {chartData.length === 0 && selectedTimeframe === 'h2h' ? (
          <div className="h-full w-full flex items-center justify-center p-4">
            <p className="text-sm text-gray-500 dark:text-gray-400">No recent H2H found</p>
          </div>
        ) : chartData.length === 0 ? (
          <div className="h-full w-full flex items-center justify-center p-4">
            <p className="text-sm text-gray-500 dark:text-gray-400">No stats match selected filters</p>
          </div>
        ) : dedupedGameLogs.length === 0 && hasActiveAdvancedRangeFilter ? (
          <div className="h-full w-full flex items-center justify-center p-4">
            <p className="text-sm text-gray-500 dark:text-gray-400">No stats match selected filters</p>
          </div>
        ) : (
          <SimpleChart
            key={`nba-chart-${showAdvancedFilters ? 'advanced' : 'base'}-${selectedAdvancedFilter ?? 'none'}`}
            chartData={chartData}
            yAxisConfig={yAxisConfig}
            isDark={isDark}
            bettingLine={lineValue}
            selectedStat={selectedStat === 'threeMade' ? 'fg3m' : selectedStat}
            attemptsOverlay={chancesOverlay ?? undefined}
            selectedTimeframe={selectedTimeframe}
            secondAxisData={showAdvancedFilters ? secondAxisData : null}
            selectedFilterForAxis={showAdvancedFilters ? selectedAdvancedFilter : null}
            secondaryRankAxisMax={30}
            customTooltip={customTooltip}
            customXAxisTick={nbaXAxisTick}
            yAxisTickFormatter={(value) => String(Math.round(value))}
            preservePrimaryYAxisTicks={
              selectedStat === 'moneyline' || /^q[1-4]_moneyline$/.test(selectedStat)
            }
            disableBarAnimation={false}
            barAnimationDuration={180}
            chartAnimationKey={`${mode}-${selectedStat}-${selectedTimeframe}-${chartData.map((row) => row.xKey).join('|')}`}
            teammateFilterName={null}
            withWithoutMode={withWithoutMode}
            clearTeammateFilter={undefined}
            centerAverageOverlay={true}
            averageOverlayLowerOnMobile={true}
            averageOverlayLower={showAdvancedFilters}
            averageOverlayLowerExtra={showAdvancedFilters}
            averageOverlayInsideChart={showAdvancedFilters}
            desktopChartLeftInset={24}
            desktopChartRightInset={8}
            desktopChartRightInsetWithSecondAxis={64}
            desktopChartRightMargin={8}
            desktopChartRightMarginWithSecondAxis={4}
            yAxisWidth={26}
          />
        )}
      </div>
    </div>
  );
}
