import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { aiPickFromRow, aiPickLegFromRow, type AiPickLegRow, type AiPickRow } from '@/lib/aiPicks/rows';
import type { AiPick, AiPickLeg, AiPickStatus } from '@/lib/aiPicks/types';
import { watchBatches } from '@/lib/aiPicks/decide/watch';
import { policyVersion, trackWatchKey } from '@/lib/aiPicks/params';

// AI picks tables are not in the generated Supabase schema.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = () => supabaseAdmin as any;

function check<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

export async function listPendingLegsStartedBefore(iso: string, limit = 300): Promise<AiPickLeg[]> {
  const rows = check<AiPickLegRow[] | null>(
    await db().from('ai_pick_legs').select('*').eq('status', 'pending').lt('starts_at', iso).order('starts_at').limit(limit),
    'pending legs'
  );
  return (rows ?? []).map(aiPickLegFromRow);
}

/** `missing`: the column still empty (NBA head to head has no line, so NBA goes by the price). */
export async function listLegsMissingClosing(
  sport: string,
  startedAfterIso: string,
  startedBeforeIso: string,
  missing: 'closing_line' | 'closing_price' = 'closing_line'
): Promise<AiPickLeg[]> {
  const rows = check<AiPickLegRow[] | null>(
    await db()
      .from('ai_pick_legs')
      .select('*')
      .eq('sport', sport)
      .is(missing, null)
      .gt('starts_at', startedAfterIso)
      .lt('starts_at', startedBeforeIso)
      .limit(300),
    'legs missing closing'
  );
  return (rows ?? []).map(aiPickLegFromRow);
}

export async function listPendingPicks(): Promise<AiPick[]> {
  const rows = check<AiPickRow[] | null>(
    await db().from('ai_picks').select('*, ai_pick_legs(*)').eq('status', 'pending').limit(500),
    'pending picks'
  );
  return (rows ?? []).map(aiPickFromRow);
}

export async function saveLegGrade(
  legId: string,
  grade: { status: Exclude<AiPickStatus, 'pending'>; value: number | null; note: string },
  gradedAtIso: string
): Promise<void> {
  check(
    await db()
      .from('ai_pick_legs')
      .update({ status: grade.status, result_value: grade.value, result_note: grade.note, graded_at: gradedAtIso })
      .eq('id', legId)
      .eq('status', 'pending'),
    'save leg grade'
  );
}

export type ClosingSaveOpts = {
  source?: 'same_book' | 'best_fallback' | 'interpolated' | 'grade_backfill' | 'missing';
  missingReason?: string | null;
  capturedAt?: string;
  clearMissing?: boolean;
};

export async function saveLegClosing(
  legId: string,
  line: number | null,
  price: number | null,
  opts: ClosingSaveOpts = {}
): Promise<void> {
  const patch: Record<string, unknown> = {
    closing_line: line,
    closing_price: price,
  };
  if (opts.source) patch.closing_source = opts.source;
  if (opts.capturedAt) patch.closing_captured_at = opts.capturedAt;
  if (opts.clearMissing) {
    patch.closing_missing_reason = null;
  } else if (opts.missingReason !== undefined) {
    patch.closing_missing_reason = opts.missingReason;
  }
  check(await db().from('ai_pick_legs').update(patch).eq('id', legId), 'save closing');
}

export async function saveLegPrice5m(legId: string, price: number, book: string, atIso: string): Promise<void> {
  check(
    await db()
      .from('ai_pick_legs')
      .update({ price_5m: price, price_5m_book: book, price_5m_at: atIso })
      .eq('id', legId)
      .is('price_5m', null),
    'save price_5m'
  );
}

export async function markLegClosingMissing(legId: string, reason: string, atIso: string): Promise<void> {
  check(
    await db()
      .from('ai_pick_legs')
      .update({
        closing_source: 'missing',
        closing_missing_reason: reason,
        closing_captured_at: atIso,
      })
      .eq('id', legId)
      .is('closing_price', null),
    'mark closing missing'
  );
}

export type LegQuoteInsert = {
  leg_id: string;
  captured_at: string;
  bucket_minute: string;
  book: string;
  line: number | null;
  price: number;
  side: string | null;
  kind: 'scan' | 'post_5m' | 'pre_tip' | 'close';
  is_sharp: boolean;
  source: string;
  meta?: Record<string, unknown>;
};

/**
 * Append quotes. Identical book/kind/minute/price/line is ignored; a changed price or line
 * in the same minute still inserts (constraint ai_pick_leg_quotes_dedupe_v2).
 */
export async function appendLegQuotes(rows: LegQuoteInsert[]): Promise<number> {
  if (!rows.length) return 0;
  const res = await db().from('ai_pick_leg_quotes').upsert(rows, {
    onConflict: 'leg_id,book,kind,bucket_minute,price,line',
    ignoreDuplicates: true,
  });
  if (res.error) throw new Error(`append quotes: ${res.error.message}`);
  return rows.length;
}

export type QuoteLogLeg = AiPickLeg & {
  postedAt: string;
  price5m: number | null;
  closingSource: string | null;
  closingCapturedAt: string | null;
};

/**
 * Pending legs on games that still need quote capture: not yet tipped, or tipped within the
 * post-tip keep window so we can stamp a close / missing reason.
 */
export async function listPendingLegsForQuoteLog(nowMs: number, lookbackMs = 6 * 60 * 60 * 1000): Promise<QuoteLogLeg[]> {
  const fromIso = new Date(nowMs - lookbackMs).toISOString();
  const rows = check<
    | Array<
        AiPickLegRow & {
          price_5m?: number | string | null;
          closing_source?: string | null;
          closing_captured_at?: string | null;
          ai_picks?: { posted_at: string } | { posted_at: string }[] | null;
        }
      >
    | null
  >(
    await db()
      .from('ai_pick_legs')
      .select('*, ai_picks!inner(posted_at)')
      .eq('status', 'pending')
      .gt('starts_at', fromIso)
      .limit(500),
    'quote-log legs'
  );
  return (rows ?? []).map((row) => {
    const pick = Array.isArray(row.ai_picks) ? row.ai_picks[0] : row.ai_picks;
    const mapped = aiPickLegFromRow(row);
    return {
      ...mapped,
      postedAt: pick?.posted_at ?? new Date(nowMs).toISOString(),
      price5m: row.price_5m == null ? null : Number(row.price_5m),
      closingSource: row.closing_source ?? mapped.closingSource ?? null,
      closingCapturedAt: row.closing_captured_at ?? mapped.closingCapturedAt ?? null,
    };
  });
}

/** A pending leg's match moved: its new start, and the pick's first start. */
export async function saveLegStart(legId: string, startsAtIso: string): Promise<void> {
  check(await db().from('ai_pick_legs').update({ starts_at: startsAtIso }).eq('id', legId).eq('status', 'pending'), 'save leg start');
}

export async function savePickFirstStart(pickId: string, firstStartsAtIso: string): Promise<void> {
  check(await db().from('ai_picks').update({ first_starts_at: firstStartsAtIso }).eq('id', pickId).eq('status', 'pending'), 'save pick start');
}

export async function savePickSettlement(pickId: string, status: AiPickStatus, profitUnits: number | null, settledAtIso: string): Promise<void> {
  check(
    await db()
      .from('ai_picks')
      .update({ status, profit_units: profitUnits, settled_at: settledAtIso })
      .eq('id', pickId)
      .eq('status', 'pending'),
    'save pick settlement'
  );
}

export async function readAiPicksSettings(): Promise<{ paused: boolean; isPublic: boolean }> {
  const row = check<{ paused: boolean; is_public: boolean } | null>(
    await db().from('ai_picks_settings').select('paused, is_public').eq('id', true).maybeSingle(),
    'settings'
  );
  return { paused: Boolean(row?.paused), isPublic: Boolean(row?.is_public) };
}

export async function listPicksPostedSince(iso: string, limit = 500): Promise<AiPick[]> {
  const rows = check<AiPickRow[] | null>(
    await db().from('ai_picks').select('*, ai_pick_legs(*)').gte('posted_at', iso).order('posted_at', { ascending: false }).limit(limit),
    'recent picks'
  );
  return (rows ?? []).map(aiPickFromRow);
}

export async function listPendingLegsStartingBetween(fromIso: string, toIso: string): Promise<AiPickLeg[]> {
  const rows = check<AiPickLegRow[] | null>(
    await db().from('ai_pick_legs').select('*').eq('status', 'pending').gt('starts_at', fromIso).lte('starts_at', toIso).limit(300),
    'legs about to start'
  );
  return (rows ?? []).map(aiPickLegFromRow);
}

export type WatchStatus = 'watching' | 'posted' | 'dropped' | 'expired';

export type WatchRow = {
  candidate_key: string;
  sport: string;
  event_key: string;
  starts_at: string;
  market: string;
  player: string | null;
  side: string;
  line: number | null;
  best_price: number | null;
  bookmaker: string | null;
  model_prob: number | null;
  ev: number | null;
  score: number | null;
  status: WatchStatus;
  reason: string | null;
  history: unknown;
  first_seen_at?: string;
  last_seen_at: string;
  event_label?: string | null;
  market_kind?: string | null;
  player_id?: string | null;
  team?: string | null;
  raw_model_prob?: number | null;
  market_prob?: number | null;
  push_prob?: number | null;
  /** Model alone with game context off / at full strength (see AiCandidate.contextProbs). */
  base_model_prob?: number | null;
  full_model_prob?: number | null;
  result_status?: 'win' | 'loss' | 'push' | 'void' | null;
  result_value?: number | null;
  graded_at?: string | null;
};

/** Watched plays whose games are over and not yet graded. */
export async function listWatchRowsToGrade(startedBeforeIso: string, limit = 400): Promise<WatchRow[]> {
  const rows = check<WatchRow[] | null>(
    await db()
      .from('ai_pick_watchlist')
      .select('*')
      .is('graded_at', null)
      .neq('market', 'multi')
      .lt('starts_at', startedBeforeIso)
      .order('starts_at')
      .limit(limit),
    'watchlist to grade'
  );
  return rows ?? [];
}

export async function saveWatchGrade(
  key: string,
  grade: { status: 'win' | 'loss' | 'push' | 'void'; value: number | null },
  gradedAtIso: string
): Promise<void> {
  check(
    await db()
      .from('ai_pick_watchlist')
      .update({ result_status: grade.status, result_value: grade.value, graded_at: gradedAtIso })
      .eq('candidate_key', key),
    'save watch grade'
  );
}

export async function listGradedWatchRows(sinceIso: string): Promise<WatchRow[]> {
  const out: WatchRow[] = [];
  for (let from = 0; ; from += 1000) {
    const rows = check<WatchRow[] | null>(
      await db()
        .from('ai_pick_watchlist')
        .select('*')
        .not('graded_at', 'is', null)
        .gte('starts_at', sinceIso)
        .order('starts_at')
        .range(from, from + 999),
      'graded watchlist'
    );
    out.push(...(rows ?? []));
    if (!rows || rows.length < 1000 || out.length >= 20000) break;
  }
  return out;
}

export type LearningStateRow = { sport: string; version: number; params: unknown; metrics: unknown; created_at: string };

export async function listActiveLearningStates(): Promise<LearningStateRow[]> {
  const rows = check<LearningStateRow[] | null>(
    await db().from('ai_learning_state').select('sport, version, params, metrics, created_at').eq('is_active', true),
    'learning state'
  );
  return rows ?? [];
}

/** New version for the sport, made active only once it is safely stored. */
export async function saveLearningState(sport: string, params: unknown, metrics: unknown, note: string): Promise<number> {
  const latest = check<Array<{ version: number }> | null>(
    await db().from('ai_learning_state').select('version').eq('sport', sport).order('version', { ascending: false }).limit(1),
    'latest learning version'
  );
  const version = (latest?.[0]?.version ?? 0) + 1;
  check(await db().from('ai_learning_state').insert({ sport, version, is_active: false, params, metrics, note }), 'insert learning state');
  check(await db().from('ai_learning_state').update({ is_active: false }).eq('sport', sport).eq('is_active', true), 'deactivate learning state');
  check(await db().from('ai_learning_state').update({ is_active: true }).eq('sport', sport).eq('version', version), 'activate learning state');
  return version;
}

export async function listSettledPickStats(
  sinceIso: string
): Promise<Array<{ sport: string; status: AiPickStatus; units: number; profitUnits: number | null; postedAt: string }>> {
  const rows = check<Array<{ sport: string; status: AiPickStatus; units: number | string; profit_units: number | string | null; posted_at: string }> | null>(
    await db().from('ai_picks').select('sport, status, units, profit_units, posted_at').neq('status', 'pending').gte('posted_at', sinceIso).limit(5000),
    'settled picks'
  );
  return (rows ?? []).map((r) => ({
    sport: r.sport,
    status: r.status,
    units: Number(r.units),
    profitUnits: r.profit_units == null ? null : Number(r.profit_units),
    postedAt: r.posted_at,
  }));
}

export async function listWatchRows(keys: string[]): Promise<WatchRow[]> {
  const out: WatchRow[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const rows = check<WatchRow[] | null>(
      await db().from('ai_pick_watchlist').select('*').in('candidate_key', keys.slice(i, i + 100)),
      'watchlist'
    );
    out.push(...(rows ?? []));
  }
  return out;
}

export async function listWatchingKeys(): Promise<Array<{ candidate_key: string; starts_at: string }>> {
  const rows = check<Array<{ candidate_key: string; starts_at: string }> | null>(
    await db().from('ai_pick_watchlist').select('candidate_key, starts_at').eq('status', 'watching').limit(2000),
    'watching'
  );
  return rows ?? [];
}

/** Plays turned down on review whose games have not started yet. */
export async function countOpenReviewRejections(nowIso: string): Promise<number> {
  const res = await db()
    .from('ai_pick_watchlist')
    .select('candidate_key', { count: 'exact', head: true })
    .eq('status', 'dropped')
    .like('reason', 'AI review:%')
    .gt('starts_at', nowIso);
  if (res.error) throw new Error(`review rejections: ${res.error.message}`);
  return res.count ?? 0;
}

/** Multis already posted or turned down recently, so the next best pair gets a turn. */
export async function listClosedMultiKeys(sinceIso: string): Promise<string[]> {
  const rows = check<Array<{ candidate_key: string }> | null>(
    await db()
      .from('ai_pick_watchlist')
      .select('candidate_key')
      .eq('market', 'multi')
      .in('status', ['posted', 'dropped'])
      .gte('first_seen_at', sinceIso)
      .limit(500),
    'closed multis'
  );
  return (rows ?? []).map((r) => r.candidate_key);
}

const OPTIONAL_COLUMNS = /base_model_prob|full_model_prob|policy_version/;

export async function upsertWatchRows(rows: WatchRow[]): Promise<void> {
  for (const plain of watchBatches(rows)) {
    const batch = plain.map((r) => ({ ...r, policy_version: policyVersion([r.sport]) }));
    // Before migrations/ai_picks_context_learning.sql and ai_picks_policy_version.sql are run the columns do not exist; keep scanning without them.
    const res = await db().from('ai_pick_watchlist').upsert(batch, { onConflict: 'candidate_key' });
    if (res.error && OPTIONAL_COLUMNS.test(res.error.message)) {
      const stripped = batch.map(({ base_model_prob: _b, full_model_prob: _f, policy_version: _p, ...rest }) => rest);
      check(await db().from('ai_pick_watchlist').upsert(stripped, { onConflict: 'candidate_key' }), 'watchlist upsert');
      continue;
    }
    check(res, 'watchlist upsert');
  }
}

export async function setWatchStatus(keys: string[], status: WatchStatus, reason: string, onlyFrom: WatchStatus = 'watching'): Promise<void> {
  for (let i = 0; i < keys.length; i += 100) {
    check(
      await db()
        .from('ai_pick_watchlist')
        .update({ status, reason })
        .in('candidate_key', keys.slice(i, i + 100))
        .eq('status', onlyFrom),
      'watchlist status'
    );
  }
}

/** Atomically moves a watching row to posted; false when another run got there first. */
export async function claimWatch(key: string): Promise<boolean> {
  const rows = check<Array<{ candidate_key: string }> | null>(
    await db()
      .from('ai_pick_watchlist')
      .update({ status: 'posted', reason: 'Posted' })
      .eq('candidate_key', key)
      .eq('status', 'watching')
      .select('candidate_key'),
    'claim'
  );
  return Boolean(rows?.length);
}

export type TrackWatchMeta = Pick<WatchRow, 'sport' | 'event_key' | 'starts_at' | 'market' | 'player' | 'side' | 'line' | 'best_price' | 'bookmaker'>;

/**
 * A test arm's own watch row for a play, under a prefixed key so the live row is never touched. No
 * probability and no event label are stored, so the row is never graded into the learning samples,
 * and it carries the arm's policy version rather than the sport's.
 */
function trackWatchRow(track: string, policy: string, candidateKey: string, meta: TrackWatchMeta, nowIso: string) {
  return {
    ...meta,
    candidate_key: trackWatchKey(track, candidateKey),
    model_prob: null,
    ev: null,
    score: null,
    status: 'watching' as WatchStatus,
    reason: null as string | null,
    history: [],
    first_seen_at: nowIso,
    last_seen_at: nowIso,
    policy_version: policy,
  };
}

async function upsertTrackWatch(row: ReturnType<typeof trackWatchRow>, ignoreDuplicates: boolean, what: string): Promise<void> {
  const opts = { onConflict: 'candidate_key', ignoreDuplicates };
  const res = await db().from('ai_pick_watchlist').upsert(row, opts);
  if (res.error && OPTIONAL_COLUMNS.test(res.error.message)) {
    const { policy_version: _p, ...rest } = row;
    check(await db().from('ai_pick_watchlist').upsert(rest, opts), what);
    return;
  }
  check(res, what);
}

/** The arm's rows for these plays: posted, or turned down on its review. */
export async function listTrackWatchRows(track: string, candidateKeys: string[]): Promise<WatchRow[]> {
  return listWatchRows(candidateKeys.map((k) => trackWatchKey(track, k)));
}

/**
 * Claims a play for a test arm. The row is created if it is not there (an existing one is left as
 * it is), then moved to posted atomically: false when the arm already posted or turned the play down.
 */
export async function claimTrackWatch(track: string, policy: string, candidateKey: string, meta: TrackWatchMeta): Promise<boolean> {
  const row = trackWatchRow(track, policy, candidateKey, meta, new Date().toISOString());
  await upsertTrackWatch(row, true, 'track watch');
  return claimWatch(row.candidate_key);
}

/** Records that the arm's review turned a play down, so it is not put up for review every scan. */
export async function rejectTrackWatch(track: string, policy: string, candidateKey: string, meta: TrackWatchMeta, reason: string): Promise<void> {
  const row = trackWatchRow(track, policy, candidateKey, meta, new Date().toISOString());
  await upsertTrackWatch({ ...row, status: 'dropped', reason }, false, 'track watch veto');
}

/** A test arm's picks posted since `iso`. Throws until migrations/ai_picks_track.sql has been run. */
export async function listTrackPicksPostedSince(track: string, iso: string, limit = 200): Promise<AiPick[]> {
  const rows = check<AiPickRow[] | null>(
    await db()
      .from('ai_picks')
      .select('*, ai_pick_legs(*)')
      .eq('track', track)
      .gte('posted_at', iso)
      .order('posted_at', { ascending: false })
      .limit(limit),
    'track picks'
  );
  return (rows ?? []).map(aiPickFromRow);
}

export async function releaseWatch(key: string): Promise<void> {
  await db().from('ai_pick_watchlist').update({ status: 'watching', reason: null }).eq('candidate_key', key).eq('status', 'posted');
}

export type NewPickLeg = Omit<
  AiPickLegRow,
  | 'id'
  | 'pick_id'
  | 'status'
  | 'result_value'
  | 'result_note'
  | 'closing_line'
  | 'closing_price'
  | 'price_5m'
  | 'price_5m_at'
  | 'price_5m_book'
  | 'closing_captured_at'
  | 'closing_source'
  | 'closing_missing_reason'
  | 'graded_at'
>;
export type NewPick = {
  kind: 'single' | 'multi';
  sport: string;
  title: string;
  write_up: string;
  units: number;
  price: number;
  bookmaker: string;
  model_prob: number;
  ev: number;
  first_starts_at: string;
  model_version: string;
  context: Record<string, unknown>;
  /**
   * Test arm; left off for live picks. The column and the admin-only read rule arrive together in
   * migrations/ai_picks_track.sql, so an arm's pick cannot be stored where members could read it.
   */
  track?: string;
};

export async function insertPick(pick: NewPick, legs: NewPickLeg[]): Promise<string> {
  const created = check<{ id: string }>(await db().from('ai_picks').insert(pick).select('id').single(), 'insert pick');
  const res = await db()
    .from('ai_pick_legs')
    .insert(legs.map((leg) => ({ ...leg, pick_id: created.id })));
  if (res.error) {
    await db().from('ai_picks').delete().eq('id', created.id);
    throw new Error(`insert legs: ${res.error.message}`);
  }
  return created.id;
}

export type AiPickRunType = 'scan' | 'grade' | 'learn';

export async function startRun(runType: AiPickRunType, sport: string | null = null): Promise<string | null> {
  const res = await db().from('ai_pick_runs').insert({ run_type: runType, sport }).select('id').single();
  return res.error ? null : (res.data?.id as string);
}

export async function finishRun(
  id: string | null,
  fields: {
    considered?: number;
    posted?: number;
    graded?: number;
    tokensIn?: number;
    tokensOut?: number;
    summary?: Record<string, unknown>;
    error?: string | null;
  }
): Promise<void> {
  if (!id) return;
  await db()
    .from('ai_pick_runs')
    .update({
      finished_at: new Date().toISOString(),
      considered: fields.considered ?? 0,
      posted: fields.posted ?? 0,
      graded: fields.graded ?? 0,
      tokens_in: fields.tokensIn ?? 0,
      tokens_out: fields.tokensOut ?? 0,
      summary: fields.summary ?? {},
      error: fields.error ?? null,
    })
    .eq('id', id);
}
