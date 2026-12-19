import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { warmSoccerDvpStats } from '@/lib/soccer/dvpWarm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Warm Defense VS Position (DVP) for ALL domestics (not Prem-only).
 * Rebuilds Redis matrices from AF player logs.
 *
 * Query:
 *   scope=all|with-feeders|big5|<league-key>
 *   (scope=all expands to with-feeders so UEFA opponents get Defence ranks)
 *   yearsBack=2 | seasons=2026,2025
 *   force=1
 */
async function handle(request: NextRequest) {
  if (process.env.NODE_ENV === 'production') {
    const auth = authorizeCronRequest(request);
    if (!auth.authorized) return auth.response;
  }

  const sp = request.nextUrl.searchParams;
  const seasonsRaw = String(sp.get('seasons') || '')
    .split(',')
    .map((p) => Number.parseInt(p.trim(), 10))
    .filter((n) => Number.isFinite(n) && n >= 2015);
  const yearsBackRaw = sp.get('yearsBack');
  const force = sp.get('force') === '1' || sp.get('force') === 'true';
  const scopeRaw = sp.get('scope') || 'all';
  const scopeLower = String(scopeRaw).trim().toLowerCase();
  const scope =
    scopeLower === 'all' || scopeLower === 'domestics' || scopeLower === 'domestic'
      ? 'with-feeders'
      : scopeRaw;
  const yearsBack = !seasonsRaw.length
    ? yearsBackRaw
      ? Number.parseInt(String(yearsBackRaw), 10)
      : 2
    : null;
  const seasons = seasonsRaw.length ? seasonsRaw : null;

  try {
    const result = await warmSoccerDvpStats({
      scope,
      seasons,
      yearsBack,
      force,
    });

    return NextResponse.json({
      success: result.ok,
      ...result,
      withData: result.slots.filter((s) => s.opponents > 0).length,
      empty: result.slots.filter((s) => s.ok && s.opponents === 0).length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export const GET = withRedisReadMetrics('warm-soccer-dvp', handle);
