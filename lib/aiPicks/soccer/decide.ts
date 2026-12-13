/**
 * Soccer shadow posting rules: confirmed starter only, min EV, ≤2/match, ≤1/player.
 */

import type { AiCandidate } from '@/lib/aiPicks/candidates/types';
import { SOCCER_SHADOW_MIN_EV } from '@/lib/aiPicks/candidates/soccer';

export const SOCCER_SHADOW_MAX_PER_MATCH = 2;
export const SOCCER_SHADOW_MAX_PER_PLAYER = 1;

export type SoccerShadowPostedState = {
  byEvent: Map<string, number>;
  byPlayer: Map<string, number>;
  closedKeys: Set<string>;
};

export function soccerShadowPostedState(
  picks: Array<{ legs: Array<{ eventKey: string; player: string | null; market: string; side: string; line: number | null }> }>
): SoccerShadowPostedState {
  const byEvent = new Map<string, number>();
  const byPlayer = new Map<string, number>();
  const closedKeys = new Set<string>();
  for (const p of picks) {
    for (const l of p.legs) {
      byEvent.set(l.eventKey, (byEvent.get(l.eventKey) ?? 0) + 1);
      if (l.player) byPlayer.set(l.player.toLowerCase(), (byPlayer.get(l.player.toLowerCase()) ?? 0) + 1);
      closedKeys.add(`${l.eventKey}|${l.market}|${(l.player || '').toLowerCase()}|${l.side}|${l.line ?? ''}`);
    }
  }
  return { byEvent, byPlayer, closedKeys };
}

export function soccerShadowEligible(c: AiCandidate): boolean {
  if (c.sport !== 'soccer') return false;
  if (!c.singleEligible) return false;
  if (!c.context?.confirmedStarter) return false;
  if (c.ev < SOCCER_SHADOW_MIN_EV) return false;
  if (c.flags.some((f) => /pre-lineup|Listed out|Fewer than/i.test(f))) return false;
  return true;
}

/** Highest EV first; enforce caps. */
export function chooseSoccerShadow(
  candidates: AiCandidate[],
  state: SoccerShadowPostedState
): AiCandidate[] {
  const chosen: AiCandidate[] = [];
  const byEvent = new Map(state.byEvent);
  const byPlayer = new Map(state.byPlayer);
  const closed = new Set(state.closedKeys);

  for (const c of [...candidates].filter(soccerShadowEligible).sort((a, b) => b.ev - a.ev)) {
    const playerKey = (c.player || '').toLowerCase();
    const legKey = `${c.eventKey}|${c.market}|${playerKey}|${c.side}|${c.line ?? ''}`;
    if (closed.has(legKey) || closed.has(c.key)) continue;
    if ((byEvent.get(c.eventKey) ?? 0) >= SOCCER_SHADOW_MAX_PER_MATCH) continue;
    if (playerKey && (byPlayer.get(playerKey) ?? 0) >= SOCCER_SHADOW_MAX_PER_PLAYER) continue;
    chosen.push(c);
    byEvent.set(c.eventKey, (byEvent.get(c.eventKey) ?? 0) + 1);
    if (playerKey) byPlayer.set(playerKey, (byPlayer.get(playerKey) ?? 0) + 1);
    closed.add(legKey);
  }
  return chosen;
}

export function soccerShadowWriteUp(c: AiCandidate): string {
  const mins = c.context?.expectedMinutes;
  const mean = c.projection;
  const oneWay = c.context?.oneWay ? ' (one-way board)' : '';
  return [
    `Shadow model projects ${mean ?? '?'} ${c.market.replace(/_/g, ' ')} in ~${mins ?? '?'} minutes.`,
    `Model ${(Number(c.modelProb) * 100).toFixed(0)}% · market ${(Number(c.marketProb) * 100).toFixed(0)}% · blend ${(c.prob * 100).toFixed(0)}%${oneWay}.`,
    `EV ${(c.ev * 100).toFixed(1)}% at ${c.bestPrice} ${c.bestBook}. Confirmed starter only — not shown to members.`,
  ].join(' ');
}
