/**
 * 5-minute quote logger for pending AI pick legs.
 * Appends every book's price (incl. sharp), records price ~5m after post, and stamps closes
 * with board fetch times — never cron wall-clock alone.
 */

import { bookKey } from '@/lib/aiPicks/books';
import { isSharpBook } from '@/lib/aiPicks/candidates/sharp';
import { scanAiCandidates } from '@/lib/aiPicks/candidates';
import { legCandidateKey, type AiCandidate } from '@/lib/aiPicks/candidates/types';
import { closingIndex, closingQuote } from '@/lib/aiPicks/closing';
import { nblClosingLine } from '@/lib/aiPicks/grade/closing';
import { nbaClosingFromBoard } from '@/lib/aiPicks/grade/nbaClosing';
import { writeLegClosing } from '@/lib/aiPicks/quotes/closingWrite';
import {
  appendLegQuotes,
  listPendingLegsForQuoteLog,
  markLegClosingMissing,
  saveLegPrice5m,
  type LegQuoteInsert,
  type QuoteLogLeg,
} from '@/lib/aiPicks/server';
import { getNbaOddsCache } from '@/lib/nba/dash/odds';
import { readNblPlayerPropSnapshotByKeyAsync } from '@/lib/nbl/playerPropSnapshots';

const POST_5M_MS = 5 * 60 * 1000;
const POST_5M_GRACE_MS = 25 * 60 * 1000;
const PRE_TIP_MS = 3 * 60 * 60 * 1000;
const POST_TIP_KEEP_MS = 6 * 60 * 60 * 1000;
const MISSING_AFTER_TIP_MS = 30 * 60 * 1000;
/** Board older than this is too stale to treat as a fresh close. */
const MAX_BOARD_AGE_MS = 20 * 60 * 1000;

export type QuoteLogSummary = {
  pendingLegs: number;
  quotesAppended: number;
  price5mSaved: number;
  closesSaved: number;
  closesSkipped: number;
  missingMarked: number;
  boardAsOf: { nba: string | null; nbl: string | null; tennis: string | null };
  errors: string[];
};

function bucketMinuteIso(oddsAtMs: number): string {
  const d = new Date(oddsAtMs);
  d.setUTCSeconds(0, 0);
  return d.toISOString();
}

function quoteKind(leg: QuoteLogLeg, oddsAtMs: number): LegQuoteInsert['kind'] {
  const start = Date.parse(leg.startsAt);
  const posted = Date.parse(leg.postedAt);
  if (Number.isFinite(posted) && oddsAtMs - posted >= POST_5M_MS && oddsAtMs - posted < POST_5M_MS + 10 * 60_000) {
    return 'post_5m';
  }
  if (Number.isFinite(start) && start - oddsAtMs <= 20 * 60_000 && start > oddsAtMs) return 'pre_tip';
  if (Number.isFinite(start) && start <= oddsAtMs && oddsAtMs - start <= POST_TIP_KEEP_MS) return 'close';
  return 'scan';
}

function sameBookPrice(c: AiCandidate, bookmaker: string): number | null {
  const k = bookKey(bookmaker);
  const q = c.quotes.find((x) => bookKey(x.book) === k);
  return q && q.price > 1 ? q.price : null;
}

function boardAsOfForSport(
  sport: string,
  boards: { nba: string | null; nbl: string | null; tennis: string | null },
  cronIso: string
): string {
  if (sport === 'nba') return boards.nba ?? cronIso;
  if (sport === 'nbl') return boards.nbl ?? cronIso;
  if (sport === 'tennis') return boards.tennis ?? cronIso;
  return cronIso;
}

function missingReason(leg: QuoteLogLeg, candidate: AiCandidate | undefined, close: ReturnType<typeof closingQuote>): string {
  if (!candidate) return 'no_board';
  if (close) return 'none';
  const book = bookKey(leg.bookmaker);
  const hasBook = candidate.quotes.some((q) => bookKey(q.book) === book);
  if (!hasBook) return 'book_gone';
  if (leg.line != null && candidate.line != null && candidate.line !== leg.line) return 'line_gone';
  return 'stale';
}

async function appendQuotesForLeg(
  leg: QuoteLogLeg,
  candidate: AiCandidate,
  oddsAt: string
): Promise<number> {
  const oddsMs = Date.parse(oddsAt);
  const kind = quoteKind(leg, oddsMs);
  const bucket = bucketMinuteIso(oddsMs);
  const rows: LegQuoteInsert[] = candidate.quotes
    .filter((q) => q.price > 1 && Number.isFinite(q.price))
    .map((q) => ({
      leg_id: leg.id,
      captured_at: oddsAt,
      bucket_minute: bucket,
      book: q.book,
      line: candidate.line,
      price: q.price,
      side: leg.side,
      kind,
      is_sharp: isSharpBook(q.book),
      source: 'board',
      meta: { boardAsOf: oddsAt },
    }));
  if (!rows.length) return 0;
  return appendLegQuotes(rows);
}

/**
 * Scan boards for games with pending picks; append multi-book quotes; fill price_5m and closes.
 */
export async function runQuoteLog(opts: { nowMs?: number } = {}): Promise<QuoteLogSummary> {
  const nowMs = opts.nowMs ?? Date.now();
  const cronIso = new Date(nowMs).toISOString();
  const summary: QuoteLogSummary = {
    pendingLegs: 0,
    quotesAppended: 0,
    price5mSaved: 0,
    closesSaved: 0,
    closesSkipped: 0,
    missingMarked: 0,
    boardAsOf: { nba: null, nbl: null, tennis: null },
    errors: [],
  };

  const legs = await listPendingLegsForQuoteLog(nowMs);
  summary.pendingLegs = legs.length;
  if (!legs.length) return summary;

  const horizonMs = Math.max(
    PRE_TIP_MS,
    ...legs.map((l) => Math.max(0, Date.parse(l.startsAt) - nowMs + 60_000))
  );
  const scan = await scanAiCandidates({ nowMs, horizonMs: horizonMs + POST_TIP_KEEP_MS });
  if (scan.errors.length) summary.errors.push(...scan.errors.map((e) => `scan ${e}`));

  // Prefer AU book fetch time for NBA (what we post); fall back to board lastUpdated.
  summary.boardAsOf = {
    nba: scan.nba?.auPricesAt ?? scan.nba?.boardUpdatedAt ?? null,
    nbl: scan.nbl?.boardUpdatedAt ?? null,
    tennis: scan.tennis?.boardUpdatedAt ?? null,
  };

  const byKey = new Map(scan.candidates.map((c) => [c.key, c]));
  const closeIndex = closingIndex(scan.candidates, nowMs);

  const tipped = legs.filter((l) => {
    const t = Date.parse(l.startsAt);
    return Number.isFinite(t) && t <= nowMs && nowMs - t <= POST_TIP_KEEP_MS && !l.closingPrice;
  });
  const nbaBoard = tipped.some((l) => l.sport === 'nba') ? await getNbaOddsCache().catch(() => null) : null;
  const nbaById = new Map((nbaBoard?.games ?? []).map((g) => [g.gameId, g]));
  const nbaBoardAsOf = nbaBoard?.oddsNetFetchedAt ?? nbaBoard?.lastUpdated ?? summary.boardAsOf.nba;

  for (const leg of legs) {
    try {
      const key = legCandidateKey(leg);
      const candidate = byKey.get(key);
      const startMs = Date.parse(leg.startsAt);
      const postedMs = Date.parse(leg.postedAt);
      const oddsAt = boardAsOfForSport(leg.sport, summary.boardAsOf, cronIso);
      const oddsMs = Date.parse(oddsAt);
      const withinCloseWindow =
        Number.isFinite(startMs) && startMs - nowMs <= PRE_TIP_MS && nowMs - startMs <= POST_TIP_KEEP_MS;

      if (candidate && Number.isFinite(oddsMs)) {
        summary.quotesAppended += await appendQuotesForLeg(leg, candidate, oddsAt);

        if (
          !leg.price5m &&
          Number.isFinite(postedMs) &&
          oddsMs - postedMs >= POST_5M_MS &&
          oddsMs - postedMs <= POST_5M_GRACE_MS
        ) {
          const p5 = sameBookPrice(candidate, leg.bookmaker);
          if (p5 != null) {
            // Store the board fetch time, not cron time (may land 5–15m after post).
            await saveLegPrice5m(leg.id, p5, leg.bookmaker, oddsAt);
            summary.price5mSaved += 1;
          }
        }
      }

      if (!withinCloseWindow) continue;

      let close = closingQuote(leg, closeIndex);
      let closeOddsAt = oddsAt;

      // Live scan only covers pre-tip; after tip use frozen board / NBL snap with their capture times.
      if (!close && !leg.closingPrice && Number.isFinite(startMs) && startMs <= nowMs) {
        if (leg.sport === 'nba') {
          const game = nbaById.get(leg.eventKey);
          const boardClose = game ? nbaClosingFromBoard(leg, game) : null;
          const asOf = nbaBoardAsOf;
          const asOfMs = asOf ? Date.parse(asOf) : NaN;
          // Only accept if the board fetch itself was still before tip (frozen pre-tip prices).
          if (boardClose?.price && Number.isFinite(asOfMs) && asOfMs < startMs && asOfMs > postedMs) {
            close = { price: boardClose.price, line: boardClose.line, source: 'same_book' };
            closeOddsAt = asOf!;
          }
        } else if (leg.sport === 'nbl') {
          const snap = await readNblPlayerPropSnapshotByKeyAsync(leg.eventKey);
          const snapClose = snap ? await nblClosingLine(leg) : null;
          const asOf = snap?.capturedAt ?? null;
          const asOfMs = asOf ? Date.parse(asOf) : NaN;
          if (snapClose?.price && Number.isFinite(asOfMs) && asOfMs < startMs && asOfMs > postedMs) {
            close = { price: snapClose.price, line: snapClose.line, source: 'same_book' };
            closeOddsAt = asOf!;
          }
        }
      }

      if (close) {
        const closeMs = Date.parse(closeOddsAt);
        const boardAge = nowMs - closeMs;
        if (Number.isFinite(boardAge) && boardAge > MAX_BOARD_AGE_MS && close.source !== 'same_book') {
          // Stale non-exact closes are noise for the 20m window.
        } else {
          const result = await writeLegClosing(leg.id, {
            line: close.line,
            price: close.price,
            source: close.source,
            oddsAt: closeOddsAt,
          });
          if (result === 'saved') summary.closesSaved += 1;
          else if (result === 'skipped') summary.closesSkipped += 1;
        }
      } else if (
        !leg.closingPrice &&
        leg.closingSource !== 'missing' &&
        Number.isFinite(startMs) &&
        nowMs - startMs >= MISSING_AFTER_TIP_MS
      ) {
        const reason = missingReason(leg, candidate, close);
        await markLegClosingMissing(leg.id, reason, cronIso);
        summary.missingMarked += 1;
      }
    } catch (e) {
      summary.errors.push(`${leg.id}: ${(e as Error).message}`);
    }
  }

  return summary;
}
