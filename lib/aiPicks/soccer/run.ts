/**
 * Soccer shots/SOT shadow arm: Batch-1 leagues, confirmed XI only, quote-log via ai_picks track.
 */

import { alternateBooks } from '@/lib/aiPicks/books';
import { buildSoccerShotCandidates } from '@/lib/aiPicks/candidates/soccer';
import type { AiCandidate } from '@/lib/aiPicks/candidates/types';
import { pickTitle } from '@/lib/aiPicks/format';
import { round } from '@/lib/aiPicks/model/math';
import {
  AI_SOCCER_SHADOW_POLICY,
  AI_SOCCER_SHADOW_TRACK,
  trackWatchKey,
} from '@/lib/aiPicks/params';
import {
  chooseSoccerShadow,
  soccerShadowPostedState,
  soccerShadowWriteUp,
} from '@/lib/aiPicks/soccer/decide';
import {
  SOCCER_SHADOW_BATCH1,
  type SoccerShadowLeagueKey,
  isSoccerShadowLeagueKey,
} from '@/lib/aiPicks/soccer/leagues';
import {
  claimTrackWatch,
  insertPick,
  listTrackPicksPostedSince,
  releaseWatch,
  type TrackWatchMeta,
} from '@/lib/aiPicks/server';
import { readSoccerOddsNetBoard } from '@/lib/soccer/oddsNetCache';
import { appendSoccerShadowSnapshots } from '@/lib/soccer/shadow/snapshots';

const RECENT_MS = 7 * 24 * 60 * 60 * 1000;

export type SoccerShadowRunSummary = {
  boardGames: number;
  leagueGames: number;
  candidates: number;
  eligible: number;
  posted: Array<{ id: string; title: string }>;
  skipped: string[];
  snapQuotes: number;
  errors: string[];
  leagues: string[];
};

function watchMeta(c: AiCandidate): TrackWatchMeta {
  return {
    sport: c.sport,
    event_key: c.eventKey,
    starts_at: c.startsAt,
    market: c.market,
    player: c.player,
    side: c.side,
    line: c.line,
    best_price: c.bestPrice,
    bookmaker: c.bestBook,
  };
}

export async function runSoccerShadowArm(opts: {
  nowMs?: number;
  leagueKeys?: readonly SoccerShadowLeagueKey[];
  dryRun?: boolean;
}): Promise<SoccerShadowRunSummary> {
  const nowMs = opts.nowMs ?? Date.now();
  const leagues = (opts.leagueKeys ?? SOCCER_SHADOW_BATCH1).filter(isSoccerShadowLeagueKey);
  const summary: SoccerShadowRunSummary = {
    boardGames: 0,
    leagueGames: 0,
    candidates: 0,
    eligible: 0,
    posted: [],
    skipped: [],
    snapQuotes: 0,
    errors: [],
    leagues: [...leagues],
  };

  try {
    const snap = await appendSoccerShadowSnapshots({ leagueKeys: [...leagues] });
    summary.snapQuotes = snap.quotes;
    if (snap.errors.length) summary.errors.push(...snap.errors.map((e) => `snap: ${e}`));
  } catch (e) {
    summary.errors.push(`snap: ${(e as Error).message}`);
  }

  const board = await readSoccerOddsNetBoard();
  summary.boardGames = board?.games?.length ?? 0;
  const games = (board?.games ?? []).filter((g) => leagues.includes(g.leagueKey as SoccerShadowLeagueKey));
  summary.leagueGames = games.length;
  if (!games.length) {
    summary.skipped.push('No Batch-1 soccer games on oddsnet board');
    return summary;
  }

  const all: AiCandidate[] = [];
  for (const game of games) {
    try {
      const built = await buildSoccerShotCandidates({
        game,
        leagueKey: game.leagueKey as SoccerShadowLeagueKey,
        nowMs,
      });
      all.push(...built.candidates);
      if (built.preLineup) summary.skipped.push(`${game.eventId}: ${built.preLineup} pre-lineup`);
    } catch (e) {
      summary.errors.push(`${game.eventId}: ${(e as Error).message}`);
    }
  }
  summary.candidates = all.length;

  const recent = await listTrackPicksPostedSince(AI_SOCCER_SHADOW_TRACK, new Date(nowMs - RECENT_MS).toISOString(), 500);
  const state = soccerShadowPostedState(recent);
  const chosen = chooseSoccerShadow(all, state);
  summary.eligible = chosen.length;

  if (opts.dryRun) {
    summary.skipped.push(`dryRun: would post ${chosen.length}`);
    return summary;
  }

  for (const c of chosen) {
    const watchKey = trackWatchKey(AI_SOCCER_SHADOW_TRACK, c.key);
    try {
      if (!(await claimTrackWatch(AI_SOCCER_SHADOW_TRACK, AI_SOCCER_SHADOW_POLICY, c.key, watchMeta(c)))) {
        summary.skipped.push(`claim failed ${c.key}`);
        continue;
      }
      const title = pickTitle([{ ...c, eventLabel: c.eventLabel }]);
      const id = await insertPick(
        {
          kind: 'single',
          sport: 'soccer',
          title,
          write_up: soccerShadowWriteUp(c),
          units: 0.5,
          price: round(c.bestPrice, 3),
          bookmaker: c.bestBook,
          model_prob: round(c.prob, 4),
          ev: round(c.ev, 4),
          first_starts_at: c.startsAt,
          model_version: AI_SOCCER_SHADOW_POLICY,
          track: AI_SOCCER_SHADOW_TRACK,
          context: {
            altBooks: alternateBooks([c.quotes], c.bestBook),
            legs: [{ quotes: c.quotes }],
            shadow: true,
            leagueKey: c.context?.leagueKey,
            confirmedStarter: true,
            boardFetchedAt: c.context?.boardFetchedAt,
          },
        },
        [
          {
            leg_index: 0,
            sport: 'soccer',
            event_key: c.eventKey,
            event_label: c.eventLabel,
            starts_at: c.startsAt,
            market: c.market,
            market_kind: c.marketKind,
            player: c.player,
            player_id: c.playerId,
            team: c.team,
            side: c.side,
            line: c.line,
            price: round(c.bestPrice, 3),
            bookmaker: c.bestBook,
            model_prob: c.modelProb,
          },
        ]
      );
      summary.posted.push({ id, title });
    } catch (e) {
      await releaseWatch(watchKey).catch(() => undefined);
      summary.errors.push(`post ${c.key}: ${(e as Error).message}`);
    }
  }

  return summary;
}

/** Exposed for probes / dry runs. */
export function soccerShadowScorecard(candidates: AiCandidate[]): { n: number; avgEv: number; confirmed: number } {
  const confirmed = candidates.filter((c) => c.context?.confirmedStarter);
  const avgEv = confirmed.length ? confirmed.reduce((s, c) => s + c.ev, 0) / confirmed.length : 0;
  return { n: candidates.length, avgEv: round(avgEv, 4), confirmed: confirmed.length };
}
