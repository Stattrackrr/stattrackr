import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { recordLineupVersions } from '@/lib/nba/propLog/context';
import { logProjectedLineups } from '@/lib/nba/projectedLineupsLog';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * Log BallDontLie projected NBA starters and injury "may not play" tags (Redis, 21 days) so they can
 * be checked against actual starters, and every changed team lineup as a version row for the NBA prop
 * log. Throttles itself; most runs return without fetching.
 */
export async function GET(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;
  try {
    const result = await logProjectedLineups();
    if ('warning' in result && result.warning) console.warn('[NBA lineups log]', result.warning);
    let versions: number | string = 0;
    if (result.fetched && result.pages?.length) {
      try {
        let n = 0;
        for (const page of result.pages) n += await recordLineupVersions(page, Date.now());
        versions = n;
      } catch (err) {
        versions = `failed: ${err instanceof Error ? err.message : err}`;
        console.warn('[NBA lineups log] versions', versions);
      }
    }
    return NextResponse.json({ success: true, ...result, pages: undefined, versions });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn('[NBA lineups log] failed', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
