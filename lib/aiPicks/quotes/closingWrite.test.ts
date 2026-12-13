import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shouldReplaceClose } from './closingWrite';

test('same_book beats weaker sources', () => {
  assert.equal(
    shouldReplaceClose(
      { source: 'best_fallback', oddsAt: '2026-01-01T12:00:00Z', line: 22.5, price: 1.9 },
      { line: 22.5, price: 1.85, source: 'same_book', oddsAt: '2026-01-01T11:50:00Z' }
    ),
    true
  );
  assert.equal(
    shouldReplaceClose(
      { source: 'same_book', oddsAt: '2026-01-01T12:00:00Z', line: 22.5, price: 1.9 },
      { line: 22.5, price: 1.95, source: 'grade_backfill', oddsAt: '2026-01-01T12:10:00Z' }
    ),
    false
  );
});

test('newer same-rank close replaces older; older does not', () => {
  assert.equal(
    shouldReplaceClose(
      { source: 'same_book', oddsAt: '2026-01-01T11:50:00Z', line: 22.5, price: 1.9 },
      { line: 22.5, price: 1.88, source: 'same_book', oddsAt: '2026-01-01T12:00:00Z' }
    ),
    true
  );
  assert.equal(
    shouldReplaceClose(
      { source: 'same_book', oddsAt: '2026-01-01T12:00:00Z', line: 22.5, price: 1.9 },
      { line: 22.5, price: 1.88, source: 'same_book', oddsAt: '2026-01-01T11:50:00Z' }
    ),
    false
  );
});

test('missing or empty existing always replaces', () => {
  assert.equal(
    shouldReplaceClose(
      { source: 'missing', oddsAt: '2026-01-01T12:00:00Z', line: null, price: null },
      { line: 22.5, price: 1.9, source: 'same_book', oddsAt: '2026-01-01T11:55:00Z' }
    ),
    true
  );
});
