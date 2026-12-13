import assert from 'node:assert/strict';
import { test } from 'node:test';

/** Pure helper mirroring append dedupe identity (book/side/line/price). */
function shouldAppend(
  prev: Array<{ book: string; side: string; line: number; price: number }>,
  row: { book: string; side: string; line: number; price: number }
): boolean {
  const lastSame = [...prev].reverse().find((q) => q.book === row.book && q.side === row.side && q.line === row.line);
  return !(lastSame && lastSame.price === row.price);
}

test('unchanged price is not re-appended even when capturedAt would differ', () => {
  const prev = [{ book: 'Sportsbet', side: 'over' as const, line: 2.5, price: 1.9, capturedAt: '2026-01-01T10:00:00Z' }];
  const next = { book: 'Sportsbet', side: 'over' as const, line: 2.5, price: 1.9, capturedAt: '2026-01-01T10:20:00Z' };
  assert.equal(shouldAppend(prev, next), false);
});

test('price move is appended', () => {
  const prev = [{ book: 'Sportsbet', side: 'over' as const, line: 2.5, price: 1.9 }];
  const next = { book: 'Sportsbet', side: 'over' as const, line: 2.5, price: 1.85 };
  assert.equal(shouldAppend(prev, next), true);
});

test('different book is appended', () => {
  const prev = [{ book: 'Sportsbet', side: 'over' as const, line: 2.5, price: 1.9 }];
  const next = { book: 'TAB', side: 'over' as const, line: 2.5, price: 1.9 };
  assert.equal(shouldAppend(prev, next), true);
});
