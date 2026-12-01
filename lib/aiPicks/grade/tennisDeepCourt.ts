/**
 * Free DeepCourt matchup search fallback for AI tennis grading.
 * Covers Challenger / ITF results ESPN does not carry; used after ESPN, before api-tennis.
 */

import { tennisNamesMatch } from '@/lib/tennis/oddsApi';
import type { TennisMatchRow } from '@/lib/tennis/types';
import type { AiPickLeg } from '@/lib/aiPicks/types';

type DeepCourtPlayer = {
  slug?: string;
  fullName?: string;
};

type DeepCourtLast = {
  matchDate?: string;
  tournament?: string;
  round?: string;
  score?: string;
  winnerSlug?: string;
};

type DeepCourtSearch = {
  matchup?: {
    a?: DeepCourtPlayer;
    b?: DeepCourtPlayer;
    last?: DeepCourtLast | null;
  };
};

const DATE_WINDOW_MS = 48 * 60 * 60 * 1000;

function emptyRow(
  partial: Partial<TennisMatchRow> &
    Pick<TennisMatchRow, 'matchId' | 'playerId' | 'playerName' | 'opponent' | 'score' | 'isWin' | 'tour'>
): TennisMatchRow {
  return {
    matchId: partial.matchId,
    tour: partial.tour,
    season: partial.season ?? new Date().getUTCFullYear(),
    tourneyId: partial.tourneyId ?? '',
    tourneyName: partial.tourneyName ?? '',
    tourneyLevel: partial.tourneyLevel ?? '',
    isGrandSlam: partial.isGrandSlam ?? false,
    surface: partial.surface ?? 'Hard',
    date: partial.date ?? null,
    tourneyDate: partial.tourneyDate ?? null,
    round: partial.round ?? '',
    score: partial.score,
    bestOf: partial.bestOf ?? 3,
    minutes: null,
    drawSize: null,
    playerId: partial.playerId,
    playerName: partial.playerName,
    opponentId: partial.opponentId ?? '',
    opponent: partial.opponent,
    opponentIoc: null,
    opponentRank: null,
    opponentRankPoints: null,
    playerRank: null,
    rankPoints: null,
    seed: null,
    entry: null,
    height: null,
    age: null,
    isWin: partial.isWin,
    result: partial.isWin ? 'W' : 'L',
    team: partial.playerName,
    teamCode: '',
    venue: null,
    isHome: true,
    moneyline: 0,
    gamesWon: partial.gamesWon ?? null,
    gamesLost: partial.gamesLost ?? null,
    totalGames:
      partial.gamesWon != null && partial.gamesLost != null ? partial.gamesWon + partial.gamesLost : null,
    spread: null,
    setsWon: partial.setsWon ?? null,
    setsLost: partial.setsLost ?? null,
    totalSets:
      partial.setsWon != null && partial.setsLost != null ? partial.setsWon + partial.setsLost : null,
    dominanceRatio: null,
    aces: null,
    opponentAces: null,
    totalAces: null,
    doubleFaults: null,
    servePoints: null,
    serveGames: null,
    firstServesIn: null,
    firstServesWon: null,
    secondServeAttempts: null,
    secondServesWon: null,
    firstServePct: null,
    firstServeWonPct: null,
    secondServeWonPct: null,
    servicePointsWonPct: null,
    breakPointsSaved: null,
    breakPointsFaced: null,
    breakPointsSavedPct: null,
    breakPointsConverted: null,
    breakPointsConvertedPct: null,
    returnPointsWon: null,
    returnPointsWonPct: null,
    pointsWon: null,
    servePointsWon: null,
    totalPoints: null,
    hand: null,
    opponentHand: null,
    ioc: null,
  };
}

/** DeepCourt last.score is winner-view; convert to player-first games/sets/score. */
function playerViewFromWinnerScore(
  winnerScore: string,
  isWin: boolean
): { score: string; gamesWon: number; gamesLost: number; setsWon: number; setsLost: number } {
  const parts: string[] = [];
  let gamesWon = 0;
  let gamesLost = 0;
  let setsWon = 0;
  let setsLost = 0;
  const retired = /\b(RET|RETIRED|ABD)\.?\b/i.test(winnerScore);
  const cleaned = winnerScore.replace(/\s+(RET|RETIRED|ABD)\.?\s*$/i, '').trim();
  for (const token of cleaned.split(/\s+/)) {
    const m = token.match(/^(\d+)-(\d+)(?:\((\d+)\))?$/);
    if (!m) continue;
    let pg = Number(m[1]);
    let og = Number(m[2]);
    const tb = m[3];
    if (!isWin) {
      const tmp = pg;
      pg = og;
      og = tmp;
    }
    gamesWon += pg;
    gamesLost += og;
    if (pg > og) setsWon += 1;
    else if (og > pg) setsLost += 1;
    parts.push(tb != null ? `${pg}-${og}(${tb})` : `${pg}-${og}`);
  }
  const score = retired && parts.length ? `${parts.join(' ')} RET` : parts.join(' ');
  return { score, gamesWon, gamesLost, setsWon, setsLost };
}

function withinDateWindow(matchDate: string | undefined, startsAt: string): boolean {
  if (!matchDate) return false;
  const tip = Date.parse(startsAt);
  const day = Date.parse(`${matchDate}T12:00:00Z`);
  if (!Number.isFinite(tip) || !Number.isFinite(day)) return false;
  return Math.abs(day - tip) <= DATE_WINDOW_MS;
}

function playerIsSide(playerName: string, side: DeepCourtPlayer | undefined): boolean {
  if (!side?.fullName) return false;
  return tennisNamesMatch(side.fullName, playerName);
}

async function searchMatchup(query: string): Promise<DeepCourtSearch | null> {
  const url = `https://www.deepcourt.ai/api/search?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'StatTrackr/1.0' },
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json().catch(() => null)) as DeepCourtSearch | null;
}

/** Build a synthetic log row for one pending tennis leg from DeepCourt, or null if not found/final. */
export async function tennisDeepCourtMatchRowForLeg(leg: AiPickLeg): Promise<TennisMatchRow | null> {
  const playerName = String(leg.player || '').trim();
  const opponentName = String(leg.team || '').trim();
  if (!playerName || !opponentName || !leg.playerId) return null;

  const queries = [`${playerName} vs ${opponentName}`, `${playerName} ${opponentName}`];
  for (const q of queries) {
    const data = await searchMatchup(q);
    const mu = data?.matchup;
    const last = mu?.last;
    if (!mu || !last?.score || !last.winnerSlug) continue;
    if (!withinDateWindow(last.matchDate, leg.startsAt)) continue;

    const playerIsA = playerIsSide(playerName, mu.a) && playerIsSide(opponentName, mu.b);
    const playerIsB = playerIsSide(playerName, mu.b) && playerIsSide(opponentName, mu.a);
    if (!playerIsA && !playerIsB) continue;

    const playerSide = playerIsA ? mu.a! : mu.b!;
    const isWin = String(last.winnerSlug) === String(playerSide.slug || '');
    const scored = playerViewFromWinnerScore(String(last.score), isWin);
    if (scored.gamesWon + scored.gamesLost <= 0) continue;

    const tourney = String(last.tournament || '');
    const tour = /\bCH\b|challenger/i.test(tourney) ? 'ATP' : /\bWTA\b|125/i.test(tourney) ? 'WTA' : 'ATP';

    return emptyRow({
      matchId: `${leg.eventKey}-${leg.playerId}`,
      tour,
      tourneyName: tourney,
      tourneyLevel: /\bCH\b|challenger/i.test(tourney) ? 'C' : '',
      round: String(last.round || ''),
      date: last.matchDate ?? String(leg.startsAt).slice(0, 10),
      playerId: leg.playerId,
      playerName,
      opponent: opponentName,
      score: scored.score,
      isWin,
      gamesWon: scored.gamesWon,
      gamesLost: scored.gamesLost,
      setsWon: scored.setsWon,
      setsLost: scored.setsLost,
    });
  }
  return null;
}

/** Fill missing finished matches for pending tennis legs from DeepCourt (no api-tennis quota). */
export async function fillTennisLogsFromDeepCourt(
  legs: AiPickLeg[],
  logs: Map<string, TennisMatchRow[]>,
  findRow: (leg: AiPickLeg, rows: TennisMatchRow[]) => TennisMatchRow | null
): Promise<number> {
  let added = 0;
  const missing = legs.filter(
    (leg) => leg.sport === 'tennis' && leg.playerId && !findRow(leg, logs.get(leg.playerId) ?? [])
  );
  for (const leg of missing) {
    const row = await tennisDeepCourtMatchRowForLeg(leg).catch((e) => {
      console.warn('[ai-picks grade] deepcourt tennis lookup failed', leg.eventKey, e);
      return null;
    });
    if (!row || !leg.playerId) continue;
    const list = logs.get(leg.playerId) ?? [];
    list.push(row);
    logs.set(leg.playerId, list);
    added += 1;
  }
  return added;
}
