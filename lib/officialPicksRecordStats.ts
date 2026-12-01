import type { OfficialPickBet } from '@/lib/officialPicksRecord';

export type PickRecordStats = {
  totalPL: number;
  totalStaked: number;
  winRate: number;
  roi: number;
  wins: number;
  losses: number;
  voids: number;
};

export type PickChartPoint = {
  bet: number;
  profit: number;
};

export type PickCalendarCell = {
  day: string;
  profit: number;
  /** Stable id for keys / tooltips (ymd, week key, month key, year). */
  id?: string;
};

export type PickCalendarSection = {
  label: string;
  cells: PickCalendarCell[];
};

export type PickCalendarData = {
  /** Flat cells for week / month / year views. */
  calendar: PickCalendarCell[];
  /** Day view: stacked months to scroll through continuously. */
  sections?: PickCalendarSection[];
  monthName: string;
};

function getSettledBets(bets: OfficialPickBet[]): OfficialPickBet[] {
  return bets.filter((bet) => bet.result !== 'pending' && bet.result !== 'void');
}

function getBetProfitUnits(bet: OfficialPickBet): number {
  if (bet.profit_units != null && Number.isFinite(bet.profit_units)) return bet.profit_units;
  const stake = bet.stake_units;
  if (bet.result === 'win') {
    return stake * (bet.odds - 1);
  }
  if (bet.result === 'loss') {
    return -stake;
  }
  return 0;
}

export function computePickRecordStats(bets: OfficialPickBet[]): PickRecordStats {
  const settledBets = getSettledBets(bets);
  const wins = settledBets.filter((bet) => bet.result === 'win');
  const losses = settledBets.filter((bet) => bet.result === 'loss');
  const voids = bets.filter((bet) => bet.result === 'void');

  const totalStaked = settledBets.reduce((sum, bet) => sum + bet.stake_units, 0);
  const totalPL = settledBets.reduce((sum, bet) => sum + getBetProfitUnits(bet), 0);
  const winRate = settledBets.length > 0 ? (wins.length / settledBets.length) * 100 : 0;
  const roi = totalStaked > 0 ? (totalPL / totalStaked) * 100 : 0;

  return {
    totalPL,
    totalStaked,
    winRate,
    roi,
    wins: wins.length,
    losses: losses.length,
    voids: voids.length,
  };
}

export function computePickChartData(bets: OfficialPickBet[]): PickChartPoint[] {
  const settledBets = [...getSettledBets(bets)].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime() || a.created_at.localeCompare(b.created_at)
  );

  let cumulative = 0;
  const data: PickChartPoint[] = [{ bet: 0, profit: 0 }];

  settledBets.forEach((bet, index) => {
    cumulative += getBetProfitUnits(bet);
    data.push({ bet: index + 1, profit: cumulative });
  });

  return data;
}

export type PickXAxisConfig = {
  ticks: number[];
};

export function computePickXAxisConfig(chartData: PickChartPoint[]): PickXAxisConfig {
  const maxBet = chartData[chartData.length - 1]?.bet ?? 0;
  if (maxBet <= 0) {
    return { ticks: [0] };
  }

  if (maxBet <= 12) {
    return {
      ticks: Array.from({ length: maxBet + 1 }, (_, i) => i),
    };
  }

  const targetTickCount = 6;
  const roughStep = maxBet / (targetTickCount - 1);
  const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const normalized = roughStep / magnitude;
  let niceNormalized = 1;
  if (normalized <= 1) niceNormalized = 1;
  else if (normalized <= 2) niceNormalized = 2;
  else if (normalized <= 5) niceNormalized = 5;
  else niceNormalized = 10;
  const step = niceNormalized * magnitude;

  const ticks: number[] = [];
  for (let value = 0; value <= maxBet; value += step) {
    ticks.push(value);
  }

  return { ticks };
}

function parseBetLocalDate(date: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date || ''));
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const fallback = new Date(date);
  return Number.isFinite(fallback.getTime()) ? fallback : new Date();
}

function ymdLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addLocalDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

function calendarRange(settledBets: OfficialPickBet[], today = new Date()): { start: Date; end: Date } {
  const end = startOfLocalDay(today);
  if (!settledBets.length) {
    return { start: new Date(end.getFullYear(), end.getMonth(), 1), end };
  }
  let min = parseBetLocalDate(settledBets[0]!.date);
  let max = min;
  for (const bet of settledBets) {
    const d = parseBetLocalDate(bet.date);
    if (d < min) min = d;
    if (d > max) max = d;
  }
  return {
    start: startOfLocalDay(min),
    end: max > end ? startOfLocalDay(max) : end,
  };
}

function formatRangeLabel(start: Date, end: Date): string {
  const a = start.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  const b = end.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  return a === b ? a : `${a} – ${b}`;
}

/** Continuous scrollable calendar: all periods from first settled pick through today (no month pager). */
export function computePickCalendarData(params: {
  bets: OfficialPickBet[];
  calendarView: 'day' | 'week' | 'month' | 'year';
  /** @deprecated Ignored — range is derived from bets. Kept for call-site compatibility. */
  calendarDate?: Date;
  /** @deprecated Ignored — week view lists every week in range. */
  weekRange?: '1-26' | '27-52';
}): PickCalendarData {
  const { bets, calendarView } = params;
  const settledBets = getSettledBets(bets);
  const { start, end } = calendarRange(settledBets);
  const profitByDay = new Map<string, number>();
  for (const bet of settledBets) {
    const key = ymdLocal(parseBetLocalDate(bet.date));
    profitByDay.set(key, (profitByDay.get(key) ?? 0) + getBetProfitUnits(bet));
  }

  if (calendarView === 'day') {
    const sections: PickCalendarSection[] = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    const lastMonth = new Date(end.getFullYear(), end.getMonth(), 1);
    while (cursor <= lastMonth) {
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      const firstDay = new Date(y, m, 1).getDay();
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      const cells: PickCalendarCell[] = [];
      for (let i = 0; i < firstDay; i++) cells.push({ day: '', profit: 0 });
      for (let day = 1; day <= daysInMonth; day++) {
        const id = ymdLocal(new Date(y, m, day));
        cells.push({ day: String(day), profit: profitByDay.get(id) ?? 0, id });
      }
      while (cells.length % 7 !== 0) cells.push({ day: '', profit: 0 });
      sections.push({
        label: cursor.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
        cells,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return {
      calendar: [],
      sections,
      monthName: formatRangeLabel(start, end),
    };
  }

  if (calendarView === 'week') {
    // Align to Sunday of the first week through Saturday covering `end` (same week math as before).
    const weekStart = addLocalDays(start, -start.getDay());
    const weekEndLimit = addLocalDays(end, 6 - end.getDay());
    const weeklyData: PickCalendarCell[] = [];
    let weekCursor = weekStart;
    while (weekCursor <= weekEndLimit) {
      const weekEnd = addLocalDays(weekCursor, 6);
      let weekPL = 0;
      for (let d = weekCursor; d <= weekEnd; d = addLocalDays(d, 1)) {
        weekPL += profitByDay.get(ymdLocal(d)) ?? 0;
      }
      const label =
        weekCursor.getFullYear() === weekEnd.getFullYear()
          ? `${weekCursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}–${weekEnd.toLocaleDateString('en-US', { day: 'numeric' })}`
          : `${weekCursor.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}–${weekEnd.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
      weeklyData.push({
        day: label,
        profit: weekPL,
        id: `w-${ymdLocal(weekCursor)}`,
      });
      weekCursor = addLocalDays(weekCursor, 7);
    }
    return {
      calendar: weeklyData,
      monthName: formatRangeLabel(start, end),
    };
  }

  if (calendarView === 'month') {
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlyData: PickCalendarCell[] = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    const last = new Date(end.getFullYear(), end.getMonth(), 1);
    while (cursor <= last) {
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      let monthPL = 0;
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      for (let day = 1; day <= daysInMonth; day++) {
        monthPL += profitByDay.get(ymdLocal(new Date(y, m, day))) ?? 0;
      }
      const showYear = start.getFullYear() !== end.getFullYear();
      monthlyData.push({
        day: showYear ? `${monthNames[m]} ${String(y).slice(2)}` : monthNames[m]!,
        profit: monthPL,
        id: `${y}-${String(m + 1).padStart(2, '0')}`,
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
    return {
      calendar: monthlyData,
      monthName: formatRangeLabel(start, end),
    };
  }

  const yearlyData: PickCalendarCell[] = [];
  for (let y = start.getFullYear(); y <= end.getFullYear(); y++) {
    let yearPL = 0;
    for (const [key, profit] of profitByDay) {
      if (key.startsWith(`${y}-`)) yearPL += profit;
    }
    yearlyData.push({ day: String(y), profit: yearPL, id: `y-${y}` });
  }

  return {
    calendar: yearlyData,
    monthName:
      start.getFullYear() === end.getFullYear()
        ? String(start.getFullYear())
        : `${start.getFullYear()} – ${end.getFullYear()}`,
  };
}

export function formatUnits(value: number, options?: { showSign?: boolean }): string {
  const sign = options?.showSign && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}u`;
}
