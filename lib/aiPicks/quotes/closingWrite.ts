/**
 * Close integrity: only store odds timed after post and before tip; never let a weaker /
 * older writer replace a same-book close.
 */

import { bookKey } from '@/lib/aiPicks/books';

// Lazy so unit tests can import pure helpers without env.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function db(): Promise<any> {
  const { supabaseAdmin } = await import('@/lib/supabaseAdmin');
  return supabaseAdmin as any;
}

export type ClosingSource = 'same_book' | 'best_fallback' | 'interpolated' | 'grade_backfill' | 'missing';

const SOURCE_RANK: Record<string, number> = {
  same_book: 4,
  best_fallback: 3,
  interpolated: 2,
  grade_backfill: 1,
  missing: 0,
};

export type ClosingCandidate = {
  line: number | null;
  price: number;
  source: Exclude<ClosingSource, 'missing'>;
  /** When the odds were fetched from the book / board (not cron wall clock). */
  oddsAt: string;
};

export type ClosingWriteResult = 'saved' | 'skipped' | 'rejected';

function parseMs(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

/** Exact-line same-book closes beat everything; newer oddsAt wins ties within the same rank. */
export function shouldReplaceClose(
  existing: { source: string | null; oddsAt: string | null; line: number | null; price: number | null },
  next: ClosingCandidate
): boolean {
  if (existing.price == null || existing.source == null || existing.source === 'missing') return true;
  const er = SOURCE_RANK[existing.source] ?? 0;
  const nr = SOURCE_RANK[next.source] ?? 0;
  if (nr > er) return true;
  if (nr < er) return false;
  // Same rank: only take a newer board fetch; never go backwards in time.
  const existingMs = parseMs(existing.oddsAt);
  const nextMs = parseMs(next.oddsAt);
  if (!Number.isFinite(nextMs)) return false;
  if (!Number.isFinite(existingMs)) return true;
  if (nextMs < existingMs) return false;
  if (nextMs > existingMs) return true;
  // Same timestamp: prefer exact-line match already implied by caller; keep existing if identical.
  return existing.price !== next.price || existing.line !== next.line;
}

/**
 * Persist a close only when oddsAt is after the pick was posted and before tip.
 * Skips when a stronger/newer close is already stored.
 */
export async function writeLegClosing(legId: string, next: ClosingCandidate): Promise<ClosingWriteResult> {
  const client = await db();
  const row = await client
    .from('ai_pick_legs')
    .select('id, starts_at, line, closing_line, closing_price, closing_source, closing_captured_at, bookmaker, ai_picks!inner(posted_at)')
    .eq('id', legId)
    .maybeSingle();
  if (row.error) throw new Error(`load leg for close: ${row.error.message}`);
  if (!row.data) return 'rejected';

  const pick = Array.isArray(row.data.ai_picks) ? row.data.ai_picks[0] : row.data.ai_picks;
  const postedMs = parseMs(pick?.posted_at);
  const startMs = parseMs(row.data.starts_at);
  const oddsMs = parseMs(next.oddsAt);

  if (!Number.isFinite(oddsMs) || !Number.isFinite(postedMs) || !Number.isFinite(startMs)) return 'rejected';
  if (!(oddsMs > postedMs && oddsMs < startMs)) return 'rejected';

  const existing = {
    source: (row.data.closing_source as string | null) ?? null,
    oddsAt: (row.data.closing_captured_at as string | null) ?? null,
    line: row.data.closing_line == null ? null : Number(row.data.closing_line),
    price: row.data.closing_price == null ? null : Number(row.data.closing_price),
  };
  if (!shouldReplaceClose(existing, next)) return 'skipped';

  const patch = {
    closing_line: next.line,
    closing_price: next.price,
    closing_source: next.source,
    closing_captured_at: next.oddsAt,
    closing_missing_reason: null,
  };
  const upd = await client.from('ai_pick_legs').update(patch).eq('id', legId);
  if (upd.error) throw new Error(`save closing: ${upd.error.message}`);
  return 'saved';
}

export function sameBookExactLine(
  leg: { bookmaker: string; line: number | null },
  quotes: Array<{ book: string; price: number }>,
  candidateLine: number | null
): { price: number } | null {
  if (leg.line != null && candidateLine != null && leg.line !== candidateLine) return null;
  const k = bookKey(leg.bookmaker);
  const q = quotes.find((x) => bookKey(x.book) === k && x.price > 1);
  return q ? { price: q.price } : null;
}
