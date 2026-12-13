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
import {
  isConfirmedStarter,
  resolveUpcomingXiForOddsGame,
  type SoccerUpcomingXiCache,
} from '@/lib/soccer/upcomingLineups';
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

type MatchedPlayer = { playerId: string; name: string; teamName: string };

function namesLooselyEqual(a: string, b: string): boolean {
  const x = normalizeSoccerOddsPlayerName(a);
  const y = normalizeSoccerOddsPlayerName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const xp = x.split(' ').filter(Boolean);
  const yp = y.split(' ').filter(Boolean);
  const xl = xp[xp.length - 1] || '';
  const yl = yp[yp.length - 1] || '';
  // "Reinildo" ↔ "Reinildo Mandava"; "J Grealish" ↔ "Jack Grealish"
  if (xp.length === 1 && yp.length >= 1 && (yp[0] === x || yl === x) && x.length >= 5) return true;
  if (yp.length === 1 && xp.length >= 1 && (xp[0] === y || xl === y) && y.length >= 5) return true;
  if (xl.length >= 4 && xl === yl) {
    if (xp.length === 1 || yp.length === 1) return true;
    const xi = xp[0]?.[0];
    const yi = yp[0]?.[0];
    if (xi && yi && xi === yi) return true;
  }
  return false;
}

function pickUnique<T>(hits: T[]): T | null {
  return hits.length === 1 ? hits[0]! : null;
}

/** Prefer confirmed XI ids (ignores stale roster club), then roster on fixture teams, then league-wide unique. */
function matchOddsPlayer(opts: {
  playerName: string;
  homeTeam: string;
  awayTeam: string;
  roster: Awaited<ReturnType<typeof readSoccerAfRoster>>;
  xi: SoccerUpcomingXiCache | null;
}): MatchedPlayer | null {
  const want = opts.playerName;
  if (opts.xi?.confirmed) {
    const starters = [
      ...(opts.xi.home?.starters ?? []).map((p) => ({
        ...p,
        teamName: opts.xi!.home?.teamName || opts.homeTeam,
      })),
      ...(opts.xi.away?.starters ?? []).map((p) => ({
        ...p,
        teamName: opts.xi!.away?.teamName || opts.awayTeam,
      })),
    ];
    const xiHits = starters.filter((p) => namesLooselyEqual(p.name, want));
    const xiHit = pickUnique(xiHits);
    if (xiHit) return { playerId: xiHit.playerId, name: xiHit.name, teamName: xiHit.teamName };
  }

  if (!opts.roster?.players?.length) return null;
  const teamPool = opts.roster.players.filter(
    (p) => soccerTeamsMatch(p.teamName, opts.homeTeam) || soccerTeamsMatch(p.teamName, opts.awayTeam)
  );
  const inTeam = pickUnique(teamPool.filter((p) => namesLooselyEqual(p.name, want)));
  if (inTeam) return { playerId: inTeam.playerId, name: inTeam.name, teamName: inTeam.teamName };

  // Stale club on roster (loan/transfer): unique league-wide name still OK.
  const leagueHit = pickUnique(opts.roster.players.filter((p) => namesLooselyEqual(p.name, want)));
  if (leagueHit) return { playerId: leagueHit.playerId, name: leagueHit.name, teamName: leagueHit.teamName };
  return null;
}

export type SoccerCandidateBuild = {
  candidates: AiCandidate[];
  oddsPlayers: number;
  unmatched: number;
  unmatchedNames: string[];
  noLogs: number;
  noProj: number;
  preLineup: number;
  confirmed: number;
  startersOnXi: number;
  startersMatched: number;
  startersUnmatched: string[];
  priced: number;
  passedEdge: number;
  xiFixtureId: number | null;
  xiVia: string | null;
  xiConfirmed: boolean;
  xiConfirmedAt: string | null;
  minutesBeforeKo: number | null;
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
    oddsPlayers: 0,
    unmatched: 0,
    unmatchedNames: [],
    noLogs: 0,
    noProj: 0,
    preLineup: 0,
    confirmed: 0,
    startersOnXi: 0,
    startersMatched: 0,
    startersUnmatched: [],
    priced: 0,
    passedEdge: 0,
    xiFixtureId: null,
    xiVia: null,
    xiConfirmed: false,
    xiConfirmedAt: null,
    minutesBeforeKo: null,
  };
  const league = soccerClubLeagueByKey(opts.leagueKey);
  if (!league) return out;
  const season = currentSoccerClubSeasonYear();
  const roster = await readSoccerAfRoster(league.leagueId, season);
  const tipMs = opts.game.tipMs || Date.parse(opts.game.commenceTime);

  // Oddsnet event ids ≠ AF fixture ids — resolve via teams + tip (match index / next-game).
  const resolved = await resolveUpcomingXiForOddsGame({
    leagueKey: opts.leagueKey,
    leagueId: league.leagueId,
    homeTeam: opts.game.homeTeam,
    awayTeam: opts.game.awayTeam,
    tipMs,
    season,
  });
  const xi = resolved?.xi ?? null;
  out.xiFixtureId = resolved?.fixtureId ?? null;
  out.xiVia = resolved?.via ?? null;
  out.xiConfirmed = Boolean(xi?.confirmed);
  out.xiConfirmedAt = xi?.confirmedAt ?? null;
  if (xi?.confirmedAt && tipMs) {
    out.minutesBeforeKo = Math.round((tipMs - Date.parse(xi.confirmedAt)) / 60_000);
  }

  const starterIds = new Set<string>();
  if (xi?.confirmed) {
    for (const p of [...(xi.home?.starters ?? []), ...(xi.away?.starters ?? [])]) {
      starterIds.add(p.playerId);
    }
    out.startersOnXi = starterIds.size;
  }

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
  out.oddsPlayers = names.length;
  const matchedStarterIds = new Set<string>();

  for (const playerName of names) {
    const matched = matchOddsPlayer({
      playerName,
      homeTeam: opts.game.homeTeam,
      awayTeam: opts.game.awayTeam,
      roster,
      xi,
    });
    if (!matched) {
      out.unmatched += 1;
      if (out.unmatchedNames.length < 12) out.unmatchedNames.push(playerName);
      continue;
    }
    const logs = await readSoccerAfPlayerLogs(matched.playerId);
    if (!logs?.games?.length) {
      out.noLogs += 1;
      continue;
    }
    // Only games strictly before tip.
    const prior = logs.games.filter((g) => g.kickoffUnix * 1000 < tipMs - 60_000);

    const confirmed = isConfirmedStarter(xi, matched.playerId);
    if (confirmed) {
      out.confirmed += 1;
      matchedStarterIds.add(matched.playerId);
    } else {
      out.preLineup += 1;
    }

    for (const market of SOCCER_SHOT_MARKETS) {
      const rows = linesForPlayer(opts.game, playerName, market);
      if (!rows.length) continue;
      const proj = projectSoccerShots(prior, market);
      if (!proj) {
        out.noProj += 1;
        continue;
      }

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
        out.priced += 1;
        const modelAtLine = soccerShotSideProbs(proj, sel.line);
        const mixed = blend(modelAtLine, marketProbs, w);
        const win = sideWin(mixed, sel.side);
        const push = mixed.push;
        const ev = win * (bet.best.price - 1) - (1 - win - push);
        if (ev >= SOCCER_SHADOW_MIN_EV) out.passedEdge += 1;
        const elig = eligibility(bet.best.price, sel.kind === 'milestone' ? 'milestone' : 'main', false, {
          maxPriceSingle: 4.5,
          maxPriceLeg: 4.5,
        });
        const flags = [...bet.flags];
        if (!out.xiFixtureId) flags.push('xi-unresolved');
        else if (!confirmed) flags.push('pre-lineup');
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
            afFixtureId: out.xiFixtureId,
            confirmedStarter: confirmed,
            expectedMinutes: proj.expectedMinutes,
            per90: proj.per90,
            sotAccuracy: proj.sotAccuracy,
            boardFetchedAt: opts.game.fetchedAt,
            oneWay: sel.kind === 'milestone' || !bookOvers(rows, sel.line).length,
            modelMean: proj.mean,
            tipMs,
            nowMs,
            xiConfirmedAt: out.xiConfirmedAt,
            minutesBeforeKo: out.minutesBeforeKo,
          },
        };
        out.candidates.push(c);
      }
    }
  }

  out.startersMatched = matchedStarterIds.size;
  if (xi?.confirmed) {
    for (const p of [...(xi.home?.starters ?? []), ...(xi.away?.starters ?? [])]) {
      if (matchedStarterIds.has(p.playerId)) continue;
      const want = normalizeSoccerOddsPlayerName(p.name);
      const onBoard = names.some((n) => {
        const a = normalizeSoccerOddsPlayerName(n);
        if (a === want) return true;
        const al = a.split(' ').pop() || '';
        const bl = want.split(' ').pop() || '';
        return al.length >= 4 && al === bl;
      });
      const reason = onBoard ? 'on board, AF id not confirmed-starter-matched' : 'no shots/SOT price';
      if (out.startersUnmatched.length < 16) out.startersUnmatched.push(`${p.name} (${reason})`);
    }
  }

  out.candidates.sort((a, b) => b.ev - a.ev);
  return out;
}
