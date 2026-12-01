/**
 * Free ESPN tennis scoreboard fallback for AI pick grading.
 * Used when Redis player logs / api-tennis refresh don't have the finished match yet.
 */

import { tennisNamesMatch } from '@/lib/tennis/oddsApi';
import type { TennisMatchRow } from '@/lib/tennis/types';
import type { AiPickLeg } from '@/lib/aiPicks/types';

type EspnCompetitor = {
  winner?: boolean;
  athlete?: { displayName?: string };
  roster?: { displayName?: string };
  linescores?: Array<{ value?: number; tiebreak?: number; winner?: boolean }>;
};

type EspnCompetition = {
  date?: string;
  status?: { type?: { completed?: boolean; description?: string; name?: string; state?: string } };
  notes?: Array<{ text?: string; type?: string }>;
  competitors?: EspnCompetitor[];
};

type EspnScoreboard = {
  events?: Array<{
    name?: string;
    groupings?: Array<{
      grouping?: { displayName?: string; slug?: string };
      competitions?: EspnCompetition[];
    }>;
  }>;
};

/** `all` covers the same tour slate in one board; keep atp/wta as fallbacks if `all` is empty. */
const LEAGUES = ['all', 'wta', 'atp'] as const;

function ymdUtc(iso: string): string | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

function competitorName(c: EspnCompetitor): string {
  return String(c.athlete?.displayName || c.roster?.displayName || '').trim();
}

function isSingles(groupSlug: string | undefined, names: string[]): boolean {
  const slug = String(groupSlug || '').toLowerCase();
  if (slug.includes('double')) return false;
  if (names.some((n) => n.includes('/'))) return false;
  return names.length === 2 && names.every(Boolean);
}

function isFinal(comp: EspnCompetition): boolean {
  const t = comp.status?.type;
  if (t?.completed) return true;
  const desc = String(t?.description || t?.name || '').toLowerCase();
  return desc.includes('final') || desc.includes('retired') || desc.includes('walkover');
}

function isRetired(comp: EspnCompetition): boolean {
  const desc = String(comp.status?.type?.description || comp.status?.type?.name || '').toLowerCase();
  const note = String(comp.notes?.[0]?.text || '').toLowerCase();
  return desc.includes('retired') || note.includes(' ret') || /\bret\b/.test(note);
}

function isWalkover(comp: EspnCompetition): boolean {
  const desc = String(comp.status?.type?.description || '').toLowerCase();
  const note = String(comp.notes?.[0]?.text || '').toLowerCase();
  return desc.includes('walkover') || note.includes('walkover') || /\bw\/o\b/.test(note);
}

function scoreFromLines(player: EspnCompetitor, opponent: EspnCompetitor, retired: boolean): {
  score: string;
  gamesWon: number;
  gamesLost: number;
  setsWon: number;
  setsLost: number;
} {
  const a = player.linescores || [];
  const b = opponent.linescores || [];
  const n = Math.max(a.length, b.length);
  let gamesWon = 0;
  let gamesLost = 0;
  let setsWon = 0;
  let setsLost = 0;
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const pg = Number(a[i]?.value);
    const og = Number(b[i]?.value);
    if (!Number.isFinite(pg) || !Number.isFinite(og)) continue;
    gamesWon += pg;
    gamesLost += og;
    if (pg === 0 && og === 0) continue;
    if (pg > og) setsWon += 1;
    else if (og > pg) setsLost += 1;
    const tb = a[i]?.tiebreak ?? b[i]?.tiebreak;
    parts.push(tb != null ? `${pg}-${og}(${tb})` : `${pg}-${og}`);
  }
  const score = retired && parts.length ? `${parts.join(' ')} RET` : parts.join(' ');
  return { score, gamesWon, gamesLost, setsWon, setsLost };
}

function emptyRow(partial: Partial<TennisMatchRow> & Pick<TennisMatchRow, 'matchId' | 'playerId' | 'playerName' | 'opponent' | 'score' | 'isWin' | 'tour'>): TennisMatchRow {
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

async function fetchScoreboard(league: (typeof LEAGUES)[number], dates: string): Promise<EspnScoreboard | null> {
  const url = `https://site.api.espn.com/apis/site/v2/sports/tennis/${league}/scoreboard?dates=${dates}`;
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  }).catch(() => null);
  if (!res?.ok) return null;
  return (await res.json().catch(() => null)) as EspnScoreboard | null;
}

function matchCompetition(
  board: EspnScoreboard,
  playerName: string,
  opponentName: string
): { comp: EspnCompetition; tourney: string } | null {
  for (const ev of board.events || []) {
    for (const g of ev.groupings || []) {
      for (const comp of g.competitions || []) {
        if (!isFinal(comp) || isWalkover(comp)) continue;
        const comps = comp.competitors || [];
        const names = comps.map(competitorName);
        if (!isSingles(g.grouping?.slug, names)) continue;
        const [a, b] = comps;
        if (!a || !b) continue;
        const aName = competitorName(a);
        const bName = competitorName(b);
        const playerIsA =
          tennisNamesMatch(aName, playerName) && tennisNamesMatch(bName, opponentName);
        const playerIsB =
          tennisNamesMatch(bName, playerName) && tennisNamesMatch(aName, opponentName);
        if (!playerIsA && !playerIsB) continue;
        return { comp, tourney: String(ev.name || '') };
      }
    }
  }
  return null;
}

/** Build a synthetic log row for one pending tennis leg from ESPN, or null if not final yet. */
export async function tennisEspnMatchRowForLeg(leg: AiPickLeg): Promise<TennisMatchRow | null> {
  const playerName = String(leg.player || '').trim();
  const opponentName = String(leg.team || '').trim();
  if (!playerName || !opponentName || !leg.playerId) return null;

  const center = ymdUtc(leg.startsAt);
  if (!center) return null;
  const startMs = Date.parse(leg.startsAt);
  const dates = new Set<string>([center]);
  // ESPN dates are local-ish; pull neighbouring UTC days around tip.
  for (const offset of [-1, 1]) {
    const d = new Date(startMs + offset * 24 * 60 * 60 * 1000);
    dates.add(
      `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`
    );
  }

  for (const date of dates) {
    for (const league of LEAGUES) {
      const board = await fetchScoreboard(league, date);
      if (!board) continue;
      const hit = matchCompetition(board, playerName, opponentName);
      if (!hit) continue;
      const comps = hit.comp.competitors || [];
      const a = comps[0]!;
      const b = comps[1]!;
      const aName = competitorName(a);
      const playerComp = tennisNamesMatch(aName, playerName) ? a : b;
      const oppComp = playerComp === a ? b : a;
      const retired = isRetired(hit.comp);
      const scored = scoreFromLines(playerComp, oppComp, retired);
      if (scored.gamesWon + scored.gamesLost <= 0 && !retired) continue;
      const won =
        playerComp.winner === true ||
        (playerComp.winner !== false && scored.setsWon > scored.setsLost);
      return emptyRow({
        matchId: `${leg.eventKey}-${leg.playerId}`,
        tour: league === 'wta' || /wta/i.test(hit.tourney) ? 'WTA' : 'ATP',
        tourneyName: hit.tourney,
        date: String(leg.startsAt).slice(0, 10),
        playerId: leg.playerId,
        playerName,
        opponent: opponentName,
        score: scored.score || String(hit.comp.notes?.[0]?.text || ''),
        isWin: won,
        gamesWon: scored.gamesWon,
        gamesLost: scored.gamesLost,
        setsWon: scored.setsWon,
        setsLost: scored.setsLost,
      });
    }
  }
  return null;
}

/** Fill missing finished matches for pending tennis legs from ESPN (no api-tennis quota). */
export async function fillTennisLogsFromEspn(
  legs: AiPickLeg[],
  logs: Map<string, TennisMatchRow[]>,
  findRow: (leg: AiPickLeg, rows: TennisMatchRow[]) => TennisMatchRow | null
): Promise<number> {
  let added = 0;
  const missing = legs.filter((leg) => leg.sport === 'tennis' && leg.playerId && !findRow(leg, logs.get(leg.playerId) ?? []));
  for (const leg of missing) {
    const row = await tennisEspnMatchRowForLeg(leg).catch((e) => {
      console.warn('[ai-picks grade] espn tennis lookup failed', leg.eventKey, e);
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
