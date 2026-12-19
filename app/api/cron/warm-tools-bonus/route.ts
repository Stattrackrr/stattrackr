/**
 * Odds-api.net writer for Bonus Flipper + expanded tools sports (not NBA/NBL/tennis).
 * Every 1 minute; skips core boards + reuses fresh cached event snapshots;
 * 90% projected-usage skip.
 */

import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { getOddsNetUsageSnapshot } from '@/lib/oddsNetUsage';
import { warmBonusLiveBoard } from '@/lib/tools/bonusWarm';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 120;
const ODDS_NET_USAGE_STOP_PCT = 90;

async function handle(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;

  try {
    const usage = await getOddsNetUsageSnapshot();
    if (usage && usage.projectedPct >= ODDS_NET_USAGE_STOP_PCT) {
      console.warn('[cron/warm-tools-bonus] skipped: projected odds-api.net usage too high', {
        projectedPct: Number(usage.projectedPct.toFixed(2)),
        pctUsed: Number(usage.pctUsed.toFixed(2)),
        used: usage.used,
        limit: usage.limit,
      });
      return NextResponse.json({
        success: true,
        skipped: true,
        reason: `Projected odds-api.net usage ${usage.projectedPct.toFixed(1)}% ≥ ${ODDS_NET_USAGE_STOP_PCT}% guardrail`,
        usage: {
          plan: usage.plan,
          used: usage.used,
          limit: usage.limit,
          remaining: usage.remaining,
          pctUsed: Number(usage.pctUsed.toFixed(2)),
          projectedPct: Number(usage.projectedPct.toFixed(2)),
          daysLeft: Number(usage.daysLeft.toFixed(2)),
          perDayUsed: Math.round(usage.perDayUsed),
        },
      });
    }

    const live = await warmBonusLiveBoard();
    if (live.snapshots.length && !live.persisted) {
      console.error('[cron/warm-tools-bonus] board not persisted to Redis', {
        redisBytes: live.redisBytes,
        events: live.eventsSnapshotted,
      });
      return NextResponse.json(
        {
          success: false,
          error: 'bonus board too large for Redis',
          requests: live.requests,
          eventsSnapshotted: live.eventsSnapshotted,
          redisBytes: live.redisBytes,
          persisted: false,
        },
        { status: 500 }
      );
    }
    return NextResponse.json({
      success: true,
      requests: live.requests,
      eventsSnapshotted: live.eventsSnapshotted,
      eventsReused: live.eventsReused,
      eventsListed: live.eventsListed,
      leaguesTried: live.leaguesTried,
      sports: live.sports,
      usage: usage
        ? {
            plan: usage.plan,
            pctUsed: Number(usage.pctUsed.toFixed(2)),
            projectedPct: Number(usage.projectedPct.toFixed(2)),
            remaining: usage.remaining,
            daysLeft: Number(usage.daysLeft.toFixed(2)),
          }
        : null,
      redisBytes: live.redisBytes,
      persisted: live.persisted,
    });
  } catch (err) {
    console.error('[cron/warm-tools-bonus]', err);
    return NextResponse.json({ success: false, error: 'warm-tools-bonus failed' }, { status: 500 });
  }
}

export const GET = withRedisReadMetrics('warm-tools-bonus', handle);
