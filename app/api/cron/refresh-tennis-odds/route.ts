import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { refreshTennisOddsSnapshots } from '@/lib/tennis/odds';
import { rebuildTennisDvpAndBakeProps } from '@/lib/tennis/refreshDvpAndProps';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Pull API-Tennis get_odds (+ AU extra books), rebuild DVP boards, then bake the
 * props list + combined tennis slice. Empty / thin refreshes keep the prior board.
 * Page/Ask reads never hit live APIs.
 */
async function handle(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;
  try {
    const force = request.nextUrl.searchParams.get('force') === '1';
    const result = await refreshTennisOddsSnapshots({ force });
    // Empty ingest keeps the prior odds index — do not rebake (that would wipe the props list).
    if (result.keptPrevious) {
      return NextResponse.json({
        success: true,
        ...result,
        tennisList: null,
        tennisCombined: null,
        dvp: null,
        skippedBake: true,
      });
    }
    const dvp = await rebuildTennisDvpAndBakeProps();
    return NextResponse.json({
      success: true,
      ...result,
      tennisList: dvp.tennisList,
      tennisCombined: dvp.tennisCombined,
      dvp,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export const GET = withRedisReadMetrics('refresh-tennis-odds', handle);
