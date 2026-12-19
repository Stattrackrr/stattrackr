import { NextRequest, NextResponse } from 'next/server';
import { authorizeCronRequest } from '@/lib/cronAuth';
import { withRedisReadMetrics } from '@/lib/cronRedisMetrics';
import { SOCCER_SHADOW_BATCH1 } from '@/lib/aiPicks/soccer/leagues';
import { fetchSoccerOddsNetSnapshot } from '@/lib/soccer/oddsApiNet';
import {
  readSoccerOddsNetBoard,
  writeSoccerOddsNetBoard,
  writeSoccerOddsNetGame,
} from '@/lib/soccer/oddsNetCache';
import { appendSoccerShadowSnapshots } from '@/lib/soccer/shadow/snapshots';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const NEAR_TIP_MS = 90 * 60 * 1000;
const MAX_NEAR_FORCE = 8;

/**
 * Near-tip denser Batch-1 shot/SOT snapshots.
 * Forces a fresh oddsnet pull only for games tipping within 90m (capped), then appends
 * unchanged-price-deduped quotes. Baseline board stays on warm-soccer-oddsnet (20m).
 */
async function handle(request: NextRequest) {
  const auth = authorizeCronRequest(request);
  if (!auth.authorized) return auth.response;

  const now = Date.now();
  const batch = new Set<string>(SOCCER_SHADOW_BATCH1);
  let nearForced = 0;
  const nearErrors: string[] = [];

  try {
    const board = await readSoccerOddsNetBoard();
    const near = (board?.games ?? [])
      .filter((g) => batch.has(g.leagueKey))
      .filter((g) => {
        const tip = g.tipMs || Date.parse(g.commenceTime);
        return Number.isFinite(tip) && tip > now && tip - now <= NEAR_TIP_MS;
      })
      .sort((a, b) => a.tipMs - b.tipMs)
      .slice(0, MAX_NEAR_FORCE);

    for (const g of near) {
      try {
        const { game } = await fetchSoccerOddsNetSnapshot(g);
        if (game) {
          await writeSoccerOddsNetGame(game);
          nearForced += 1;
          if (board?.games) {
            const idx = board.games.findIndex((x) => x.eventId === g.eventId);
            if (idx >= 0) board.games[idx] = game;
          }
        }
      } catch (e) {
        nearErrors.push(`${g.eventId}: ${(e as Error).message}`);
      }
    }
    if (board && nearForced > 0) {
      board.fetchedAt = new Date().toISOString();
      await writeSoccerOddsNetBoard(board);
    }
  } catch (e) {
    nearErrors.push((e as Error).message);
  }

  const snap = await appendSoccerShadowSnapshots({
    leagueKeys: [...SOCCER_SHADOW_BATCH1],
  });

  return NextResponse.json({
    success: snap.errors.length === 0 && nearErrors.length === 0,
    now: new Date(now).toISOString(),
    nearForced,
    nearErrors,
    snap,
  });
}

export const GET = withRedisReadMetrics('soccer-shadow-snaps', handle);
