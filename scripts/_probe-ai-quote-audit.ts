/**
 * After one slate with the quote logger live: post / start / +5m / close times + sources.
 * Usage: npx tsx scripts/_probe-ai-quote-audit.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

const syd = (iso: string | null | undefined) =>
  iso
    ? new Date(iso).toLocaleString('en-AU', {
        timeZone: 'Australia/Sydney',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '-';

async function main() {
  const { supabaseAdmin: db } = await import('@/lib/supabaseAdmin');

  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from('ai_pick_legs')
    .select(
      'id, sport, player, team, market, side, line, price, bookmaker, starts_at, closing_line, closing_price, closing_source, closing_captured_at, closing_missing_reason, price_5m, price_5m_at, price_5m_book, ai_picks!inner(posted_at, title, track)'
    )
    .gte('starts_at', since)
    .order('starts_at', { ascending: false })
    .limit(40);

  if (error) throw new Error(error.message);

  const rows = (data ?? []).filter((r: { ai_picks?: { track?: string | null } | { track?: string | null }[] }) => {
    const p = Array.isArray(r.ai_picks) ? r.ai_picks[0] : r.ai_picks;
    return !p?.track;
  });

  const withMeta = rows.filter(
    (r: { price_5m?: unknown; closing_captured_at?: unknown; closing_source?: unknown }) =>
      r.price_5m != null || r.closing_captured_at != null || r.closing_source != null
  );

  console.log(`legs since ${since}: ${rows.length}; with quote-log fields: ${withMeta.length}\n`);

  const sample = (withMeta.length ? withMeta : rows).slice(0, 20);
  for (const r of sample) {
    const pick = Array.isArray(r.ai_picks) ? r.ai_picks[0] : r.ai_picks;
    const who = r.player || r.team || '';
    console.log(
      [
        r.sport,
        who,
        `${r.market} ${r.side} ${r.line ?? ''}`.trim(),
        `post ${syd(pick?.posted_at)}`,
        `start ${syd(r.starts_at)}`,
        `+5m ${r.price_5m ?? '-'}@${r.price_5m_book ?? ''} ${syd(r.price_5m_at)}`,
        `close ${r.closing_price ?? '-'} line ${r.closing_line ?? '-'} src ${r.closing_source ?? '-'} ${syd(r.closing_captured_at)}`,
        `posted ${r.price}@${r.bookmaker}`,
        r.closing_missing_reason ? `missing ${r.closing_missing_reason}` : '',
      ]
        .filter(Boolean)
        .join(' | ')
    );
  }

  const sameBook = rows.filter((r: { closing_source?: string | null }) => r.closing_source === 'same_book');
  const within20 = sameBook.filter((r: { closing_captured_at?: string | null; starts_at: string }) => {
    const c = r.closing_captured_at ? Date.parse(r.closing_captured_at) : NaN;
    const s = Date.parse(r.starts_at);
    return Number.isFinite(c) && Number.isFinite(s) && s - c <= 20 * 60_000 && s - c >= 0;
  });
  console.log(
    `\nsame_book closes: ${sameBook.length}/${rows.length}; within 20m of tip: ${within20.length}` +
      (rows.length ? ` (${Math.round((within20.length / rows.length) * 100)}%)` : '')
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
