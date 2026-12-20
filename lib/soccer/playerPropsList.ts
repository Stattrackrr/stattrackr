/**
 * Soccer props-page list — NBA 1:1 pattern:
 * odds-api.net board + AF player logs + Defense-tab DVP ranks.
 * Users read the cached list only; oddsnet cron rebuilds it.
 */

import type { CombinedAflGame, CombinedPlayerProp } from '@/lib/combinedPropsSnapshotTypes';
import { applyLiveAflPropsCutoff, isAflCommenceTimePropsEligible } from '@/lib/combinedPropsSnapshotTypes';
import { calculateImpliedProbabilities } from '@/lib/impliedProbability';
import { getBookmakerRegion, rankPropsBookmakerLines } from '@/lib/bookmakers';
import { oddsStringToDecimal } from '@/lib/currencyUtils';
import {
  nbaBookLines,
  nbaFilterMilestoneLinesForPropsPage,
  nbaPreferOuLines,
  parseNbaOddsLine,
  type NbaBookRow,
  type NbaPropLine,
} from '@/lib/nba/dash/oddsTypes';
import { buildAfTeamHref } from '@/lib/soccer/clubIds';
import {
  currentSoccerClubSeasonYear,
  soccerAllWarmDomestics,
  soccerClubChartHistoryYears,
  soccerClubLeagueById,
  soccerCupByKey,
  soccerLeagueLogoUrl,
} from '@/lib/soccer/clubLeagues';
import {
  bothTeamsHaveDomesticCoverage,
  getSoccerDomesticTeamIndex,
  resolveDomesticLeagueIdForTeam,
} from '@/lib/soccer/clubDomesticResolve';
import { readSoccerAfPlayerLogsMany, readSoccerAfRosters, readSoccerAfTeamsMany } from '@/lib/soccer/clubCache';
import { preferFullSoccerPlayerName } from '@/lib/soccer/playerDisplayName';
import type { SoccerAfPlayerGameLog, SoccerAfRosterPlayer } from '@/lib/soccer/clubTypes';
import {
  isSoccerOddsNetCupLeagueKey,
  normalizeSoccerOddsPlayerName,
  normalizeSoccerOddsTeamKey,
  soccerPlayerPropsByStat,
  type SoccerOddsNetGame,
} from '@/lib/soccer/oddsApiNet';
import { readSoccerOddsNetBoard } from '@/lib/soccer/oddsNetCache';
import {
  buildSoccerPropDvpIndex,
  resolveSoccerLeagueId,
  type SoccerPropDvpIndex,
} from '@/lib/soccer/playerPropsDvp';
import {
  SOCCER_LIST_SCHEMA,
  readSoccerPlayerPropsListCache,
  writeSoccerPlayerPropsListCache,
  type SoccerListCachePayload,
} from '@/lib/soccer/playerPropsListCache';
import {
  resolveSoccerTeamIdByName,
  soccerTeamsMatch,
} from '@/lib/soccer/teamNameMatch';

export const SOCCER_USER_NO_ODDS = 'No odds available. Come back later.';

const LIST_STATS = [
  'total_shots',
  'shots_on_target',
  'goals',
  'assists',
  'tackles_won',
  'fouls_committed',
  'fouls_suffered',
  'goalkeeper_saves',
  'yellow_cards',
] as const;

const PREFERRED_THRESHOLDS: Record<string, number> = {
  total_shots: 2.5,
  shots_on_target: 1.5,
  goals: 0.5,
  assists: 0.5,
  tackles_won: 1.5,
  fouls_committed: 1.5,
  fouls_suffered: 1.5,
  goalkeeper_saves: 2.5,
  yellow_cards: 0.5,
};

/** Props-page soccer stat labels (filters / dashboard links). */
const PROPS_STAT_TYPE: Record<string, string> = {
  total_shots: 'SHOTS',
  shots_on_target: 'SOT',
  goals: 'GOALS',
  assists: 'AST',
  tackles_won: 'TACKLES',
  fouls_committed: 'FOULS',
  fouls_suffered: 'FOULS DRAWN',
  goalkeeper_saves: 'SAVES',
  yellow_cards: 'CARDS',
};

const STAT_FROM_PROPS_TYPE: Record<string, string> = Object.fromEntries(
  Object.entries(PROPS_STAT_TYPE).map(([stat, label]) => [label, stat])
);

export type SoccerPlayerPropsListPayload = {
  success: boolean;
  listSchema?: number;
  data: CombinedPlayerProp[];
  games: CombinedAflGame[];
  propsCount: number;
  gamesCount: number;
  lastUpdated: string | null;
  nextUpdate: string | null;
  noSoccerOdds: boolean;
  ingestMessage: string | null;
};

type RosterPlayer = SoccerAfRosterPlayer & {
  leagueId: number;
  leagueKey: string;
};

type PlayerLogs = {
  playerName: string | null;
  form: SoccerAfPlayerGameLog[];
  season: SoccerAfPlayerGameLog[];
  career: SoccerAfPlayerGameLog[];
};

function teamsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  return soccerTeamsMatch(a, b);
}

function afTeamLogoUrl(teamId: number | string | null | undefined): string | null {
  const id = String(teamId || '').trim();
  if (!/^\d+$/.test(id)) return null;
  return `https://media.api-sports.io/football/teams/${id}.png`;
}

/** Collapse "s c braga" → "sc braga" so odds punctuation matches AF codes. */
function collapseSoccerClubInitials(text: string): string {
  return String(text || '')
    .replace(/\b(?:[a-z](?:\s+[a-z]){1,3})\b/g, (chunk) => chunk.replace(/\s+/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Canonical club key for logo lookup — odds board names often differ from AF
 * ("Athletic Bilbao" vs "Athletic Club", "Hearts" vs "Heart of Midlothian").
 */
function canonicalSoccerClubLogoKey(teamName: string | null | undefined): string {
  let text = collapseSoccerClubInitials(normalizeSoccerOddsTeamKey(teamName))
    .replace(/\b(fc|afc|cf|sc|sk|cfc|ac|as|ss|ud|cd|rc)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const aliases: Array<[RegExp, string]> = [
    [/\bathletic club\b|\bathletic bilbao\b|\bbilbao\b/, 'athletic club'],
    [/\batletico madrid\b|\batleti\b/, 'atletico madrid'],
    [/\bsaint louis city\b|\bst louis city\b/, 'st louis city'],
    [/\bheart of midlothian\b|\bhearts\b/, 'hearts'],
    [/\b(?:sporting\s+)?braga\b/, 'braga'],
    [/\bgenclerbirligi\b/, 'genclerbirligi'],
    [/\bcorum(?:\s+belediyespor|\s+fk)?\b/, 'corum'],
    [/\bvitoria(?:\s+guimaraes)?\b/, 'vitoria guimaraes'],
    [/\bcelta de vigo\b|\bcelta vigo\b|\brc celta\b|\bcelta\b/, 'celta vigo'],
    [/\bmanchester united\b|\bman utd\b|\bman united\b/, 'manchester united'],
    [/\bmanchester city\b|\bman city\b/, 'manchester city'],
    [/\btottenham hotspur\b|\btottenham\b|\bspurs\b/, 'tottenham'],
    [/\bwolverhampton wanderers\b|\bwolves\b|\bwolverhampton\b/, 'wolves'],
    [/\bnottingham forest\b|\bnottingham\b/, 'nottingham'],
    [/\bbrighton hove albion\b|\bbrighton\b/, 'brighton'],
    [/\binter milan\b|\binternazionale\b|\binter\b/, 'inter'],
    [/\breal madrid\b/, 'real madrid'],
    [/\bbarcelona\b|\bbarca\b/, 'barcelona'],
    [/\bfc dallas\b|\bdallas\b/, 'dallas'],
  ];
  for (const [pattern, canonical] of aliases) {
    if (pattern.test(text)) return canonical;
  }
  return text;
}

function soccerClubLogoKeys(teamName: string | null | undefined): string[] {
  const raw = collapseSoccerClubInitials(normalizeSoccerOddsTeamKey(teamName));
  const canon = canonicalSoccerClubLogoKey(teamName);
  const keys = new Set<string>();
  if (raw) keys.add(raw);
  if (canon) keys.add(canon);
  return [...keys];
}

function rememberTeamLogo(
  map: Map<string, string>,
  teamName: string | null | undefined,
  logo: string | null | undefined,
  teamId?: number | string | null
) {
  const keys = soccerClubLogoKeys(teamName);
  if (!keys.length) return;
  const direct = String(logo || '').trim();
  const url = direct || afTeamLogoUrl(teamId);
  if (!url) return;
  for (const key of keys) {
    if (!map.has(key)) map.set(key, url);
  }
}

function lookupTeamLogo(map: Map<string, string>, teamName: string | null | undefined): string | null {
  const keys = soccerClubLogoKeys(teamName);
  for (const key of keys) {
    const hit = map.get(key);
    if (hit) return hit;
  }
  for (const key of keys) {
    for (const [stored, url] of map.entries()) {
      if (!stored || !url) continue;
      if (stored === key || stored.includes(key) || key.includes(stored)) return url;
    }
  }
  return null;
}

function statValue(game: SoccerAfPlayerGameLog, stat: string): number | null {
  const v = game.stats?.[stat];
  return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
}

function windowHits(
  games: SoccerAfPlayerGameLog[],
  stat: string,
  line: number,
  count: number | null,
  opponent?: string | null,
  opponentId?: number | null
) {
  let pool = games;
  if (opponentId != null || opponent) {
    pool = pool.filter(
      (g) =>
        (opponentId != null && Number(g.opponentId) === Number(opponentId)) ||
        (opponent != null && teamsMatch(g.opponentName, opponent))
    );
  } else if (count != null) {
    pool = pool.slice(-count);
  }
  let hits = 0;
  let total = 0;
  let sum = 0;
  for (const g of pool) {
    const value = statValue(g, stat);
    if (value == null) continue;
    total += 1;
    sum += value;
    if (value > line) hits += 1;
  }
  if (!total) return { avg: null as number | null, hitRate: null as { hits: number; total: number } | null };
  return { avg: sum / total, hitRate: { hits, total } };
}

function streakOver(games: SoccerAfPlayerGameLog[], stat: string, line: number): number | null {
  let streak = 0;
  let seen = false;
  for (let i = games.length - 1; i >= 0; i -= 1) {
    const value = statValue(games[i], stat);
    if (value == null) continue;
    seen = true;
    if (value > line) streak += 1;
    else break;
  }
  return seen ? streak : null;
}

function pickMainLine(lines: NbaPropLine[], stat: string): NbaPropLine | null {
  const preferred = nbaPreferOuLines(lines);
  if (!preferred.length) return null;
  const twoWay = preferred.find((l) => l.kind === 'ou');
  if (twoWay) return twoWay;
  const want = PREFERRED_THRESHOLDS[stat];
  if (want != null) {
    const exact = preferred.find((l) => Math.abs((parseFloat(l.line) || 0) - want) < 0.01);
    if (exact) return exact;
    return [...preferred].sort((a, b) => {
      const da = Math.abs((parseFloat(a.line) || 0) - want);
      const db = Math.abs((parseFloat(b.line) || 0) - want);
      return da - db;
    })[0];
  }
  return preferred[0];
}

function isTwoWayOuLine(line: NbaPropLine): boolean {
  return line.kind === 'ou' && line.under !== 'N/A' && line.over !== 'N/A';
}

function bookLineAt(book: NbaBookRow, value: number): NbaPropLine | null {
  return (
    nbaBookLines(book).find((line) => {
      const next = parseNbaOddsLine(line.line);
      return next != null && Math.abs(next - value) < 0.01;
    }) ?? null
  );
}

function soccerListConsensusLine(books: NbaBookRow[], stat: string): number | null {
  const counts = new Map<number, { books: number; twoWay: number }>();
  for (const book of books) {
    const seen = new Set<number>();
    for (const line of nbaBookLines(book)) {
      const value = parseNbaOddsLine(line.line);
      if (value == null) continue;
      const key = Math.round(value * 2) / 2;
      if (seen.has(key)) continue;
      seen.add(key);
      const row = counts.get(key) ?? { books: 0, twoWay: 0 };
      row.books += 1;
      if (isTwoWayOuLine(line)) row.twoWay += 1;
      counts.set(key, row);
    }
  }
  if (!counts.size) return null;
  const ouPool = [...counts.entries()].filter(([, row]) => row.twoWay > 0);
  const pool = ouPool.length ? ouPool : [...counts.entries()];
  const want = PREFERRED_THRESHOLDS[stat];
  return pool.sort((a, b) => {
    if (b[1].twoWay !== a[1].twoWay) return b[1].twoWay - a[1].twoWay;
    if (b[1].books !== a[1].books) return b[1].books - a[1].books;
    if (want != null) {
      const da = Math.abs(a[0] - want);
      const db = Math.abs(b[0] - want);
      if (da !== db) return da - db;
    }
    return a[0] - b[0];
  })[0][0];
}

function toCombinedRow(opts: {
  player: RosterPlayer;
  team: string;
  opponent: string;
  opponentId?: number | null;
  stat: string;
  game: SoccerOddsNetGame;
  leagueId: number;
  /** Opponent domestic league — DVP uses their league matrix, not a cup id. */
  opponentLeagueId?: number;
  books: NbaBookRow[];
  logs: PlayerLogs;
  /** Odds-board name variants — often fuller than AF squad abbreviations. */
  propNames?: string[];
  dvpIndex: SoccerPropDvpIndex;
  logoByTeam: Map<string, string>;
}): CombinedPlayerProp | null {
  const filteredBooks = opts.books
    .map((book) => {
      const lines = nbaFilterMilestoneLinesForPropsPage(nbaBookLines(book));
      if (!lines.length) return null;
      const main = pickMainLine(lines, opts.stat);
      if (!main) return null;
      return { ...book, Total: { line: main.line, over: main.over, under: main.under }, lines };
    })
    .filter((b): b is NonNullable<typeof b> => b != null);
  if (!filteredBooks.length) return null;

  const line = soccerListConsensusLine(filteredBooks, opts.stat);
  if (line == null) return null;
  const booksAtLine = filteredBooks
    .map((book) => {
      const match = bookLineAt(book, line);
      return match ? { book, match } : null;
    })
    .filter((row): row is NonNullable<typeof row> => row != null);
  if (!booksAtLine.length) return null;

  const isAu = (row: { book: NbaBookRow }) => getBookmakerRegion(row.book.name) === 'au';
  const rankBookRow = (row: (typeof booksAtLine)[number]) => {
    const au = isAu(row) ? 0 : 1;
    const ou = isTwoWayOuLine(row.match) ? 0 : 1;
    const over = oddsStringToDecimal(row.match.over) ?? Number.NEGATIVE_INFINITY;
    return { au, ou, over };
  };
  const preferred = [...booksAtLine].sort((a, b) => {
    const ra = rankBookRow(a);
    const rb = rankBookRow(b);
    if (ra.au !== rb.au) return ra.au - rb.au;
    if (ra.ou !== rb.ou) return ra.ou - rb.ou;
    return rb.over - ra.over;
  })[0]!;
  const main = preferred.match;

  const implied = calculateImpliedProbabilities(main.over, main.under);
  const last5 = windowHits(opts.logs.form, opts.stat, line, 5);
  const last10 = windowHits(opts.logs.form, opts.stat, line, 10);
  const season = windowHits(opts.logs.season, opts.stat, line, null);
  const h2h = windowHits(
    opts.logs.career,
    opts.stat,
    line,
    null,
    opts.opponent,
    opts.opponentId
  );
  const role = opts.dvpIndex.roleFor(opts.player.position);

  return {
    playerName:
      preferFullSoccerPlayerName(
        opts.logs.playerName,
        ...(opts.propNames ?? []),
        opts.player.name
      ) || opts.player.name,
    playerId: String(opts.player.playerId || opts.player.name),
    team: opts.team,
    opponent: opts.opponent,
    statType: PROPS_STAT_TYPE[opts.stat] ?? opts.stat,
    line,
    overProb: implied?.overImpliedProb ?? 0,
    underProb: implied?.underImpliedProb ?? 0,
    overOdds: main.over,
    underOdds: main.under,
    impliedOverProb: implied?.overImpliedProb ?? 0,
    impliedUnderProb: implied?.underImpliedProb ?? 0,
    bestLine: line,
    bookmaker: preferred.book.name,
    confidence: 'Medium',
    gameDate: opts.game.commenceTime,
    last5Avg: last5.avg,
    last10Avg: last10.avg,
    h2hAvg: h2h.avg,
    last5HitRate: last5.hitRate,
    last10HitRate: last10.hitRate,
    h2hHitRate: h2h.hitRate,
    seasonAvg: season.avg,
    seasonHitRate: season.hitRate,
    streak: streakOver(opts.logs.form, opts.stat, line),
    ...opts.dvpIndex.lookup({
      leagueId: opts.opponentLeagueId ?? opts.leagueId,
      opponentName: opts.opponent,
      role,
      stat: opts.stat,
    }),
    soccerPosition: opts.player.position || null,
    soccerRole: role,
    soccerLeagueKey: soccerClubLeagueById(opts.leagueId)?.key || null,
    soccerLeagueId: opts.leagueId || null,
    soccerLeagueLogo: soccerLeagueLogoUrl(opts.leagueId),
    soccerLeagueName: soccerClubLeagueById(opts.leagueId)?.name || null,
    ...(() => {
      const cup = soccerCupByKey(opts.game.leagueKey);
      if (!cup) {
        return {
          soccerCompetitionKey: null as string | null,
          soccerCompetitionId: null as number | null,
          soccerCompetitionName: null as string | null,
          soccerCompetitionLogo: null as string | null,
        };
      }
      return {
        soccerCompetitionKey: cup.key,
        soccerCompetitionId: cup.leagueId,
        soccerCompetitionName: cup.name,
        soccerCompetitionLogo: soccerLeagueLogoUrl(cup.leagueId),
      };
    })(),
    teamId:
      opts.player.teamId != null && Number.isFinite(opts.player.teamId)
        ? String(opts.player.teamId)
        : null,
    teamHref:
      opts.player.teamId != null && Number.isFinite(opts.player.teamId)
        ? buildAfTeamHref(opts.player.teamId)
        : null,
    bookmakerLines: rankPropsBookmakerLines(
      booksAtLine.map(({ book, match }) => ({
        bookmaker: book.name,
        line,
        overOdds: match.over,
        underOdds: match.under,
      }))
    ),
    gameId: opts.game.eventId,
    homeTeam: opts.game.homeTeam,
    awayTeam: opts.game.awayTeam,
    homeTeamLogo: lookupTeamLogo(opts.logoByTeam, opts.game.homeTeam),
    awayTeamLogo: lookupTeamLogo(opts.logoByTeam, opts.game.awayTeam),
    playerTeam: opts.team,
    headshotUrl:
      opts.player.photo ||
      (opts.player.playerId
        ? `https://media.api-sports.io/football/players/${String(opts.player.playerId).trim()}.png`
        : null),
    sportSource: 'soccer',
  };
}

function gamePlayers(game: SoccerOddsNetGame): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const players of Object.values(game.playerProps || {})) {
    for (const name of Object.keys(players || {})) {
      const key = normalizeSoccerOddsPlayerName(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
  }
  return out;
}

async function loadDomesticRosters(season: number): Promise<{
  players: RosterPlayer[];
  logoByTeam: Map<string, string>;
  teamsByLeague: Map<number, Array<{ teamId: number; name: string }>>;
}> {
  const out: RosterPlayer[] = [];
  const seen = new Set<string>();
  const logoByTeam = new Map<string, string>();
  const teamsByLeague = new Map<number, Array<{ teamId: number; name: string }>>();
  const leagues = soccerAllWarmDomestics();
  const ids = leagues.map((league) => league.leagueId);
  const [rosters, clubs] = await Promise.all([
    readSoccerAfRosters(ids, season),
    readSoccerAfTeamsMany(ids, season),
  ]);
  for (const [i, league] of leagues.entries()) {
    const teams = clubs[i]?.teams ?? [];
    teamsByLeague.set(league.leagueId, teams);
    for (const team of teams) {
      rememberTeamLogo(logoByTeam, team.name, team.logo, team.teamId);
    }
    for (const p of rosters[i]?.players ?? []) {
      rememberTeamLogo(logoByTeam, p.teamName, p.teamLogo, p.teamId);
      const id = String(p.playerId || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push({ ...p, leagueId: league.leagueId, leagueKey: league.key });
    }
  }
  return { players: out, logoByTeam, teamsByLeague };
}

/** Form charts stay at chart-history depth; H2H uses a longer career window. */
const SOCCER_H2H_HISTORY_YEARS = 5;

async function loadLogsByPlayer(playerIds: string[]): Promise<Map<string, PlayerLogs>> {
  const ids = [...new Set(playerIds.map((id) => String(id).trim()).filter(Boolean))];
  const out = new Map<string, PlayerLogs>();
  const current = currentSoccerClubSeasonYear();
  const formYears = new Set(soccerClubChartHistoryYears());
  const careerYears = new Set(
    Array.from({ length: SOCCER_H2H_HISTORY_YEARS }, (_, i) => current - i)
  );
  const batchSize = 40;
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const caches = await readSoccerAfPlayerLogsMany(batch);
    for (let j = 0; j < batch.length; j += 1) {
      const id = batch[j];
      const cache = caches[j];
      const all = (cache?.games ?? [])
        .filter((g) => (g.minutes ?? 0) > 0)
        .sort((a, b) => (a.kickoffUnix || 0) - (b.kickoffUnix || 0));
      const career = all.filter((g) => careerYears.has(g.season));
      const form = all.filter((g) => formYears.has(g.season) && g.season >= current - 1);
      const season = all.filter((g) => g.season === current);
      out.set(id, {
        playerName: cache?.playerName || null,
        career,
        season,
        form,
      });
    }
  }
  return out;
}

function emptySoccerListPayload(): SoccerPlayerPropsListPayload {
  return {
    success: true,
    listSchema: SOCCER_LIST_SCHEMA,
    data: [],
    games: [],
    propsCount: 0,
    gamesCount: 0,
    lastUpdated: null,
    nextUpdate: null,
    noSoccerOdds: true,
    ingestMessage: SOCCER_USER_NO_ODDS,
  };
}

/** Stale list rows often lack cup/UEFA marks that already exist on the game. */
function enrichSoccerPropsCompetitionFromGames(
  props: CombinedPlayerProp[],
  games: CombinedAflGame[]
): CombinedPlayerProp[] {
  if (!props.length || !games.length) return props;
  const byId = new Map<string, CombinedAflGame>();
  for (const game of games) {
    const id = String(game.gameId || '').trim();
    if (id) byId.set(id, game);
  }
  if (!byId.size) return props;
  let changed = false;
  const next = props.map((prop) => {
    if (
      prop.soccerCompetitionId ||
      prop.soccerCompetitionKey ||
      prop.soccerCompetitionName ||
      prop.soccerCompetitionLogo
    ) {
      return prop;
    }
    const game = prop.gameId ? byId.get(String(prop.gameId)) : undefined;
    if (
      !game ||
      !(
        game.soccerCompetitionId ||
        game.soccerCompetitionKey ||
        game.soccerCompetitionName ||
        game.soccerCompetitionLogo
      )
    ) {
      return prop;
    }
    changed = true;
    return {
      ...prop,
      soccerCompetitionKey: game.soccerCompetitionKey ?? null,
      soccerCompetitionId: game.soccerCompetitionId ?? null,
      soccerCompetitionName: game.soccerCompetitionName ?? null,
      soccerCompetitionLogo: game.soccerCompetitionLogo ?? null,
    };
  });
  return changed ? next : props;
}

/**
 * Cache reads stay cheap: return baked Defence ranks from the oddsnet refresh.
 * Live re-stamp used to run on every `/props` paint (combined + soccer list) and
 * routinely spent multiple seconds building domestic indexes / DVP matrices —
 * including AF rebuilds on miss. Cron refresh already stamps ranks into Redis.
 */
async function payloadFromCache(cached: SoccerListCachePayload): Promise<SoccerPlayerPropsListPayload> {
  const tagged = (Array.isArray(cached.data) ? cached.data : [])
    .filter((row) => !row.sportSource || row.sportSource === 'soccer')
    .map((row) => (row.sportSource === 'soccer' ? row : { ...row, sportSource: 'soccer' as const }));
  const live = applyLiveAflPropsCutoff(
    tagged,
    Array.isArray(cached.games) ? cached.games : []
  );
  const props = enrichSoccerPropsCompetitionFromGames(live.props, live.games);
  const empty = props.length === 0;
  return {
    success: true,
    listSchema: Number(cached.listSchema) || 0,
    data: props,
    games: live.games,
    propsCount: props.length,
    gamesCount: live.games.length,
    lastUpdated: cached.lastUpdated ?? null,
    nextUpdate: cached.nextUpdate ?? null,
    noSoccerOdds: empty,
    ingestMessage: empty ? SOCCER_USER_NO_ODDS : cached.ingestMessage ?? null,
  };
}

async function buildSoccerPlayerPropsList(): Promise<SoccerPlayerPropsListPayload> {
  const board = await readSoccerOddsNetBoard();
  const slate = (board?.games ?? []).filter(
    (g) =>
      g.playerProps &&
      Object.keys(g.playerProps).length &&
      isAflCommenceTimePropsEligible(g.commenceTime)
  );
  if (!slate.length) return emptySoccerListPayload();

  const season = currentSoccerClubSeasonYear();
  const [rosterPack, domesticIndex] = await Promise.all([
    loadDomesticRosters(season),
    getSoccerDomesticTeamIndex(season),
  ]);
  const { players: roster, logoByTeam } = rosterPack;

  // Pre-normalize roster once. Matching used to scan the full 10k+ roster for every
  // odds name × fuzzy last-name fallback, which hung the cron past maxDuration and
  // left the props list stuck on a stale Dec slate (live cutoff → 0 props).
  type RosterIndexEntry = { player: RosterPlayer; parts: string[]; last: string };
  const rosterEntries: RosterIndexEntry[] = roster.map((player) => {
    const parts = normalizeSoccerOddsPlayerName(player.name).split(' ').filter(Boolean);
    return { player, parts, last: parts.at(-1) || '' };
  });

  type GameRosterIndex = {
    byName: Map<string, RosterPlayer[]>;
    byLast: Map<string, RosterPlayer[]>;
  };

  /** Cache fuzzy team matches — 10k roster × N games without this was ~30s alone. */
  const teamMatchCache = new Map<string, boolean>();
  const teamsMatchCached = (a: string, b: string) => {
    const key = `${a}\0${b}`;
    const hit = teamMatchCache.get(key);
    if (hit != null) return hit;
    const ok = teamsMatch(a, b);
    teamMatchCache.set(key, ok);
    return ok;
  };

  const gameRosterIndex = (game: SoccerOddsNetGame): GameRosterIndex => {
    const byName = new Map<string, RosterPlayer[]>();
    const byLast = new Map<string, RosterPlayer[]>();
    for (const entry of rosterEntries) {
      const team = entry.player.teamName;
      if (!teamsMatchCached(team, game.homeTeam) && !teamsMatchCached(team, game.awayTeam)) {
        continue;
      }
      const key = entry.parts.join(' ');
      if (key) {
        const list = byName.get(key);
        if (list) list.push(entry.player);
        else byName.set(key, [entry.player]);
      }
      if (entry.last.length >= 4) {
        const list = byLast.get(entry.last);
        if (list) list.push(entry.player);
        else byLast.set(entry.last, [entry.player]);
      }
    }
    return { byName, byLast };
  };

  const matchPropPlayer = (propName: string, index: GameRosterIndex): RosterPlayer | null => {
    const key = normalizeSoccerOddsPlayerName(propName);
    const exact = index.byName.get(key)?.[0] ?? null;
    if (exact) return exact;

    const parts = key.split(' ').filter(Boolean);
    const last = parts.at(-1);
    const first = parts.length >= 2 ? parts[0] : '';
    if (!last || last.length < 4) return null;

    const lastHits = index.byLast.get(last) ?? [];
    if (lastHits.length === 1) return lastHits[0]!;
    if (first && lastHits.length > 1) {
      return (
        lastHits.find((p) => {
          const n = normalizeSoccerOddsPlayerName(p.name).split(' ').filter(Boolean);
          return n[0] === first || n.some((part) => part.startsWith(first));
        }) ?? null
      );
    }
    return null;
  };

  type Candidate = {
    game: SoccerOddsNetGame;
    player: RosterPlayer;
    /** Odds-board name variants that resolve to this AF player (merge books across them). */
    propNames: string[];
    team: string;
    opponent: string;
    /** Player's domestic league (SportMark / nav — never a cup id). */
    leagueId: number;
    /** Opponent's domestic league for DVP (how they defend in their own league). */
    opponentLeagueId: number;
  };
  const candidatesByKey = new Map<string, Candidate>();
  const games: CombinedAflGame[] = [];

  for (const game of slate) {
    const cupMeta = soccerCupByKey(game.leagueKey);
    const isCup = Boolean(cupMeta) || isSoccerOddsNetCupLeagueKey(game.leagueKey);

    // Cup / UEFA (and domestic) props require both sides in the warmed domestic set.
    if (
      !bothTeamsHaveDomesticCoverage(
        domesticIndex,
        { name: game.homeTeam },
        { name: game.awayTeam }
      )
    ) {
      continue;
    }

    const homeDomesticId = resolveDomesticLeagueIdForTeam(domesticIndex, null, game.homeTeam);
    const awayDomesticId = resolveDomesticLeagueIdForTeam(domesticIndex, null, game.awayTeam);
    const rosterIndex = gameRosterIndex(game);

    const leagueIdFromKey = resolveSoccerLeagueId(game.leagueKey);
    // Prefer domestic coverage ids for cups — avoid scanning every odds name just to
    // pick a leagueId (that path alone used to dominate rebuild time).
    const leagueId =
      (!isCup ? leagueIdFromKey : null) ??
      homeDomesticId ??
      awayDomesticId ??
      (() => {
        for (const name of gamePlayers(game)) {
          const p = matchPropPlayer(name, rosterIndex);
          if (p?.leagueId) return p.leagueId;
        }
        return null;
      })();
    const leagueMeta = leagueId != null ? soccerClubLeagueById(leagueId) : undefined;
    const competitionId = cupMeta?.leagueId ?? null;
    const competitionName = cupMeta?.name || (isCup ? game.leagueName : null) || null;

    games.push({
      gameId: game.eventId,
      homeTeam: game.homeTeam,
      awayTeam: game.awayTeam,
      commenceTime: game.commenceTime,
      homeTeamLogo: lookupTeamLogo(logoByTeam, game.homeTeam),
      awayTeamLogo: lookupTeamLogo(logoByTeam, game.awayTeam),
      // SportMark / DVP stay on domestic ids even for cup fixtures.
      soccerLeagueKey: leagueMeta?.key || (!isCup ? game.leagueKey : null) || null,
      soccerLeagueId: leagueId,
      soccerLeagueLogo: soccerLeagueLogoUrl(leagueId),
      soccerLeagueName: leagueMeta?.name || (!isCup ? game.leagueName : null) || null,
      soccerCompetitionKey: cupMeta?.key || (isCup ? game.leagueKey : null) || null,
      soccerCompetitionId: competitionId,
      soccerCompetitionName: competitionName,
      soccerCompetitionLogo: soccerLeagueLogoUrl(competitionId),
    });
    if (leagueId == null) continue;

    for (const propName of gamePlayers(game)) {
      const player = matchPropPlayer(propName, rosterIndex);
      if (!player) continue;
      const home = teamsMatch(player.teamName, game.homeTeam);
      const key = `${String(player.playerId)}|${game.eventId}`;
      const existing = candidatesByKey.get(key);
      if (existing) {
        if (!existing.propNames.includes(propName)) existing.propNames.push(propName);
        continue;
      }
      const playerDomestic =
        resolveDomesticLeagueIdForTeam(domesticIndex, player.teamId, player.teamName) ||
        player.leagueId ||
        leagueId;
      const opponentName = home ? game.awayTeam : game.homeTeam;
      const opponentDomestic =
        resolveDomesticLeagueIdForTeam(domesticIndex, null, opponentName) || playerDomestic;
      candidatesByKey.set(key, {
        game,
        player,
        propNames: [propName],
        team: home ? game.homeTeam : game.awayTeam,
        opponent: opponentName,
        leagueId: playerDomestic,
        opponentLeagueId: opponentDomestic,
      });
    }
  }
  const candidates = [...candidatesByKey.values()];

  // Index logos under odds board names (often differ from AF roster names).
  for (const c of candidates) {
    rememberTeamLogo(logoByTeam, c.team, c.player.teamLogo, c.player.teamId);
    rememberTeamLogo(logoByTeam, c.player.teamName, c.player.teamLogo, c.player.teamId);
  }

  const leagueIds = [
    ...new Set(candidates.flatMap((c) => [c.leagueId, c.opponentLeagueId])),
  ];
  const { teamsByLeague } = rosterPack;
  const [logsByPlayer, dvpIndex] = await Promise.all([
    loadLogsByPlayer(candidates.map((c) => String(c.player.playerId))),
    buildSoccerPropDvpIndex(leagueIds, { allowRebuild: true }),
  ]);
  const noLogs: PlayerLogs = { playerName: null, form: [], season: [], career: [] };

  // Opponent crests from AF game logs fill gaps when the other club has no props players.
  for (const logs of logsByPlayer.values()) {
    for (const g of logs.career) {
      rememberTeamLogo(logoByTeam, g.opponentName, g.opponentLogoUrl, g.opponentId);
      rememberTeamLogo(logoByTeam, g.teamName, null, g.teamId);
    }
  }

  // Re-stamp game logos after odds-name + log enrichment.
  for (const game of games) {
    game.homeTeamLogo = lookupTeamLogo(logoByTeam, game.homeTeam);
    game.awayTeamLogo = lookupTeamLogo(logoByTeam, game.awayTeam);
  }

  const opponentIdFor = (opponentLeagueId: number, opponent: string): number | null => {
    const fromTeams = resolveSoccerTeamIdByName(
      teamsByLeague.get(opponentLeagueId) ?? [],
      opponent
    );
    if (fromTeams != null) return fromTeams;
    // Fallback: any roster player currently on that club.
    const hit = roster.find((p) => teamsMatch(p.teamName, opponent));
    return hit?.teamId ?? null;
  };

  const mergeBooksByStat = (game: SoccerOddsNetGame, propNames: string[]) => {
    const merged: Record<string, NbaBookRow[]> = {};
    const seenBookStat = new Set<string>();
    for (const propName of propNames) {
      const byStat = soccerPlayerPropsByStat(game.playerProps || {}, propName);
      for (const [stat, books] of Object.entries(byStat)) {
        for (const book of books) {
          const key = `${stat}|${String(book.name || '').toLowerCase()}`;
          if (seenBookStat.has(key)) continue;
          seenBookStat.add(key);
          (merged[stat] ??= []).push(book);
        }
      }
    }
    return merged;
  };

  const props: CombinedPlayerProp[] = [];
  for (const c of candidates) {
    const byStat = mergeBooksByStat(c.game, c.propNames);
    const logs = logsByPlayer.get(String(c.player.playerId)) ?? noLogs;
    const opponentId = opponentIdFor(c.opponentLeagueId, c.opponent);
    for (const stat of LIST_STATS) {
      const row = toCombinedRow({
        player: c.player,
        team: c.team,
        opponent: c.opponent,
        opponentId,
        stat,
        game: c.game,
        leagueId: c.leagueId,
        opponentLeagueId: c.opponentLeagueId,
        books: byStat[stat] ?? [],
        logs,
        propNames: c.propNames,
        dvpIndex,
        logoByTeam,
      });
      if (row) props.push(row);
    }
  }

  // Safety: one row per player × market × line × game (name-variant races).
  const deduped = new Map<string, CombinedPlayerProp>();
  for (const row of props) {
    const key = `${row.playerId}|${row.statType}|${row.line}|${row.gameId || row.gameDate}`;
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, row);
      continue;
    }
    const prevBooks = prev.bookmakerLines?.length ?? 0;
    const nextBooks = row.bookmakerLines?.length ?? 0;
    if (nextBooks > prevBooks) deduped.set(key, row);
  }
  const uniqueProps = [...deduped.values()];

  uniqueProps.sort(
    (a, b) =>
      String(a.gameDate).localeCompare(String(b.gameDate)) ||
      a.playerName.localeCompare(b.playerName) ||
      a.statType.localeCompare(b.statType)
  );

  const live = applyLiveAflPropsCutoff(uniqueProps, games);
  const empty = live.props.length === 0;
  return {
    success: true,
    listSchema: SOCCER_LIST_SCHEMA,
    data: live.props,
    games: live.games,
    propsCount: live.props.length,
    gamesCount: live.games.length,
    lastUpdated: new Date().toISOString(),
    nextUpdate: board?.nextUpdate ?? null,
    noSoccerOdds: empty,
    ingestMessage: empty ? SOCCER_USER_NO_ODDS : null,
  };
}

let listBuildInflight: Promise<SoccerPlayerPropsListPayload> | null = null;

/**
 * Users / combined paint read the cache only (never rebuild on the request path).
 * Oddsnet cron passes `refresh` to rebuild from the stored board; `dryRun` skips the write.
 * Rebuilding here used to hang `/props` for minutes when combined reconciled soccer.
 */
export async function getSoccerPlayerPropsList(opts?: {
  refresh?: boolean;
  dryRun?: boolean;
}): Promise<SoccerPlayerPropsListPayload> {
  if (!opts?.refresh) {
    const cached = await readSoccerPlayerPropsListCache();
    if (cached?.data?.length) {
      // Serve cached rows even across schema bumps — cron refresh upgrades the board.
      // Do not re-stamp Defence on read (that stalled combined + list paint ~5s).
      return payloadFromCache(cached);
    }
    return {
      success: true,
      listSchema: SOCCER_LIST_SCHEMA,
      data: [],
      games: [],
      propsCount: 0,
      gamesCount: 0,
      lastUpdated: null,
      nextUpdate: null,
      noSoccerOdds: true,
      ingestMessage: SOCCER_USER_NO_ODDS,
    };
  }
  if (listBuildInflight) return listBuildInflight;
  listBuildInflight = (async () => {
    const payload = await buildSoccerPlayerPropsList();
    if (payload.data.length > 0) {
      if (!opts.dryRun) await writeSoccerPlayerPropsListCache(payload);
      return payload;
    }
    const previous = await readSoccerPlayerPropsListCache();
    if (previous?.data?.length && Number(previous.listSchema) === SOCCER_LIST_SCHEMA) {
      return payloadFromCache(previous);
    }
    return payload;
  })().finally(() => {
    listBuildInflight = null;
  });
  return listBuildInflight;
}

/** Last 10 games for one player's prop stat (oldest first), as counted by the list's L10. */
export async function soccerRecentStatGames(
  playerId: string,
  statType: string
): Promise<Array<{ date: string | null; opponent: string; value: number; advanced: number | null }>> {
  const stat = STAT_FROM_PROPS_TYPE[statType] ?? statType;
  const logs = (await loadLogsByPlayer([playerId])).get(String(playerId).trim());
  if (!logs) return [];
  return logs.form.slice(-10).flatMap((game) => {
    const value = statValue(game, stat);
    // API-Football match rating (0-10), the soccer dashboard's per-game rating.
    const rating = Number(game.rating ?? game.stats?.rating);
    const advanced = Number.isFinite(rating) && rating > 0 ? rating : null;
    return value == null ? [] : [{ date: game.date, opponent: game.opponentName, value, advanced }];
  });
}
