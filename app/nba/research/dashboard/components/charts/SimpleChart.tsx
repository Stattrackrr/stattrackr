'use client';

import { useMemo, useCallback, useEffect, useRef, useState, memo, type ReactNode } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Cell,
  ComposedChart,
  Line,
  Tooltip,
} from 'recharts';
import StaticLabelList from './StaticLabelList';
import CustomXAxisTick from './CustomXAxisTick';
import { CHART_CONFIG } from '../../constants';
import { tennisValueHitsOver } from '@/lib/tennis/oddsTypes';
import { renderUpcomingBarShape } from '@/components/charts/UpcomingGameTooltip';

const NBA_PCT_STATS = ['fg3_pct', 'fg_pct', 'ft_pct', 'opp_fg_pct', 'opp_fg3_pct', 'opp_ft_pct'];

function isChartPercentageStat(stat: string): boolean {
  return NBA_PCT_STATS.includes(stat) || /Pct$/i.test(stat) || /_pct$/i.test(stat);
}

interface SimpleChartProps {
  isLoading?: boolean;
  chartData: Array<{ value: number | null; [key: string]: any }>;
  yAxisConfig: { domain: [number, number]; ticks: number[] };
  isDark: boolean;
  bettingLine: number;
  selectedStat: string;
  selectedTimeframe?: string;
  secondAxisData?: Array<{ gameId: string; gameDate: string; value: number | null }> | null;
  selectedFilterForAxis?: string | null;
  customTooltip?: any;
  teammateFilterId?: number | null;
  teammateFilterName?: string | null;
  withWithoutMode?: 'with' | 'without';
  clearTeammateFilter?: () => void;
  homeAway?: 'ALL' | 'HOME' | 'AWAY' | string;
  excludeBlowouts?: boolean;
  excludeBackToBack?: boolean;
  onChangeHomeAway?: (value: 'ALL' | 'HOME' | 'AWAY') => void;
  onExcludeBlowoutsChange?: (value: boolean) => void;
  onExcludeBackToBackChange?: (value: boolean) => void;
  customXAxisTick?: any;
  /** Optional Y-axis tick label formatter (e.g. show "-" for bottom tick in AFL chart) */
  yAxisTickFormatter?: (value: number) => string;
  /** When true, hide the in-chart Avg + Hit overlay (e.g. when parent shows it in advanced row) */
  hideAverageOverlay?: boolean;
  /** When true, position the Avg + Hit overlay in the center (e.g. when AFL Advanced is open, like NBA second axis) */
  centerAverageOverlay?: boolean;
  /** When true, on mobile position the Avg + Hit overlay lower so it doesn't sit on the Team/controls row (AFL). */
  averageOverlayLowerOnMobile?: boolean;
  /** When true, lower the Avg + Hit overlay on all breakpoints. */
  averageOverlayLower?: boolean;
  /** Extra lowering for layouts with reduced controls height (e.g. advanced open with no selected filter). */
  averageOverlayLowerExtra?: boolean;
  /** When true, lift the Avg + Hit overlay further above the chart. */
  averageOverlayHigher?: boolean;
  /** When true, sit the Avg + Hit overlay inside the chart top edge. */
  averageOverlayInsideChart?: boolean;
  /** Optional control rendered on the same row as the avg/hit overlay. */
  overlayEnd?: ReactNode;
  /** Optional max value for rank-based secondary Y-axis (AFL uses 18 teams, NBA uses 30). */
  secondaryRankAxisMax?: number;
  /** Optional desktop left inset for plotted area + overlays. */
  desktopChartLeftInset?: number;
  /** Optional desktop right inset for plotted area + overlays (single axis). */
  desktopChartRightInset?: number;
  /** Optional desktop right inset for plotted area + overlays when second axis is shown. */
  desktopChartRightInsetWithSecondAxis?: number;
  /** Optional desktop right margin for recharts canvas (single axis). */
  desktopChartRightMargin?: number;
  /** Optional desktop right margin for recharts canvas when second axis is shown. */
  desktopChartRightMarginWithSecondAxis?: number;
  /** Optional Y-axis width for the primary axis on desktop. */
  yAxisWidth?: number;
  /** Optional extra styling for the primary Y-axis tick labels. */
  yAxisTickStyle?: Record<string, string | number>;
  /** When true, preserve the provided primary Y-axis tick positions exactly. */
  preservePrimaryYAxisTicks?: boolean;
  /** Optional X-axis height for custom tick layouts. */
  xAxisHeight?: number;
  /** Optional bottom margin for the chart canvas. */
  chartBottomMargin?: number;
  /** When true, hide numeric labels drawn on bars. */
  hideBarValueLabels?: boolean;
  /** When true, hide the horizontal betting/reference line overlay. */
  hideBettingLineOverlay?: boolean;
  /** When true, prevent Recharts from replaying bar animations on parent re-renders. */
  disableBarAnimation?: boolean;
  /** Bar grow animation duration in ms when animation is enabled. */
  barAnimationDuration?: number;
  /** Recharts bar animation easing (e.g. ease-out). */
  barAnimationEasing?: 'ease' | 'ease-in' | 'ease-out' | 'ease-in-out' | 'linear';
  /** Bumps chart/bar keys so animations replay on stat/mode/timeframe changes. */
  chartAnimationKey?: string;
  /** Minimum pixel height for zero-value bars (tennis 0/1 moneyline losses). */
  minBarSize?: number;
  /** Draw `stats[totalKey]` as a grey bar behind `stats[madeKey]` (3PA behind 3PM). Defaults to 3PM for `fg3m`. */
  attemptsOverlay?: { madeKey: string; totalKey: string } | null;
  [key: string]: any; // Accept other props for compatibility
}

const SimpleChart = memo(function SimpleChart({
  isLoading,
  chartData,
  yAxisConfig,
  isDark,
  bettingLine,
  selectedStat,
  selectedTimeframe,
  secondAxisData,
  selectedFilterForAxis,
  customTooltip,
  teammateFilterId,
  teammateFilterName,
  withWithoutMode,
  clearTeammateFilter,
  homeAway = 'ALL',
  excludeBlowouts = false,
  excludeBackToBack = false,
  onChangeHomeAway,
  onExcludeBlowoutsChange,
  onExcludeBackToBackChange,
  customXAxisTick,
  yAxisTickFormatter,
  hideAverageOverlay = false,
  centerAverageOverlay = false,
  averageOverlayLowerOnMobile = false,
  averageOverlayLower = false,
  averageOverlayLowerExtra = false,
  averageOverlayHigher = false,
  averageOverlayInsideChart = false,
  overlayEnd,
  secondaryRankAxisMax,
  desktopChartLeftInset = 32,
  desktopChartRightInset = 14,
  desktopChartRightInsetWithSecondAxis = 77,
  desktopChartRightMargin = 14,
  desktopChartRightMarginWithSecondAxis = 5,
  yAxisWidth = 32,
  yAxisTickStyle,
  preservePrimaryYAxisTicks = false,
  xAxisHeight = 40,
  chartBottomMargin = 19,
  hideBarValueLabels = false,
  hideBettingLineOverlay = false,
  disableBarAnimation = false,
  barAnimationDuration = 180,
  barAnimationEasing = 'ease-out',
  chartAnimationKey = '',
  forceGreyBars = false,
  minBarSize = 0,
  attemptsOverlay,
}: SimpleChartProps) {
  const overlay =
    attemptsOverlay !== undefined
      ? attemptsOverlay
      : selectedStat === 'fg3m'
        ? { madeKey: 'fg3m', totalKey: 'fg3a' }
        : null;
  // Detect mobile for hiding Y-axis and X-axis tick marks
  const [isMobile, setIsMobile] = useState(false);
  const [mobileTooltipActive, setMobileTooltipActive] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const lastPayloadRef = useRef<{ payload: any[]; coordinate?: { x: number; y: number }; props: any } | null>(null);
  const isTogStat = selectedStat === 'percent_played';
  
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

  const handleChartTouchStart = useCallback((e: React.TouchEvent) => {
    if (!isMobile) return;
    setIsDragging(false);
    if (e.touches?.length > 0) {
      const t = e.touches[0];
      touchStartRef.current = { x: t.clientX, y: t.clientY };
    } else {
      touchStartRef.current = null;
    }
  }, [isMobile]);

  const handleChartTouchMove = useCallback((e: React.TouchEvent) => {
    if (!isMobile || !touchStartRef.current || !e.touches?.length) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;
    if (dx * dx + dy * dy > 16) setIsDragging(true);
  }, [isMobile]);

  const handleChartTouchEnd = useCallback(() => {
    if (!isMobile) return;
    touchStartRef.current = null;
    if (isDragging) {
      setIsDragging(false);
      setMobileTooltipActive(false);
      lastPayloadRef.current = null;
      return;
    }
    setIsDragging(false);
    setMobileTooltipActive(prev => {
      if (prev) lastPayloadRef.current = null;
      return !prev;
    });
  }, [isMobile, isDragging]);

  const handleChartMouseLeave = useCallback(() => {
    if (isMobile) {
      setMobileTooltipActive(false);
      lastPayloadRef.current = null;
    }
  }, [isMobile]);

  const adjustedTooltip = useCallback((props: any) => {
    if (!customTooltip) return null;
    if (props?.active && props?.payload?.length) {
      lastPayloadRef.current = { payload: props.payload, coordinate: props.coordinate, props };
    }
    if (isMobile) {
      if (!mobileTooltipActive) return null;
      const p = lastPayloadRef.current;
      if (!p?.payload?.length) return null;
      return customTooltip({ ...props, active: true, payload: p.payload, coordinate: p.coordinate ?? props.coordinate });
    }
    if (!props?.active || !props?.payload?.length) return null;
    return customTooltip({ ...props, coordinate: props.coordinate });
  }, [isMobile, mobileTooltipActive, customTooltip]);

  // Calculate initial background gradient (only when chartData or isDark changes)
  const getBackgroundGradient = useCallback((overPercent: number, underPercent: number) => {
    if (overPercent > 60) {
      return isDark 
        ? 'radial-gradient(ellipse at center, rgba(34, 197, 94, 0.28) 0%, rgba(34, 197, 94, 0.20) 15%, rgba(34, 197, 94, 0.12) 30%, rgba(34, 197, 94, 0.06) 45%, rgba(34, 197, 94, 0.02) 60%, rgba(34, 197, 94, 0.008) 75%, rgba(34, 197, 94, 0.003) 85%, rgba(34, 197, 94, 0.001) 92%, rgba(34, 197, 94, 0.0002) 97%, transparent 100%)'
        : 'radial-gradient(ellipse at center, rgba(34, 197, 94, 0.20) 0%, rgba(34, 197, 94, 0.14) 15%, rgba(34, 197, 94, 0.09) 30%, rgba(34, 197, 94, 0.045) 45%, rgba(34, 197, 94, 0.015) 60%, rgba(34, 197, 94, 0.006) 75%, rgba(34, 197, 94, 0.002) 85%, rgba(34, 197, 94, 0.0006) 92%, rgba(34, 197, 94, 0.0001) 97%, transparent 100%)';
    } else if (underPercent > 60) {
      return isDark
        ? 'radial-gradient(ellipse at center, rgba(239, 68, 68, 0.28) 0%, rgba(239, 68, 68, 0.20) 15%, rgba(239, 68, 68, 0.12) 30%, rgba(239, 68, 68, 0.06) 45%, rgba(239, 68, 68, 0.02) 60%, rgba(239, 68, 68, 0.008) 75%, rgba(239, 68, 68, 0.003) 85%, rgba(239, 68, 68, 0.001) 92%, rgba(239, 68, 68, 0.0002) 97%, transparent 100%)'
        : 'radial-gradient(ellipse at center, rgba(239, 68, 68, 0.20) 0%, rgba(239, 68, 68, 0.14) 15%, rgba(239, 68, 68, 0.09) 30%, rgba(239, 68, 68, 0.045) 45%, rgba(239, 68, 68, 0.015) 60%, rgba(239, 68, 68, 0.006) 75%, rgba(239, 68, 68, 0.002) 85%, rgba(239, 68, 68, 0.0006) 92%, rgba(239, 68, 68, 0.0001) 97%, transparent 100%)';
    } else if (overPercent > underPercent && overPercent > 40) {
      return isDark
        ? 'radial-gradient(ellipse at center, rgba(34, 197, 94, 0.16) 0%, rgba(34, 197, 94, 0.11) 15%, rgba(34, 197, 94, 0.06) 30%, rgba(34, 197, 94, 0.03) 45%, rgba(34, 197, 94, 0.012) 60%, rgba(34, 197, 94, 0.005) 75%, rgba(34, 197, 94, 0.002) 85%, rgba(34, 197, 94, 0.0006) 92%, rgba(34, 197, 94, 0.0001) 97%, transparent 100%)'
        : 'radial-gradient(ellipse at center, rgba(34, 197, 94, 0.12) 0%, rgba(34, 197, 94, 0.085) 15%, rgba(34, 197, 94, 0.055) 30%, rgba(34, 197, 94, 0.024) 45%, rgba(34, 197, 94, 0.008) 60%, rgba(34, 197, 94, 0.003) 75%, rgba(34, 197, 94, 0.001) 85%, rgba(34, 197, 94, 0.0003) 92%, rgba(34, 197, 94, 0.00005) 97%, transparent 100%)';
    } else if (underPercent > overPercent && underPercent > 40) {
      return isDark
        ? 'radial-gradient(ellipse at center, rgba(239, 68, 68, 0.16) 0%, rgba(239, 68, 68, 0.11) 15%, rgba(239, 68, 68, 0.06) 30%, rgba(239, 68, 68, 0.03) 45%, rgba(239, 68, 68, 0.012) 60%, rgba(239, 68, 68, 0.005) 75%, rgba(239, 68, 68, 0.002) 85%, rgba(239, 68, 68, 0.0006) 92%, rgba(239, 68, 68, 0.0001) 97%, transparent 100%)'
        : 'radial-gradient(ellipse at center, rgba(239, 68, 68, 0.12) 0%, rgba(239, 68, 68, 0.085) 15%, rgba(239, 68, 68, 0.055) 30%, rgba(239, 68, 68, 0.024) 45%, rgba(239, 68, 68, 0.008) 60%, rgba(239, 68, 68, 0.003) 75%, rgba(239, 68, 68, 0.001) 85%, rgba(239, 68, 68, 0.0003) 92%, rgba(239, 68, 68, 0.00005) 97%, transparent 100%)';
    }
    return '';
  }, [isDark]);

  const isSpreadLikeStat = useMemo(
    () => selectedStat === 'spread' || /^q[1-4]_spread$/.test(selectedStat),
    [selectedStat]
  );

  const isThreeWayMoneylineStat = useMemo(
    () => selectedStat === 'moneyline' && Number(yAxisConfig?.domain?.[0]) < 0,
    [selectedStat, yAxisConfig]
  );

  const isBinaryMoneylineStat = useMemo(
    () =>
      (selectedStat === 'moneyline' || /^q[1-4]_moneyline$/.test(selectedStat)) &&
      Number(yAxisConfig?.domain?.[0]) >= 0,
    [selectedStat, yAxisConfig]
  );

  const getBarState = useCallback((value: number | null, line: number): 'over' | 'push' | 'under' | 'na' => {
    if (value === null || value === undefined || !Number.isFinite(value)) return 'na';
    if (isTogStat) return 'push';
    if (isBinaryMoneylineStat) {
      return value >= 1 ? 'over' : 'under';
    }
    if (isThreeWayMoneylineStat) {
      if (line >= 0.5) {
        if (value >= 1) return 'over';
        if (value === 0) return 'push';
        return 'under';
      }
      if (line <= -0.5) {
        if (value <= -1) return 'over';
        if (value === 0) return 'push';
        return 'under';
      }
      return value === 0 ? 'over' : 'under';
    }
    if (isSpreadLikeStat) return tennisValueHitsOver('spread', value, line) ? 'over' : 'under';
    if (tennisValueHitsOver(selectedStat, value, line)) return 'over';
    if (value < line) return 'under';
    return 'push';
  }, [isTogStat, isBinaryMoneylineStat, isThreeWayMoneylineStat, isSpreadLikeStat, selectedStat]);

  // Initial background gradient (recalculates when chartData, bettingLine, or isDark changes)
  // OPTIMIZATION: Single pass through array instead of two filters
  const initialBackgroundGradient = useMemo(() => {
    if (forceGreyBars || isTogStat) return '';
    if (!chartData || chartData.length === 0) return '';
    const total = chartData.length;
    let overCount = 0;
    let underCount = 0;
    let counted = 0;
    for (let i = 0; i < total; i++) {
      if (chartData[i]?.isUpcoming) continue;
      const value = chartData[i].value;
      const state = getBarState(value, bettingLine);
      if (state === 'na' || state === 'push') continue;
      counted++;
      if (state === 'over') overCount++;
      else underCount++;
    }
    const overPercent = counted > 0 ? (overCount / counted) * 100 : 0;
    const underPercent = counted > 0 ? (underCount / counted) * 100 : 0;
    return getBackgroundGradient(overPercent, underPercent);
  }, [chartData, bettingLine, getBackgroundGradient, getBarState, isTogStat, forceGreyBars]);
  
  const backgroundGradientRef = useRef(initialBackgroundGradient);
  const getBackgroundGradientRef = useRef(getBackgroundGradient);
  
  // Update refs when they change
  useEffect(() => {
    backgroundGradientRef.current = initialBackgroundGradient;
    getBackgroundGradientRef.current = getBackgroundGradient;
  }, [initialBackgroundGradient, getBackgroundGradient]);

  // Determine bar color based on value vs betting line
  const getBarColor = useCallback((value: number | null, line: number, isUpcoming = false) => {
    if (isUpcoming) return 'transparent';
    if (forceGreyBars) return isDark ? '#4b5563' : '#9ca3af';
    if (value === null || value === undefined || !Number.isFinite(value)) return '#94a3b8'; // no BDL Q1 row
    const state = getBarState(value, line);
    if (state === 'na' || state === 'push') return '#6b7280';
    return state === 'over' ? '#10b981' : '#ef4444';
  }, [getBarState, forceGreyBars, isDark]);

  const isCompositeStat = ['pra', 'pr', 'pa', 'ra'].includes(selectedStat);
  const hasTeammateOverlay = (teammateFilterId != null || teammateFilterName) && !!clearTeammateFilter;
  const activeSplitFilters = useMemo(() => {
    const out: string[] = [];
    if (homeAway === 'HOME' || homeAway === 'AWAY') out.push(`H/A: ${homeAway}`);
    if (excludeBlowouts) out.push('Exclude Blowouts');
    if (excludeBackToBack) out.push('No B2B');
    return out;
  }, [homeAway, excludeBlowouts, excludeBackToBack]);

  // Memoize cells - skip for composite stats (they use custom chopped shape)
  const barCells = useMemo(() => {
    if (isCompositeStat) return null;
    return chartData.map((entry, index) => (
      <Cell 
        key={`cell-${index}`} 
        fill={getBarColor(entry.value, bettingLine, Boolean(entry.isUpcoming))}
        data-bar-index={index}
        data-bar-value={entry.value}
        data-upcoming={entry.isUpcoming ? '1' : undefined}
      />
    ));
  }, [chartData, getBarColor, bettingLine, isCompositeStat]);

  // Merge second axis data with main data
  const mergedChartData = useMemo(() => {
    if (!secondAxisData || !selectedFilterForAxis) {
      return chartData;
    }
    
    // Create a map of second axis values by gameId
    const secondAxisMap = new Map<string, number | null>();
    secondAxisData.forEach(item => {
      secondAxisMap.set(item.gameId, item.value);
    });
    
    // Merge into main data
    const merged = chartData.map((item: any) => {
      const lookupKey = item.xKey || String(item.game?.id || item.gameId || '');
      const secondValue = secondAxisMap.get(lookupKey) ?? null;
      
      return {
        ...item,
        secondAxisValue: secondValue,
      };
    });
    
    return merged;
  }, [chartData, secondAxisData, selectedFilterForAxis]);

  // Store chartData in ref so event handler always has latest data
  const chartDataRef = useRef(chartData);
  useEffect(() => {
    chartDataRef.current = chartData;
  }, [chartData]);
  const forceGreyBarsRef = useRef(forceGreyBars);
  useEffect(() => {
    forceGreyBarsRef.current = forceGreyBars;
  }, [forceGreyBars]);

  // Function to update bar colors via DOM (no React re-renders)
  // This function directly manipulates DOM, matching original recolorBarsFast pattern
  const updateBarColors = useCallback((line: number) => {
    const data = chartDataRef.current;
    if (!data || data.length === 0) return;

    const greyFill = isDark ? '#4b5563' : '#9ca3af';
    if (forceGreyBarsRef.current) {
      document.querySelectorAll('[data-bar-index], .simple-chart-grey-bar').forEach((el: Element) => {
        const fill = el.getAttribute('fill');
        if (!fill || fill === 'transparent' || fill === 'none') return;
        el.setAttribute('fill', greyFill);
        el.setAttribute('data-state', 'grey');
      });
      return;
    }
    
    const rects = document.querySelectorAll('[data-bar-index]');
    if (rects.length === 0) return; // No bars found
    
    rects.forEach((el: any) => {
      // Skip if this doesn't have the data attribute
      if (!el.hasAttribute('data-bar-index')) return;
      
      const idxAttr = el.getAttribute('data-bar-index');
      if (idxAttr == null) return;
      
      const i = parseInt(idxAttr, 10);
      if (!Number.isFinite(i) || !data[i]) return;
      if (data[i].isUpcoming || el.getAttribute('data-upcoming') === '1') {
        el.setAttribute('data-state', 'upcoming');
        el.setAttribute('fill', 'transparent');
        return;
      }
      
      const barValue = data[i].value;
      if (barValue === null || barValue === undefined || !Number.isFinite(barValue)) {
        el.setAttribute('data-state', 'na');
        el.setAttribute('fill', '#94a3b8');
        return;
      }
      const barState = getBarState(barValue, line);
      const newState = isTogStat ? 'neutral' : barState;
      const currentState = el.getAttribute('data-state');
      if (currentState === newState) return; // Skip if state hasn't changed
      
      const newColor = isTogStat
        ? '#6b7280'
        : (newState === 'over' ? '#10b981' : newState === 'push' ? '#9ca3af' : '#ef4444');
      
      // Update using setAttribute only (matching original recolorBarsFast pattern)
      el.setAttribute('data-state', newState);
      el.setAttribute('fill', newColor);
    });
  }, [getBarState, isTogStat, isDark]);

  // Update bar colors and background glow via DOM when betting line changes (prevents re-renders)
  useEffect(() => {
    if (!chartData || chartData.length === 0) return;
    if (forceGreyBars) {
      backgroundGradientRef.current = '';
      const glowElement = document.querySelector('[data-chart-glow]') as HTMLElement | null;
      if (glowElement) glowElement.style.background = '';
      updateBarColors(bettingLine);
      return;
    }
    
    // Update bar colors via DOM (no React re-renders)
    updateBarColors(bettingLine);
    
    // Update background glow gradient (use setTimeout to ensure DOM is ready)
    const timeoutId = setTimeout(() => {
      if (isTogStat) {
        backgroundGradientRef.current = '';
        const glowElement = document.querySelector('[data-chart-glow]') as HTMLElement;
        if (glowElement) {
          glowElement.style.background = '';
        }
        return;
      }
      const counted = chartData.filter((d) => d.value !== null && d.value !== undefined && Number.isFinite(d.value));
      const classified = counted
        .map((d) => getBarState(d.value as number, bettingLine))
        .filter((state) => state === 'over' || state === 'under');
      const total = classified.length;
      const overCount = classified.filter((state) => state === 'over').length;
      const underCount = classified.filter((state) => state === 'under').length;
      const overPercent = total > 0 ? (overCount / total) * 100 : 0;
      const underPercent = total > 0 ? (underCount / total) * 100 : 0;
      const newGradient = getBackgroundGradient(overPercent, underPercent);
      
      if (newGradient !== backgroundGradientRef.current) {
        backgroundGradientRef.current = newGradient;
        const glowElement = document.querySelector('[data-chart-glow]') as HTMLElement;
        if (glowElement) {
          glowElement.style.background = newGradient;
        }
      }
    }, 0);
    
    return () => clearTimeout(timeoutId);
  }, [bettingLine, chartData, getBackgroundGradient, getBarState, updateBarColors, isTogStat, forceGreyBars]);

  // Ensure colors are set correctly on initial render (after DOM is ready)
  useEffect(() => {
    if (!chartData || chartData.length === 0) return;
    
    // Use multiple timeouts to ensure DOM is fully rendered
    const timeout1 = setTimeout(() => updateBarColors(bettingLine), 50);
    const timeout2 = setTimeout(() => updateBarColors(bettingLine), 200);
    
    return () => {
      clearTimeout(timeout1);
      clearTimeout(timeout2);
    };
  }, [chartData, updateBarColors, bettingLine]);

  // Store updateBarColors in ref for stable event handler
  const updateBarColorsRef = useRef(updateBarColors);
  useEffect(() => {
    updateBarColorsRef.current = updateBarColors;
  }, [updateBarColors]);

  // Store selectedStat in ref for window function (stable reference)
  const selectedStatRef = useRef(selectedStat);
  useEffect(() => {
    selectedStatRef.current = selectedStat;
  }, [selectedStat]);

  // Expose update function on window for parent to call directly (like original recolorBarsFast)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      (window as any).__simpleChartRecolorBars = (value: number) => {
        if (!Number.isFinite(value)) return;
        // Call via ref to get latest function with correct selectedStat
        updateBarColorsRef.current(value);
        if (forceGreyBarsRef.current) return;
        
        // Also update background glow
        const data = chartDataRef.current;
        if (data && data.length > 0) {
          if (isTogStat) return;
          const known = data.filter(
            (d) => d.value !== null && d.value !== undefined && Number.isFinite(d.value as number)
          );
          const classified = known
            .map((d) => getBarState(d.value as number, value))
            .filter((state) => state === 'over' || state === 'under');
          const total = classified.length;
          const overCount = classified.filter((state) => state === 'over').length;
          const underCount = classified.filter((state) => state === 'under').length;
          const overPercent = total > 0 ? (overCount / total) * 100 : 0;
          const underPercent = total > 0 ? (underCount / total) * 100 : 0;
          const newGradient = getBackgroundGradientRef.current(overPercent, underPercent);
          
          if (newGradient !== backgroundGradientRef.current) {
            backgroundGradientRef.current = newGradient;
            const glowElement = document.querySelector('[data-chart-glow]') as HTMLElement;
            if (glowElement) {
              glowElement.style.background = newGradient;
            }
          }
        }
      };
      
      return () => {
        delete (window as any).__simpleChartRecolorBars;
      };
    }
  }, [getBarState, isTogStat]); // Use refs for runtime data; include TOG mode

  // Listen for transient-line event for instant updates while dragging
  useEffect(() => {
    const handleTransientLine = (event: Event) => {
      const customEvent = event as CustomEvent;
      const value = customEvent.detail?.value;
      if (value === undefined || !Number.isFinite(value)) return;
      
      // CRITICAL: Update bar colors instantly via DOM FIRST (no React state updates to prevent re-renders)
      // Use ref to get latest function, do this synchronously to ensure instant visual feedback
      updateBarColorsRef.current(value);
      if (forceGreyBarsRef.current) return;
      
      // Update background glow gradient instantly (also DOM manipulation)
      const data = chartDataRef.current;
      if (data && data.length > 0) {
        if (isTogStat) return;
        const known = data.filter(
          (d) => d.value !== null && d.value !== undefined && Number.isFinite(d.value as number)
        );
        const classified = known
          .map((d) => getBarState(d.value as number, value))
          .filter((state) => state === 'over' || state === 'under');
        const total = classified.length;
        const overCount = classified.filter((state) => state === 'over').length;
        const underCount = classified.filter((state) => state === 'under').length;
        const overPercent = total > 0 ? (overCount / total) * 100 : 0;
        const underPercent = total > 0 ? (underCount / total) * 100 : 0;
        const newGradient = getBackgroundGradientRef.current(overPercent, underPercent);
        
        if (newGradient !== backgroundGradientRef.current) {
          backgroundGradientRef.current = newGradient;
          const glowElement = document.querySelector('[data-chart-glow]') as HTMLElement;
          if (glowElement) {
            glowElement.style.background = newGradient;
          }
        }
      }
      
      // DON'T update state - causes re-renders which are laggy
      // Bar colors and background glow update instantly via DOM
      // ReferenceLine will update after debounce via bettingLine prop
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('transient-line', handleTransientLine, { passive: true });
      return () => {
        window.removeEventListener('transient-line', handleTransientLine);
      };
    }
  }, [getBarState, selectedStat, isTogStat]); // Only depend on stat-mode helpers

  // Calculate Y-axis config for second axis
  const secondAxisConfig = useMemo(() => {
    if (!selectedFilterForAxis || !secondAxisData) return null;
    
    const values = secondAxisData
      .map(item => item.value)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    
    if (values.length === 0) return null;
    
    const dataMin = Math.min(...values);
    const dataMax = Math.max(...values);
    
    // Special handling for rank filters: configurable team count (NBA=30, AFL=18).
    // AFL opponent-rank filters use keys like "rank_disposals", "rank_uncontested_possessions", etc.
    const isRankFilter =
      selectedFilterForAxis === 'dvp_rank' ||
      selectedFilterForAxis === 'opponent_rank' ||
      selectedFilterForAxis.startsWith('rank_');
    if (isRankFilter) {
      const rankMax = Number.isFinite(secondaryRankAxisMax as number)
        ? Math.max(1, Math.round(secondaryRankAxisMax as number))
        : 30;
      const min = 0;
      const max = rankMax;
      const tickStep = max <= 20 ? 3 : 5;
      const ticks: number[] = [];
      for (let t = min; t <= max; t += tickStep) ticks.push(t);
      if (ticks[ticks.length - 1] !== max) ticks.push(max);
      return { domain: [min, max] as [number, number], ticks, dataMin, dataMax };
    }
    
    // Special handling for game pace
    if (selectedFilterForAxis === 'pace') {
      const paddedMin = dataMin * 0.97;
      const min = Math.floor(paddedMin / 5) * 5;
      const paddedMax = dataMax * 1.05;
      const max = Math.ceil(paddedMax / 5) * 5;
      const range = max - min;
      const tickCount = Math.max(6, Math.min(7, Math.floor(range / 10) + 1));
      const step = range / (tickCount - 1);
      const ticks = Array.from({ length: tickCount }, (_, i) => Math.round(min + step * i));
      return { domain: [min, max] as [number, number], ticks, dataMin, dataMax };
    }
    
    // Default: start at 0
    const min = 0;
    const paddedMax = dataMax * 1.05;
    const roughMax = Math.ceil(paddedMax);
    const max = Math.ceil(roughMax / 5) * 5;
    const tickCount = 6;
    const step = max / (tickCount - 1);
    const ticks = Array.from({ length: tickCount }, (_, i) => Math.round(min + step * i));
    return { domain: [min, max] as [number, number], ticks, dataMin, dataMax };
  }, [secondAxisData, selectedFilterForAxis, secondaryRankAxisMax]);

  const hasSecondAxis = selectedFilterForAxis && secondAxisData && secondAxisConfig;
  const ChartComponent = hasSecondAxis ? ComposedChart : BarChart;
  const animationKeySuffix = chartAnimationKey ? `${chartAnimationKey}-` : '';

  // Format label value based on stat type
  // Memoize this to a stable reference - only changes when selectedStat changes
  const formatChartLabel = useMemo(() => {
    return (value: any): string => {
      const numValue = typeof value === 'number' ? value : parseFloat(value) || 0;
      if (isChartPercentageStat(selectedStat)) return `${numValue.toFixed(1)}%`;
      if (selectedStat === 'dominanceRatio') return numValue.toFixed(2);
      return `${numValue}`;
    };
  }, [selectedStat]);

  // Memoize the label list component - only re-renders when data/stat changes, NOT when betting line changes
  const memoizedLabelList = useMemo(() => {
    return (
      <StaticLabelList 
        isDark={isDark} 
        formatChartLabel={formatChartLabel} 
        fontSizePx={isChartPercentageStat(selectedStat) ? 9 : 12}
        selectedStat={selectedStat}
        chartData={mergedChartData}
      />
    );
  }, [isDark, formatChartLabel, chartData.length, selectedStat, mergedChartData]);

  // Y-axis ticks: evenly spaced. Use 3 ticks when range is small to avoid uneven/duplicate labels, else 4.
  const limitTicks = useCallback((ticks: number[], domain: [number, number]) => {
    if (!domain || !ticks || ticks.length === 0) {
      return ticks || [];
    }
    
    const [minY, maxY] = domain;
    
    const minTick = minY === 0 || domain[0] === 0 ? 0 : minY;
    const maxTick = maxY;
    const range = maxTick - minTick;
    
    if (range <= 3) {
      // Small range: 3 evenly spaced ticks so labels stay distinct when rounded
      const mid = minTick + range / 2;
      return [minTick, mid, maxTick];
    }
    
    // Normal: 4 evenly spaced ticks
    const step = range / 3;
    return [
      minTick,
      minTick + step,
      minTick + 2 * step,
      maxTick,
    ];
  }, []);

  // Limit left Y-axis ticks to only 4
  const limitedTicks = useMemo(() => {
    if (!yAxisConfig?.domain || !yAxisConfig?.ticks) {
      return yAxisConfig?.ticks || [];
    }
    if (preservePrimaryYAxisTicks) {
      return yAxisConfig.ticks;
    }
    return limitTicks(yAxisConfig.ticks, yAxisConfig.domain);
  }, [yAxisConfig, limitTicks, preservePrimaryYAxisTicks]);

  // Limit right Y-axis ticks to only 4 (matching left axis)
  const limitedRightTicks = useMemo(() => {
    if (!hasSecondAxis || !secondAxisConfig?.domain || !secondAxisConfig?.ticks) {
      return secondAxisConfig?.ticks || [];
    }
    return limitTicks(secondAxisConfig.ticks, secondAxisConfig.domain);
  }, [hasSecondAxis, secondAxisConfig, limitTicks]);

  // Function to update betting line container margins via DOM (no re-renders)
  const updateBettingLineContainerMargin = useCallback(() => {
    const container = document.getElementById('simple-chart-betting-line-container');
    if (container) {
      if (isMobile) {
        // Full width on mobile
        (container as HTMLElement).style.left = '0px';
        (container as HTMLElement).style.right = '0px';
      } else {
        // Desktop margins
        (container as HTMLElement).style.left = `${desktopChartLeftInset}px`;
        (container as HTMLElement).style.right = hasSecondAxis
          ? `${desktopChartRightInsetWithSecondAxis}px`
          : `${desktopChartRightInset}px`;
      }
    }
  }, [
    isMobile,
    hasSecondAxis,
    desktopChartLeftInset,
    desktopChartRightInset,
    desktopChartRightInsetWithSecondAxis,
  ]);

  // Update container margin when second axis or mobile state changes
  useEffect(() => {
    updateBettingLineContainerMargin();
    // Also update on initial mount with a small delay to ensure DOM is ready
    const timeout = setTimeout(() => {
      updateBettingLineContainerMargin();
    }, 0);
    return () => clearTimeout(timeout);
  }, [updateBettingLineContainerMargin]);

  // Function to update betting line position via DOM (no re-renders)
  const updateBettingLinePosition = useCallback((line: number) => {
    const el = document.getElementById('simple-chart-betting-line-fast');
    if (!el || !yAxisConfig?.domain) return;
    
    const [minY, maxY] = yAxisConfig.domain;
    const clampedLine = Math.max(minY, Math.min(line, maxY));
    
    // Use actual bars range when available to prevent visual offset from axis padding
    let effectiveMin = minY;
    let effectiveMax = maxY;
    const effectiveRange = effectiveMax - effectiveMin;
    let percentage = effectiveRange > 0 ? ((clampedLine - effectiveMin) / effectiveRange) * 100 : 50;
    
    // Clamp for safety
    if (!Number.isFinite(percentage)) percentage = 50;
    percentage = Math.max(0, Math.min(100, percentage));
    
    (el as HTMLElement).style.bottom = `${percentage}%`;
  }, [yAxisConfig]);

  // Store update function in ref for event handler
  const updateBettingLinePositionRef = useRef(updateBettingLinePosition);
  useEffect(() => {
    updateBettingLinePositionRef.current = updateBettingLinePosition;
  }, [updateBettingLinePosition]);

  // Track last betting line value and yAxisConfig to detect changes
  const lastBettingLineRef = useRef<number | null>(null);
  const lastYAxisConfigRef = useRef(yAxisConfig);
  
  // Update betting line position when bettingLine prop or yAxisConfig changes
  // yAxisConfig changes when timeframe changes, so we need to recalculate position
  useEffect(() => {
    if (!chartData || chartData.length === 0) return;
    
    // Check if yAxisConfig changed (timeframe change)
    const yAxisConfigChanged = lastYAxisConfigRef.current !== yAxisConfig;
    if (yAxisConfigChanged) {
      lastYAxisConfigRef.current = yAxisConfig;
    }
    
    // Check if bettingLine value changed
    const bettingLineChanged = lastBettingLineRef.current !== bettingLine;
    if (bettingLineChanged) {
      lastBettingLineRef.current = bettingLine;
    }
    
    // Recalculate position if either changed
    if (yAxisConfigChanged || bettingLineChanged) {
      updateBettingLinePosition(bettingLine);
      // Retry to ensure DOM is ready
      const timeout = setTimeout(() => updateBettingLinePosition(bettingLine), 50);
      return () => clearTimeout(timeout);
    }
  }, [bettingLine, updateBettingLinePosition, chartData, yAxisConfig]);

  // Update betting line position instantly during dragging (via transient-line event)
  useEffect(() => {
    const handleTransientLineForBettingLine = (event: Event) => {
      const customEvent = event as CustomEvent;
      const value = customEvent.detail?.value;
      if (value === undefined || !Number.isFinite(value)) return;
      updateBettingLinePositionRef.current(value);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('transient-line', handleTransientLineForBettingLine, { passive: true });
      return () => {
        window.removeEventListener('transient-line', handleTransientLineForBettingLine);
      };
    }
  }, []);

  // Compute average and hit rate for in-chart overlay (stat + timeframe)
  const averageDisplay = useMemo(() => {
    if (['moneyline', 'spread', 'q1_moneyline', 'q2_moneyline', 'q3_moneyline', 'q4_moneyline'].includes(selectedStat)) return null;
    const potChancesKey =
      selectedStat === 'rebounds' || overlay?.madeKey === 'reb'
        ? 'rebChances'
        : selectedStat === 'assists' || overlay?.madeKey === 'ast'
          ? 'astChances'
          : null;
    const validEntries = chartData
      .map((d: any) => {
        if (d?.isUpcoming) return null;
        const v = overlay && d?.stats ? Number((d.stats as any)[overlay.madeKey]) : (Number.isFinite(d.value) ? d.value : null);
        return v != null && Number.isFinite(v) ? { value: v } : null;
      })
      .filter((x): x is { value: number } => x != null);
    if (validEntries.length === 0) return null;
    const validValues = validEntries.map(x => x.value);
    const avg = validValues.reduce((s, v) => s + v, 0) / validValues.length;
    const formatted = isChartPercentageStat(selectedStat)
      ? `${avg.toFixed(1)}%`
      : selectedStat === 'dominanceRatio'
        ? avg.toFixed(2)
        : avg.toFixed(1);
    const tfLabels: Record<string, string> = {
      last5: 'L5', last10: 'L10', last15: 'L15', last20: 'L20',
      h2h: 'H2H', lastseason: 'Last Season', thisseason: 'Season'
    };
    const tfLabel = (selectedTimeframe && tfLabels[selectedTimeframe]) || '';
    // For reb/ast: show made/pot like "5.3/8.2 pot" (no separate pot hit rate).
    let avgWithPot: string | null = null;
    if (potChancesKey) {
      const potValues = chartData
        .map((d: any) => {
          if (d?.isUpcoming || !d?.stats) return null;
          const v = Number(d.stats[potChancesKey]);
          return Number.isFinite(v) ? v : null;
        })
        .filter((v): v is number => v != null);
      if (potValues.length > 0) {
        const potAvg = potValues.reduce((s, v) => s + v, 0) / potValues.length;
        avgWithPot = `${avg.toFixed(1)}/${potAvg.toFixed(1)} POT`;
      }
    }
    // Hit rate: % of games over the line in selected timeframe
    let hitRate: number | null = null;
    let hitCount: number | null = null;
    let totalGames: number | null = null;
    if (Number.isFinite(bettingLine) && validEntries.length > 0) {
      const overCount = validEntries.filter(({ value }) =>
        tennisValueHitsOver(isSpreadLikeStat ? 'spread' : selectedStat, value, bettingLine)
      ).length;
      hitCount = overCount;
      totalGames = validEntries.length;
      hitRate = Math.round((overCount / validEntries.length) * 100);
    }
    return {
      formatted: avgWithPot ?? formatted,
      tfLabel,
      hitRate,
      hitCount,
      totalGames,
    };
  }, [chartData, selectedStat, selectedTimeframe, bettingLine, isSpreadLikeStat, overlay?.madeKey]);

  // Loading state
  // Chart is independent - only depends on its own data, not global isLoading
  if (!chartData || chartData.length === 0) {
    return (
      <div className="h-full w-full flex flex-col" style={{ padding: '16px 8px 8px 8px' }}>
        <div className="flex-1 flex items-end justify-center gap-1 px-2 h-full">
          {[...Array(20)].map((_, idx) => {
            const heights = [45, 62, 38, 71, 55, 48, 65, 42, 58, 51, 47, 63, 39, 72, 56, 49, 66, 43, 59, 52];
            const height = heights[idx] || (Math.random() * 40 + 30);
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
                    minWidth: '28px'
                  }}
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-full relative">
      {/* Background glow gradient - matching original dashboard */}
      {initialBackgroundGradient && (
        <div 
          data-chart-glow
          className="absolute pointer-events-none"
          style={{
            top: 0,
            left: '-30%',
            right: '-30%',
            bottom: 0,
            background: initialBackgroundGradient,
            zIndex: 0,
            transition: 'background 0.1s ease-out',
            WebkitMaskImage: 'linear-gradient(to bottom, transparent 0%, black 22%, black 100%)',
            maskImage: 'linear-gradient(to bottom, transparent 0%, black 22%, black 100%)',
          }}
        />
      )}
      
      {/* In-chart average + hit rate - center when second axis visible, else top right; mobile: can sit lower to clear Team/controls (AFL) */}
      {(() => {
        const showAverageOverlay = averageDisplay && !hideAverageOverlay;
        if (!showAverageOverlay && !overlayEnd) return null;

        const overlayTopClass = averageOverlayInsideChart
          ? 'top-3 z-[30] sm:-top-5 sm:z-[30]'
          : averageOverlayHigher
            ? '-top-9 sm:-top-10'
            : averageOverlayLowerOnMobile
              ? (
                // Mobile: keep clear of controls. Desktop: keep the usual lift so Advanced
                // (Opp D / second axis) does not shove the hit-rate pill into the plot.
                hasSecondAxis || averageOverlayLower
                  ? (averageOverlayLowerExtra ? 'top-0 sm:-top-4' : 'top-0 sm:-top-5')
                  : 'top-0 sm:-top-5'
              )
              : (
                hasSecondAxis || averageOverlayLower
                  ? (averageOverlayLowerExtra ? '-top-1' : '-top-2')
                  : '-top-5'
              );

        const overlayPillStyle = {
          backgroundColor: averageOverlayLowerOnMobile
            ? (isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.82)')
            : (isDark ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.95)'),
          border: `1px solid ${
            averageOverlayLowerOnMobile
              ? (isDark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(203, 213, 225, 0.55)')
              : (isDark ? 'rgba(148, 163, 184, 0.3)' : 'rgba(203, 213, 225, 0.8)')
          }`,
        };

        const averagePill = showAverageOverlay ? (
          <div
            className="pointer-events-none flex shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 py-0.5 leading-none shadow-none backdrop-blur-[2px] sm:gap-2 sm:rounded sm:px-2 sm:py-1 sm:shadow"
            style={overlayPillStyle}
            aria-hidden
          >
            <span className={`text-[10px] sm:text-[11px] font-medium leading-none ${isDark ? 'text-slate-200 sm:text-slate-100' : 'text-slate-700 sm:text-slate-800'}`}>
              {averageDisplay.tfLabel ? `${averageDisplay.tfLabel} Avg: ` : 'Avg: '}
              <span className="font-semibold">{averageDisplay.formatted}</span>
            </span>
            {averageDisplay.hitRate != null && (
              <>
                <span className={`text-[9px] sm:text-[10px] ${isDark ? 'text-slate-500 sm:text-slate-400' : 'text-slate-400 sm:text-slate-500'}`}>|</span>
                <span className={`text-[10px] sm:text-[11px] font-medium leading-none ${isDark ? 'text-slate-200 sm:text-slate-100' : 'text-slate-700 sm:text-slate-800'}`}>
                  Hit: <span className="font-semibold">{averageDisplay.hitRate}%</span>
                </span>
                {averageDisplay.hitCount != null && averageDisplay.totalGames != null && (
                  <>
                    <span className={`text-[9px] sm:text-[10px] ${isDark ? 'text-slate-500 sm:text-slate-400' : 'text-slate-400 sm:text-slate-500'}`}>|</span>
                    <span className={`text-[10px] sm:text-[11px] font-medium leading-none ${isDark ? 'text-slate-200 sm:text-slate-100' : 'text-slate-700 sm:text-slate-800'}`}>
                      <span className="font-semibold">{averageDisplay.hitCount}/{averageDisplay.totalGames}</span>
                    </span>
                  </>
                )}
              </>
            )}
          </div>
        ) : null;

        if (overlayEnd) {
          return (
            <div className={`absolute left-0 right-0 flex items-center justify-between gap-1 px-2 pointer-events-none sm:gap-2 sm:px-3 ${overlayTopClass}`}>
              <div className="w-[72px] shrink-0 sm:w-[108px]" aria-hidden />
              {averagePill ?? <div className="shrink-0" aria-hidden />}
              <div className="flex w-[72px] shrink-0 justify-end pointer-events-auto sm:w-[108px]">
                {overlayEnd}
              </div>
            </div>
          );
        }

        return (
          <div
            className={`absolute pointer-events-none z-[1] flex items-center justify-center gap-1.5 sm:gap-2 px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md sm:rounded shadow-none sm:shadow leading-none backdrop-blur-[2px] ${overlayTopClass} ${(hasSecondAxis || centerAverageOverlay) ? 'left-1/2 -translate-x-1/2' : 'right-2'}`}
            style={overlayPillStyle}
            aria-hidden
          >
            <span className={`text-[10px] sm:text-[11px] font-medium leading-none ${isDark ? 'text-slate-200 sm:text-slate-100' : 'text-slate-700 sm:text-slate-800'}`}>
              {averageDisplay!.tfLabel ? `${averageDisplay!.tfLabel} Avg: ` : 'Avg: '}
              <span className="font-semibold">{averageDisplay!.formatted}</span>
            </span>
            {averageDisplay!.hitRate != null && (
              <>
                <span className={`text-[9px] sm:text-[10px] ${isDark ? 'text-slate-500 sm:text-slate-400' : 'text-slate-400 sm:text-slate-500'}`}>|</span>
                <span className={`text-[10px] sm:text-[11px] font-medium leading-none ${isDark ? 'text-slate-200 sm:text-slate-100' : 'text-slate-700 sm:text-slate-800'}`}>
                  Hit: <span className="font-semibold">{averageDisplay!.hitRate}%</span>
                </span>
                {averageDisplay!.hitCount != null && averageDisplay!.totalGames != null && (
                  <>
                    <span className={`text-[9px] sm:text-[10px] ${isDark ? 'text-slate-500 sm:text-slate-400' : 'text-slate-400 sm:text-slate-500'}`}>|</span>
                    <span className={`text-[10px] sm:text-[11px] font-medium leading-none ${isDark ? 'text-slate-200 sm:text-slate-100' : 'text-slate-700 sm:text-slate-800'}`}>
                      <span className="font-semibold">{averageDisplay!.hitCount}/{averageDisplay!.totalGames}</span>
                    </span>
                  </>
                )}
              </>
            )}
          </div>
        );
      })()}
      {/* In-chart teammate filter - center horizontally, inline with average (same top). NBA: teammateFilterId + name; AFL: teammateFilterName only */}
      {hasTeammateOverlay && (
        <div
          className="absolute top-1 left-1/2 -translate-x-1/2 pointer-events-none z-[100]"
          aria-hidden
        >
          <div
            className="pointer-events-auto flex items-center gap-1.5 px-2 py-1 rounded shadow leading-none"
            style={{
              backgroundColor: isDark ? 'rgba(88, 28, 135, 0.9)' : 'rgba(147, 51, 234, 0.2)',
              border: `1px solid ${isDark ? 'rgba(167, 139, 250, 0.4)' : 'rgba(126, 34, 206, 0.5)'}`,
            }}
          >
            <span className={`text-[11px] font-medium leading-none ${isDark ? 'text-purple-100' : 'text-purple-800'}`}>
              {withWithoutMode === 'without' ? 'Without' : 'With'} {teammateFilterName}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                clearTeammateFilter();
              }}
              className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded-full hover:opacity-80 transition-opacity bg-white/20 text-purple-100"
              aria-label="Clear filter"
            >
              <svg width="7" height="7" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M1 1L7 7M7 1L1 7" />
              </svg>
            </button>
          </div>
        </div>
      )}
      {activeSplitFilters.length > 0 && (
        <div
          className={`absolute left-1/2 -translate-x-1/2 pointer-events-none z-[99] ${hasTeammateOverlay ? 'top-8' : 'top-1'}`}
          aria-hidden
        >
          <div
            className="pointer-events-auto flex items-center gap-1.5 px-2 py-1 rounded shadow leading-none"
            style={{
              backgroundColor: isDark ? 'rgba(88, 28, 135, 0.9)' : 'rgba(147, 51, 234, 0.2)',
              border: `1px solid ${isDark ? 'rgba(167, 139, 250, 0.4)' : 'rgba(126, 34, 206, 0.5)'}`,
            }}
          >
            <span className={`text-[11px] font-medium leading-none ${isDark ? 'text-purple-100' : 'text-purple-800'}`}>
              {activeSplitFilters.join(' • ')}
            </span>
            {(onChangeHomeAway || onExcludeBlowoutsChange || onExcludeBackToBackChange) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (homeAway !== 'ALL' && onChangeHomeAway) onChangeHomeAway('ALL');
                  if (excludeBlowouts && onExcludeBlowoutsChange) onExcludeBlowoutsChange(false);
                  if (excludeBackToBack && onExcludeBackToBackChange) onExcludeBackToBackChange(false);
                }}
                className={`flex-shrink-0 w-4 h-4 flex items-center justify-center rounded-full hover:opacity-80 transition-opacity ${
                  isDark ? 'bg-white/20 text-purple-100' : 'bg-purple-600/20 text-purple-800'
                }`}
                aria-label="Clear splits filters"
              >
                <svg width="7" height="7" viewBox="0 0 8 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M1 1L7 7M7 1L1 7" />
                </svg>
              </button>
            )}
          </div>
        </div>
      )}
      {isSpreadLikeStat && (
        <div
          className="absolute pointer-events-none"
          style={{
            left: isMobile ? '0px' : `${desktopChartLeftInset}px`,
            right: isMobile ? '0px' : `${desktopChartRightInset}px`,
            top: '22px',
            bottom: `${chartBottomMargin + xAxisHeight}px`,
            zIndex: 5,
          }}
          aria-hidden
        >
          <div className="absolute left-1/2 -translate-x-1/2 top-[18%]">
            <span className={`text-[10px] sm:text-xs tracking-[0.2em] font-semibold ${isDark ? 'text-white/25' : 'text-black/20'}`}>
              LOSS
            </span>
          </div>
          <div className="absolute left-1/2 -translate-x-1/2 bottom-[18%]">
            <span className={`text-[10px] sm:text-xs tracking-[0.2em] font-semibold ${isDark ? 'text-white/25' : 'text-black/20'}`}>
              WON
            </span>
          </div>
        </div>
      )}
      {/* Betting line overlay - updates via DOM, no re-renders; on mobile match chart margin + x-axis so line aligns with bar area */}
      {!hideBettingLineOverlay && (
        <div
          id="simple-chart-betting-line-container"
          className="absolute pointer-events-none"
          style={{
            left: isMobile ? '0px' : `${desktopChartLeftInset}px`, // Full width on mobile, yAxis width on desktop
            right: isMobile ? '0px' : `${desktopChartRightInset}px`, // Full width on mobile, updated via DOM when second axis changes on desktop
            top: isMobile ? '44px' : '22px',   // Match chart margin.top (mobile 44, desktop 22)
            bottom: `${chartBottomMargin + xAxisHeight}px`, // Match chart margin.bottom + XAxis height so overlay's bottom edge sits on the bar baseline
            zIndex: 25 // above bars (chart is z-20), purple line is also in chart so it will be above betting line
          }}
        >
          <div
            id="simple-chart-betting-line-fast"
            className="absolute w-full"
            style={{
              bottom: '50%', // Initial position
              opacity: 1,
              height: isMobile ? '2px' : '3px',
              background: isDark ? '#ffffff' : '#000000'
            }}
          />
        </div>
      )}
      
      <div 
        className="relative z-20 w-full h-full"
        onTouchStart={handleChartTouchStart}
        onTouchMove={handleChartTouchMove}
        onTouchEnd={handleChartTouchEnd}
        onMouseLeave={handleChartMouseLeave}
      >
        <ResponsiveContainer width="100%" height="100%">
          <ChartComponent
            key={`chart-${animationKeySuffix}${selectedStat}-${mergedChartData.length}-${hasSecondAxis ? 'secondaxis' : 'single'}`}
            data={mergedChartData}
            margin={{ 
              top: isMobile ? 44 : 22,
              right: isMobile ? 0 : (hasSecondAxis ? desktopChartRightMarginWithSecondAxis : desktopChartRightMargin), 
              left: 0, 
              bottom: chartBottomMargin 
            }}
            barCategoryGap="5%"
          >
            <XAxis
              dataKey="xKey"
              tick={(selectedTimeframe === 'lastseason' || selectedTimeframe === 'thisseason')
                ? false
                : (customXAxisTick || <CustomXAxisTick data={mergedChartData} hideLogo={selectedTimeframe === 'lastseason' || selectedTimeframe === 'thisseason'} />)}
              height={xAxisHeight}
              interval={0}
              allowDuplicatedCategory={false}
              axisLine={{ stroke: isDark ? '#6b7280' : '#9ca3af', strokeWidth: isMobile ? 3 : 2 }}
              tickLine={false}
              hide={false}
            />
            <YAxis
              domain={yAxisConfig.domain}
              ticks={limitedTicks}
              tick={{ fill: isDark ? '#ffffff' : '#000000', fontSize: 12, ...(yAxisTickStyle || {}) }}
              tickFormatter={yAxisTickFormatter ?? ((v: number) => String(Math.round(v)))}
              axisLine={false}
              tickLine={false}
              width={yAxisWidth}
              hide={isMobile}
            />
            {hasSecondAxis && secondAxisConfig && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={secondAxisConfig.domain}
                ticks={limitedRightTicks}
                tick={{ fill: isDark ? '#a855f7' : '#9333ea', fontSize: 12 }}
                tickFormatter={(value: number) => String(Math.round(value))}
                axisLine={false}
                tickLine={false}
                width={isMobile ? 30 : 70}
              />
            )}

            {/* Tooltip - on mobile, tap to show, tap again to dismiss */}
            <Tooltip 
              content={adjustedTooltip}
              cursor={{ 
                fill: isDark ? 'rgba(107, 114, 128, 0.5)' : 'rgba(156, 163, 175, 0.6)', 
                stroke: isDark ? '#6b7280' : '#9ca3af',
                strokeWidth: 2,
                opacity: 0.7,
                width: 2
              }}
              trigger="hover"
              allowEscapeViewBox={{ x: true, y: true }}
              wrapperStyle={{ zIndex: 100000, pointerEvents: 'none' }}
              shared={false}
              itemStyle={{ padding: '4px' }}
              isAnimationActive={false}
            />

            {/* Bar chart - invisible hover rect covers full width and top 2/3 of bar slot */}
            <Bar
              key={`bar-${animationKeySuffix}${selectedStat}-${mergedChartData.length}`}
              dataKey={overlay ? `stats.${overlay.totalKey}` : "value"}
              minPointSize={minBarSize || 0}
              isAnimationActive={!disableBarAnimation}
              animationDuration={disableBarAnimation ? 0 : barAnimationDuration}
              animationEasing={barAnimationEasing}
              radius={[10, 10, 10, 10]}
              shape={isCompositeStat ? (props: any) => {
                const { x, y, width, height, payload } = props;
                const barIndex = props.index ?? -1;
                const HOVER_H = 400;
                const hoverY = (Number(y) || 0) - HOVER_H;
                if (payload?.isUpcoming) {
                  return renderUpcomingBarShape({
                    x,
                    y,
                    width,
                    height,
                    isDark,
                    barIndex,
                    hoverPad: HOVER_H,
                  });
                }
                const stats = payload?.stats || {};
                const pts = Number(stats.pts ?? 0);
                const reb = Number(stats.reb ?? 0);
                const ast = Number(stats.ast ?? 0);
                const total = selectedStat === 'pra' ? pts + reb + ast
                  : selectedStat === 'pr' ? pts + reb
                  : selectedStat === 'pa' ? pts + ast
                  : reb + ast;
                const barColor = getBarColor(payload?.value ?? total, bettingLine);
                const isLive = (payload as any)?.isLive;
                const isMostRecent = isLive && barIndex === mergedChartData.length - 1;
                const chopStroke = isDark ? 'rgba(255,255,255,0.5)' : 'rgba(0,0,0,0.35)';
                const segments: { h: number; val: number }[] = [];
                if (total > 0) {
                  if (selectedStat === 'pra') {
                    segments.push(
                      { h: (pts / total) * height, val: pts },
                      { h: (reb / total) * height, val: reb },
                      { h: (ast / total) * height, val: ast }
                    );
                  } else if (selectedStat === 'pr') {
                    segments.push({ h: (pts / total) * height, val: pts }, { h: (reb / total) * height, val: reb });
                  } else if (selectedStat === 'pa') {
                    segments.push({ h: (pts / total) * height, val: pts }, { h: (ast / total) * height, val: ast });
                  } else {
                    segments.push({ h: (reb / total) * height, val: reb }, { h: (ast / total) * height, val: ast });
                  }
                }
                const clipId = `composite-clip-bar-${barIndex}`;
                let offset = 0;
                return (
                  <g style={{ pointerEvents: 'all' }}>
                    {/* Invisible hover rect: full width, full bar slot height for every bar */}
                    <rect x={x} y={hoverY} width={width} height={HOVER_H} fill="transparent" style={{ pointerEvents: 'all' }} />
                    <defs>
                      <clipPath id={clipId}>
                        <rect x={x} y={y} width={width} height={height} rx={10} ry={10} />
                      </clipPath>
                    </defs>
                    <rect
                      x={x}
                      y={y}
                      width={width}
                      height={height}
                      fill="none"
                      stroke={isMostRecent ? '#9333ea' : 'transparent'}
                      strokeWidth={isMostRecent ? 3 : 0}
                      rx={10}
                      ry={10}
                    />
                    <g clipPath={`url(#${clipId})`}>
                      {segments.map((seg, i) => {
                        const segH = Math.max(4, Math.round(seg.h));
                        const segY = y + height - offset - segH;
                        offset += segH;
                        const isLast = i === segments.length - 1;
                        const textFill = barColor === '#6b7280' ? (isDark ? '#e5e7eb' : '#374151') : '#fff';
                        return (
                          <g key={i}>
                            <rect
                              x={x}
                              y={segY}
                              width={width}
                              height={segH}
                              rx={isLast ? 6 : 0}
                              ry={isLast ? 6 : 0}
                              fill={barColor}
                            />
                            {segH >= 8 && (
                              <text
                                x={x + width / 2}
                                y={segY + segH / 2}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fontSize={Math.min(11, Math.max(8, segH - 4))}
                                fontWeight="600"
                                fill={textFill}
                              >
                                {seg.val}
                              </text>
                            )}
                          </g>
                        );
                      })}
                    </g>
                    {segments.length > 1 && (() => {
                      let off = 0;
                      const chopY: number[] = [];
                      for (let i = 0; i < segments.length - 1; i++) {
                        off += Math.max(4, Math.round(segments[i].h));
                        chopY.push(y + height - off);
                      }
                      return chopY.map((cy, i) => (
                        <line
                          key={i}
                          x1={x}
                          x2={x + width}
                          y1={cy}
                          y2={cy}
                          stroke={chopStroke}
                          strokeWidth={2}
                        />
                      ));
                    })()}
                    {/* Total on top of bar */}
                    <text
                      x={x + width / 2}
                      y={y - 4}
                      textAnchor="middle"
                      dominantBaseline="auto"
                      fontSize={12}
                      fontWeight={700}
                      fill={isDark ? '#ffffff' : '#000000'}
                    >
                      {payload?.value ?? total}
                    </text>
                  </g>
                );
              } : overlay ? (props: any) => {
                const { x, y, width, height, payload } = props;
                const barIndex = props.index ?? -1;
                const HOVER_H = 400;
                const hoverY = (Number(y) || 0) - HOVER_H;
                if (payload?.isUpcoming) {
                  return renderUpcomingBarShape({
                    x,
                    y,
                    width,
                    height,
                    isDark,
                    barIndex,
                    hoverPad: HOVER_H,
                  });
                }
                const attempts = payload?.stats?.[overlay.totalKey] || 0;
                const makes = payload?.stats?.[overlay.madeKey] || 0;
                const makesHeight = attempts > 0 ? (makes / attempts) * height : 0;
                const isLive = (payload as any)?.isLive;
                const isMostRecent = isLive && barIndex === mergedChartData.length - 1;
                
                // Get color for makes bar based on betting line comparison
                const makesColor = makes > bettingLine 
                  ? CHART_CONFIG.colors.green 
                  : makes === bettingLine 
                    ? '#9ca3af' 
                    : CHART_CONFIG.colors.red;
                return (
                  <g>
                    {/* Invisible hover rect: full width, full bar slot height for every bar */}
                    <rect x={x} y={hoverY} width={width} height={HOVER_H} fill="transparent" style={{ pointerEvents: 'all' }} />
                    {/* Background bar (attempts) - gray, semi-transparent */}
                    <rect
                      x={x}
                      y={y}
                      width={width}
                      height={height}
                      fill={isDark ? '#4b5563' : '#d1d5db'}
                      fillOpacity={0.5}
                      rx={10}
                      ry={10}
                      stroke={isMostRecent ? '#9333ea' : 'none'}
                      strokeWidth={isMostRecent ? 3 : 0}
                      style={{ pointerEvents: 'all' }}
                    />
                    
                    {/* Attempts label on top of attempts bar */}
                    {!hideBarValueLabels && attempts > 0 && (
                      <text
                        x={x + width / 2}
                        y={y - 4}
                        textAnchor="middle"
                        fontSize="12"
                        fontWeight="bold"
                        fill={isDark ? '#ffffff' : '#000000'}
                      >
                        {attempts}
                      </text>
                    )}
                    
                    {/* Foreground bar (makes) - colored based on betting line */}
                    {makes > 0 && (
                      <rect
                        x={x}
                        y={y + height - makesHeight}
                        width={width}
                        height={makesHeight}
                        fill={makesColor}
                        rx={10}
                        ry={10}
                        stroke={isMostRecent ? '#9333ea' : 'none'}
                        strokeWidth={isMostRecent ? 3 : 0}
                        style={{ pointerEvents: 'none' }}
                      />
                    )}
                    
                    {/* Makes label on top of makes bar */}
                    {!hideBarValueLabels && makes > 0 && makesHeight > 10 && (
                      <text
                        x={x + width / 2}
                        y={y + height - makesHeight - 4}
                        textAnchor="middle"
                        fontSize="12"
                        fontWeight="bold"
                        fill="#ffffff"
                      >
                        {makes}
                      </text>
                    )}
                  </g>
                );
              } : (props: any) => {
                const { x, y, width, height, fill, payload } = props;
                const barIndex = props['data-bar-index'] ?? props.index ?? -1;
                const barValue = payload?.value ?? props['data-bar-value'];
                const isUpcoming = Boolean(payload?.isUpcoming);
                if (isUpcoming) {
                  return renderUpcomingBarShape({
                    x,
                    y,
                    width,
                    height,
                    isDark,
                    barIndex,
                  });
                }
                const rawHeight = Number(height) || 0;
                let rectHeight = Math.abs(rawHeight);
                let rectY = rawHeight < 0 ? (Number(y) || 0) + rawHeight : (Number(y) || 0);
                if (minBarSize > 0 && rectHeight < minBarSize && Number.isFinite(Number(barValue))) {
                  rectY = rectY - (minBarSize - rectHeight);
                  rectHeight = minBarSize;
                }
                const HOVER_H = 400;
                const hoverH = HOVER_H;
                const hoverY = rectY - HOVER_H;
                const cap = Math.min(10, Math.max(2, Math.round(rectHeight / 2)));
                return (
                  <g>
                    {/* Invisible hover rect: full width, top 2/3 of bar slot */}
                    <rect x={x} y={hoverY} width={width} height={hoverH} fill="transparent" style={{ pointerEvents: 'all' }} />
                    <rect
                      x={x}
                      y={rectY}
                      width={width}
                      height={rectHeight}
                      fill={fill ?? '#888'}
                      rx={cap}
                      ry={cap}
                      className={forceGreyBars ? 'simple-chart-grey-bar' : undefined}
                      data-bar-index={barIndex}
                      data-bar-value={barValue}
                    />
                  </g>
                );
              }}
            >
              {!overlay && barCells}
            
              {/* Labels on top of bars - memoized to prevent re-renders when betting line changes */}
              {/* Overlay stats (3PM etc.) draw their own labels in the custom shape */}
              {!overlay && !hideBarValueLabels && memoizedLabelList}
            </Bar>
            {hasSecondAxis && (
              <Line
                yAxisId="right"
                type="linear"
                dataKey="secondAxisValue"
                stroke={isDark ? '#a855f7' : '#9333ea'}
                strokeWidth={3}
                dot={false}
                isAnimationActive={false}
                animationDuration={0}
              />
            )}
          </ChartComponent>
        </ResponsiveContainer>
      </div>
    </div>
  );
}, (prevProps, nextProps) => {
  // Re-render if meaningful props change
  // Only skip re-render if ONLY bettingLine changed (dragging scenario)
  // Allow re-render when selectedStat changes (stat/player change scenario)
  const statChanged = prevProps.selectedStat !== nextProps.selectedStat;
  const dataChanged = prevProps.chartData !== nextProps.chartData;
  const configChanged = prevProps.yAxisConfig !== nextProps.yAxisConfig;
  const otherPropsChanged = 
    prevProps.isLoading !== nextProps.isLoading ||
    prevProps.isDark !== nextProps.isDark ||
    prevProps.secondAxisData !== nextProps.secondAxisData ||
    prevProps.selectedFilterForAxis !== nextProps.selectedFilterForAxis ||
    prevProps.selectedTimeframe !== nextProps.selectedTimeframe ||
    prevProps.customTooltip !== nextProps.customTooltip ||
    prevProps.customXAxisTick !== nextProps.customXAxisTick ||
    prevProps.teammateFilterId !== nextProps.teammateFilterId ||
    prevProps.teammateFilterName !== nextProps.teammateFilterName ||
    prevProps.withWithoutMode !== nextProps.withWithoutMode ||
    prevProps.homeAway !== nextProps.homeAway ||
    prevProps.excludeBlowouts !== nextProps.excludeBlowouts ||
    prevProps.excludeBackToBack !== nextProps.excludeBackToBack ||
    prevProps.chartAnimationKey !== nextProps.chartAnimationKey ||
    prevProps.disableBarAnimation !== nextProps.disableBarAnimation ||
    prevProps.forceGreyBars !== nextProps.forceGreyBars ||
    prevProps.attemptsOverlay?.totalKey !== nextProps.attemptsOverlay?.totalKey;
  
  // If stat/data/config/other props changed, allow re-render
  if (statChanged || dataChanged || configChanged || otherPropsChanged) {
    return false; // Allow re-render
  }
  
  // If only bettingLine changed (and nothing else), skip re-render (dragging scenario)
  // The betting line position is updated via DOM manipulation in useEffect
  return prevProps.bettingLine === nextProps.bettingLine;
});

export default SimpleChart;
