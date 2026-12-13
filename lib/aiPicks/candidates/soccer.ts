/**
 * Soccer shots/SOT candidates: NegBin model × market fair blend (NBA-shaped).
 */

import { bettableQuote, candidateKey, eligibility, type AiCandidate, type CandidateQuote } from '@/lib/aiPicks/candidates/types';
import { blend, sideWin } from '@/lib/aiPicks/candidates/nbl';
import { isSharpBook, sharpFair } from '@/lib/aiPicks/candidates/sharp';
import {
  clamp,
  countSideProbs,
  fairOneWay,
  fairTwoWay,
  coherentPair,
  median,
  round,
  type SideProbs,
} from '@/lib/aiPicks/model/math';
import { projectSoccerShots, soccerShotSideProbs } from '@/lib/aiPicks/model/soccerShots';
import { SOCCER_SHOT_MARKETS, type SoccerShotMarket, type SoccerShadowLeagueKey } from '@/lib/aiPicks/soccer/leagues';
import { oddsStringToDecimal } from '@/lib/currencyUtils';
import { readSoccerAfPlayerLogs, readSoccerAfRoster } from '@/lib/soccer/clubCache';
import { soccerClubLeagueByKey, currentSoccerClubSeasonYear } from '@/lib/soccer/clubLeagues';
import { normalizeSoccerOddsPlayerName } from '@/lib/soccer/oddsApiNet';
import type { SoccerOddsNetGame } from '@/lib/soccer/oddsApiNet';
import { isConfirmedStarter, readSoccerUpcomingXi } from '@/lib/soccer/upcomingLineups';
import { soccerTeamsMatch } from '@/lib/soccer/teamNameMatch';

export const SOCCER_SHADOW_MODEL_WEIGHT = 0.55;
export const SOCCER_ONE_WAY_MARGIN_POWER = 1.12;
/** Min blended EV vs bettable AU price after one-way conservatism. */
export const SOCCER_SHADOW_MIN_EV = 0.04;

type LineRow = {
  book: string;
  line: number;
  kind: 'ou' | 'milestone';
  over: number | null;
  under: number | null;
};

function linesForPlayer(game: SoccerOddsNetGame, player: string, market: SoccerShotMarket): LineRow[] {
  const want = normalizeSoccerOddsPlayerName(player);
  const out: LineRow[] = [];
  for (const [book, players] of Object.entries(game.playerProps || {})) {
    const name =
      Object.keys(players || {}).find((p) => normalizeSoccerOddsPlayerName(p) === want) ||
      Object.keys(players || {}).find((p) => {
        const a = normalizeSoccerOddsPlayerName(p).split(' ');
        const b = want.split(' ');
        return a[a.length - 1] === b[b.length - 1] && a[a.length - 1]!.length >= 4;
      });
    if (!name) continue;
    for (const e of players![name]?.[market] ?? []) {
      const line = Number(e.line);
      if (!Number.isFinite(line)) continue;
      const over = oddsStringToDecimal(e.over);
      const under = e.milestone ? null : oddsStringToDecimal(e.under);
      out.push({
        book,
        line: e.milestone ? line : line,
        kind: e.milestone ? 'milestone' : 'ou',
        over,
        under,
      });
    }
  }
  return out;
}

function bookOvers(rows: LineRow[], line: number): Array<{ book: string; p: number }> {
  return rows
    .filter((r) => r.kind === 'ou' && r.line === line && r.over && r.under && coherentPair(r.over, r.under))
    .map((r) => ({ book: r.book, p: fairTwoWay(r.over!, r.under!)![0]! }))
    .filter((f) => f.p != null);
}

function marketAt(rows: LineRow[], line: number, kind: 'ou' | 'milestone', side: 'over' | 'under'): SideProbs | null {
  if (kind === 'milestone' || !bookOvers(rows, line).length) {
    const quotes = rows
      .filter((r) => r.line === line && (r.kind === kind || (kind === 'ou' && r.kind === 'milestone')))
      .map((r) => (side === 'over' ? r.over : r.under))
      .filter((p): p is number => p != null && p > 1);
    const fair = median(quotes.map((p) => fairOneWay(p, SOCCER_ONE_WAY_MARGIN_POWER) ?? NaN));
    if (fair == null) return null;
    return side === 'over' ? { over: fair, under: 1 - fair, push: 0 } : { over: 1 - fair, under: fair, push: 0 };
  }
  const fairs = bookOvers(rows, line);
  const sharp = sharpFair(fairs);
  const pOver = sharp ?? median(fairs.map((f) => f.p));
  if (pOver == null) return null;
  const fitted = countSideProbs(line, line * 1.35, line); // push band only
  return { over: pOver * (1 - fitted.push), under: (1 - pOver) * (1 - fitted.push), push: fitted.push };
}

function matchRosterPlayer(
  roster: Awaited<ReturnType<typeof readSoccerAfRoster>>,
  playerName: string,
  homeTeam: string,
  awayTeam: string
): { playerId: string; name: string; teamName: string } | null {
  if (!roster?.players?.length) return null;
  const want = normalizeSoccerOddsPlayerName(playerName);
  const pool = roster.players.filter(
    (p) => soccerTeamsMatch(p.teamName, homeTeam) || soccerTeamsMatch(p.teamName, awayTeam)
  );
  const exact = pool.find((p) => normalizeSoccerOddsPlayerName(p.name) === want);
  if (exact) return { playerId: exact.playerId, name: exact.name, teamName: exact.teamName };
  const wantLast = want.split(' ').filter(Boolean).pop() || '';
  if (wantLast.length < 4) return null;
  const lastHits = pool.filter((p) => {
    const parts = normalizeSoccerOddsPlayerName(p.name).split(' ').filter(Boolean);
    return parts[parts.length - 1] === wantLast;
  });
  if (lastHits.length === 1) {
    const p = lastHits[0]!;
    return { playerId: p.playerId, name: p.name, teamName: p.teamName };
  }
  return null;
}

export type SoccerCandidateBuild = {
  candidates: AiCandidate[];
  unmatched: number;
  noLogs: number;
  noProj: number;
  preLineup: number;
  confirmed: number;
};

/**
 * Build shadow candidates for one oddsnet game (Batch league already filtered by caller).
 */
export async function buildSoccerShotCandidates(opts: {
  game: SoccerOddsNetGame;
  leagueKey: SoccerShadowLeagueKey;
  nowMs?: number;
  modelWeight?: number;
}): Promise<SoccerCandidateBuild> {
  const nowMs = opts.nowMs ?? Date.now();
  const w = opts.modelWeight ?? SOCCER_SHADOW_MODEL_WEIGHT;
  const out: SoccerCandidateBuild = {
    candidates: [],
    unmatched: 0,
    noLogs: 0,
    noProj: 0,
    preLineup: 0,
    confirmed: 0,
  };
  const league = soccerClubLeagueByKey(opts.leagueKey);
  if (!league) return out;
  const season = currentSoccerClubSeasonYear();
  const roster = await readSoccerAfRoster(league.leagueId, season);
  const tipMs = opts.game.tipMs || Date.parse(opts.game.commenceTime);
  // AF fixture id is not the oddsnet event id — XI keyed by AF id when we have next-game link.
  // Shadow gate uses upcoming XI when fixture id was stored under a probe; otherwise pre-lineup.
  let xiFixtureId: number | null = null;
  const afId = Number(opts.game.eventId);
  if (Number.isFinite(afId) && afId > 0 && String(afId) === opts.game.eventId) xiFixtureId = afId;

  // Only players with shot / SOT prices (not every prop name on the board).
  const playerNames = new Set<string>();
  for (const players of Object.values(opts.game.playerProps || {})) {
    for (const [name, stats] of Object.entries(players || {})) {
      if ((stats?.total_shots?.length ?? 0) > 0 || (stats?.shots_on_target?.length ?? 0) > 0) {
        playerNames.add(name);
      }
    }
  }

  const names = [...playerNames].slice(0, 40);
  for (const playerName of names) {
    const matched = matchRosterPlayer(roster, playerName, opts.game.homeTeam, opts.game.awayTeam);
    if (!matched) {
      out.unmatched += 1;
      continue;
    }
    const logs = await readSoccerAfPlayerLogs(matched.playerId);
    if (!logs?.games?.length) {
      out.noLogs += 1;
      continue;
    }
    // Only games strictly before tip.
    const prior = logs.games.filter((g) => g.kickoffUnix * 1000 < tipMs - 60_000);

    let confirmed = false;
    if (xiFixtureId != null) {
      const xi = await readSoccerUpcomingXi(xiFixtureId);
      confirmed = isConfirmedStarter(xi, matched.playerId);
    }
    if (confirmed) out.confirmed += 1;
    else out.preLineup += 1;

    for (const market of SOCCER_SHOT_MARKETS) {
      const rows = linesForPlayer(opts.game, playerName, market);
      if (!rows.length) continue;
      const proj = projectSoccerShots(prior, market);
      if (!proj) {
        out.noProj += 1;
        continue;
      }
      const model = soccerShotSideProbs(proj, rows[0]!.line);

      const selections = new Map<string, { line: number; kind: 'ou' | 'milestone'; side: 'over' | 'under'; quotes: CandidateQuote[] }>();
      for (const r of rows) {
        const add = (side: 'over' | 'under', price: number | null) => {
          if (price == null || !(price > 1)) return;
          if (r.kind === 'milestone' && side === 'under') return;
          const key = `${r.kind}|${r.line}|${side}`;
          const sel = selections.get(key) ?? { line: r.line, kind: r.kind, side, quotes: [] };
          sel.quotes.push(r.kind === 'milestone' ? { book: r.book, price, milestone: true } : { book: r.book, price });
          selections.set(key, sel);
        };
        add('over', r.over);
        add('under', r.under);
      }

      for (const sel of selections.values()) {
        const bet = bettableQuote(sel.quotes);
        if (!bet) continue;
        const marketProbs = marketAt(rows, sel.line, sel.kind, sel.side);
        if (!marketProbs) continue;
        const modelAtLine = soccerShotSideProbs(proj, sel.line);
        const mixed = blend(modelAtLine, marketProbs, w);
        const win = sideWin(mixed, sel.side);
        const push = mixed.push;
        const ev = win * (bet.best.price - 1) - (1 - win - push);
        const elig = eligibility(bet.best.price, sel.kind === 'milestone' ? 'milestone' : 'main', false, {
          maxPriceSingle: 4.5,
          maxPriceLeg: 4.5,
        });
        const flags = [...bet.flags];
        if (!confirmed) flags.push('pre-lineup');
        if (sel.kind === 'milestone' || !bookOvers(rows, sel.line).length) flags.push('one-way market');
        if (isSharpBook(bet.best.book)) flags.push('posted at sharp book');

        const c: AiCandidate = {
          key: candidateKey({
            sport: 'soccer',
            eventKey: opts.game.eventId,
            market,
            player: matched.name,
            team: matched.teamName,
            side: sel.side,
            line: sel.line,
          }),
          sport: 'soccer' as AiCandidate['sport'],
          eventKey: opts.game.eventId,
          eventLabel: `${opts.game.awayTeam} @ ${opts.game.homeTeam}`,
          startsAt: opts.game.commenceTime,
          market,
          marketKind: sel.kind === 'milestone' ? 'milestone' : 'main',
          player: matched.name,
          playerId: matched.playerId,
          team: matched.teamName,
          side: sel.side,
          line: sel.line,
          bestPrice: bet.best.price,
          bestBook: bet.best.book,
          quotes: bet.quotes,
          modelProb: round(sideWin(modelAtLine, sel.side)),
          marketProb: round(sideWin(marketProbs, sel.side)),
          prob: round(clamp(win, 0.01, 0.99)),
          pushProb: round(push),
          ev: round(ev, 4),
          projection: round(proj.mean, 3),
          support: [],
          supportScore: null,
          singleEligible: elig.singleEligible && confirmed && ev >= SOCCER_SHADOW_MIN_EV,
          multiEligible: false,
          flags,
          context: {
            leagueKey: opts.leagueKey,
            leagueId: league.leagueId,
            confirmedStarter: confirmed,
            expectedMinutes: proj.expectedMinutes,
            per90: proj.per90,
            sotAccuracy: proj.sotAccuracy,
            boardFetchedAt: opts.game.fetchedAt,
            oneWay: sel.kind === 'milestone' || !bookOvers(rows, sel.line).length,
            modelMean: proj.mean,
            tipMs,
            nowMs,
          },
        };
        out.candidates.push(c);
      }
    }
  }

  out.candidates.sort((a, b) => b.ev - a.ev);
  return out;
}
