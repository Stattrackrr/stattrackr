import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OfficialPickBet } from '@/lib/officialPicksRecord';
import { computePickCalendarData } from './officialPicksRecordStats';

function bet(partial: Partial<OfficialPickBet> & Pick<OfficialPickBet, 'date' | 'result'>): OfficialPickBet {
  return {
    id: partial.id ?? partial.date,
    date: partial.date,
    selection: partial.selection ?? 'x',
    odds: partial.odds ?? 2,
    stake_units: partial.stake_units ?? 1,
    result: partial.result,
    profit_units: partial.profit_units ?? (partial.result === 'win' ? 1 : partial.result === 'loss' ? -1 : 0),
    sport: 'NBA',
    market: null,
    bookmaker: partial.bookmaker ?? null,
    created_at: partial.date,
    updated_at: partial.date,
  };
}

test('day view returns scrollable month sections across the full bet range', () => {
  const data = computePickCalendarData({
    bets: [bet({ date: '2026-11-15', result: 'win', profit_units: 1 }), bet({ date: '2026-12-01', result: 'loss', profit_units: -1 })],
    calendarView: 'day',
  });
  assert.ok((data.sections?.length ?? 0) >= 2);
  assert.match(data.monthName, /Nov/);
  const nov = data.sections!.find((s) => s.label.includes('November'));
  const hit = nov?.cells.find((c) => c.id === '2026-11-15');
  assert.equal(hit?.profit, 1);
});

test('week and month views list continuous periods without half-year paging', () => {
  const bets = [bet({ date: '2026-10-05', result: 'win', profit_units: 0.5 }), bet({ date: '2026-12-01', result: 'win', profit_units: 1 })];
  const weeks = computePickCalendarData({ bets, calendarView: 'week' });
  assert.ok(weeks.calendar.length > 4);
  assert.ok(weeks.calendar.every((c) => c.day.includes('–')));
  const months = computePickCalendarData({ bets, calendarView: 'month' });
  assert.ok(months.calendar.length >= 3);
  assert.equal(months.calendar[0]?.day.includes('Oct') || months.calendar[0]?.day === 'Oct', true);
});
