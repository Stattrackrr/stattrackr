/**
 * Morning check after confirmed XI: funnel + quote-log for soccer-shadow-v1.
 * Usage: npx tsx scripts/_probe-soccer-shadow-funnel.ts
 */
import { config } from 'dotenv';
config({ path: '.env.local' });

import { AI_SOCCER_SHADOW_TRACK } from '@/lib/aiPicks/params';
import { warmSoccerUpcomingLineups } from '@/lib/soccer/upcomingLineups';

async function main() {
  const { runSoccerShadowArm } = await import('@/lib/aiPicks/soccer/run');

  const lineups = await warmSoccerUpcomingLineups({
    scope: 'big5',
    withinMs: 12 * 60 * 60 * 1000,
    maxFixtures: 40,
    maxRequests: 40,
  }).catch((e: Error) => ({ ok: false, error: e.message }));

  const s = await runSoccerShadowArm({ dryRun: true });

  const nearTip = s.games
    .map((g) => ({
      ...g,
      tipMs: Date.parse(g.tip),
      hoursToTip: (Date.parse(g.tip) - Date.now()) / 3_600_000,
    }))
    .sort((a, b) => a.tipMs - b.tipMs);

  const confirmedGames = nearTip.filter((g) => g.xiConfirmed);
  const unresolved = nearTip.filter((g) => !g.xiFixtureId);

  let quoteAudit: unknown = null;
  try {
    const { supabaseAdmin: db } = await import('@/lib/supabaseAdmin');
    const { data, error } = await db
      .from('ai_pick_legs')
      .select(
        'id, player, market, side, line, price, bookmaker, starts_at, price_5m, price_5m_at, closing_price, closing_source, closing_captured_at, ai_picks!inner(posted_at, track, title)'
      )
      .eq('ai_picks.track', AI_SOCCER_SHADOW_TRACK)
      .order('starts_at', { ascending: false })
      .limit(20);
    quoteAudit = {
      error: error?.message ?? null,
      n: data?.length ?? 0,
      rows: (data ?? []).map((r: Record<string, unknown>) => {
        const pick = Array.isArray(r.ai_picks) ? r.ai_picks[0] : r.ai_picks;
        return {
          player: r.player,
          market: r.market,
          side: r.side,
          line: r.line,
          price: r.price,
          book: r.bookmaker,
          posted_at: (pick as { posted_at?: string } | undefined)?.posted_at,
          price_5m: r.price_5m,
          price_5m_at: r.price_5m_at,
          closing_price: r.closing_price,
          closing_source: r.closing_source,
          closing_captured_at: r.closing_captured_at,
          note: 'Plumbing only until quote-log audit passes — exclude from 300-gate',
        };
      }),
    };
  } catch (e) {
    quoteAudit = { error: (e as Error).message };
  }

  console.log(
    JSON.stringify(
      {
        lineups,
        leagues: s.leagues,
        leagueGames: s.leagueGames,
        candidates: s.candidates,
        funnel: s.funnel,
        eligible: s.eligible,
        cappedOut: s.cappedOut,
        snapQuotes: s.snapQuotes,
        snapSkippedUnchanged: s.snapSkippedUnchanged,
        xi: {
          confirmedGames: confirmedGames.length,
          unresolvedGames: unresolved.length,
          sampleConfirmed: confirmedGames.slice(0, 5).map((g) => ({
            label: g.label,
            tip: g.tip,
            hoursToTip: Number(g.hoursToTip.toFixed(2)),
            afFixtureId: g.xiFixtureId,
            via: g.xiVia,
            confirmedAt: g.xiConfirmedAt,
            minutesBeforeKo: g.minutesBeforeKo,
            startersMatched: `${g.startersMatched}/${g.startersOnXi}`,
            startersUnmatched: g.startersUnmatched.slice(0, 8),
            priced: g.priced,
            passedEdge: g.passedEdge,
            candidates: g.candidates,
          })),
          sampleUnresolved: unresolved.slice(0, 5).map((g) => ({
            label: g.label,
            tip: g.tip,
            hoursToTip: Number(g.hoursToTip.toFixed(2)),
            unmatchedNames: g.unmatchedNames.slice(0, 5),
          })),
        },
        quoteAudit,
        errors: s.errors,
      },
      null,
      2
    )
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
