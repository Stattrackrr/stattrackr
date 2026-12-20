/**
 * Tennis props-page list: one row per player / market / bookmaker,
 * then collapsed to one displayed line per market.
 * Same shape as AFL `/api/afl/player-props/list`.
 */

import sharedCache from '@/lib/sharedCache';
import { hydrateTennisMatchOverlay, getHydratedTennisOverlay } from '@/lib/tennis/ingest';
import {
  applyStandingsRanks,
  readTennisPlayerLogsCacheMany,
  readTennisRosterCache,
} from '@/lib/tennis/dashboardCache';
import { loadPlayerMatchesCached, tennisLogsNeedHistory } from '@/lib/tennis/loadCached';
import { upsertCombinedSnapshotTennisFromList } from '@/lib/combinedPropsSnapshotPaint';
import { dropTennisWinASetRowsWithoutPrice } from '@/lib/tennis/aggregatePropsForPaint';
import { tennisMatchesPlayed } from '@/lib/tennis/chartStats';
import { TENNIS_CURRENT_YEAR, loadPlayerMatches, loadTennisPlayers, tennisDvpProfile } from '@/lib/tennis/data';
import {
  loadTennisDisplayRanks,
  preferFullTennisName,
  tennisDisplayNameFor,
} from '@/lib/tennis/playerNames';
import {
  ensureTennisDvpBoardRanks,
  findCachedTennisDvpEvent,
  readTennisDvpLiveStore,
  type TennisCachedDvpEvent,
} from '@/lib/tennis/dvpLiveCache';
import { attachTennisHeadshots, resolveTennisHeadshotUrl } from '@/lib/tennis/headshots';
import { clientTennisHeadshotUrl } from '@/lib/tennis/headshotDisplay';
import {
  listTennisOddsIndex,
  readTennisOddsSnapshots,
  type TennisOddsIndexMatch,
  type TennisOddsSnapshot,
} from '@/lib/tennis/odds';
import {
  tennisCommenceTimeStillOnBoard,
  tennisFindUpcomingForListedMatch,
  tennisListedMatchupIsPlayersNextGame,
  tennisOddsMatchStillOnBoard,
} from '@/lib/tennis/oddsBoard';
import {
  listLiveTennisEventIndex,
  listUniqueUpcomingTennisGames,
  tennisUpcomingTipoffFor,
  tennisLiveEventPlayerIds,
  tennisLiveEventStage,
  findLiveTennisEventForPlayers,
  peekLiveTennisEventIndex,
  listUpcomingTennisByPlayer,
  type TennisNextGame,
} from '@/lib/tennis/nextGame';
import {
  readOddsApiTennisCatalog,
  tennisIdentityMatch,
  tennisSamePersonRecords,
  tennisTourFromOdds,
} from '@/lib/tennis/oddsApi';
import { tennisIsH2hMatch } from '@/lib/tennis/h2hMatch';
import { canonicalTennisIoc } from '@/lib/tennis/nationality';
import { resolveTennisIoc } from '@/lib/tennis/resolveIoc';
import {
  australianBooksFirst,
  tennisMainLineForStat,
  tennisMoneylinePriceMeetsMin,
  tennisValueHitsOver,
  type TennisBookRow,
  type TennisOuLine,
} from '@/lib/tennis/oddsTypes';
import { finalizeTennisPropsForPaint } from '@/lib/tennis/finalizePropsForPaint';
import {
  TENNIS_DVP_METRICS,
  tennisDvpTournamentBestOf,
} from '@/lib/tennis/dvpShared';
import { tennisAssignDrawRanks, tennisAssignDrawSeeds } from '@/lib/tennis/seeds';
import { lookupTennisSurface } from '@/lib/tennis/surfaces';
import type { TennisMatchRow, TennisPlayer, TennisTour } from '@/lib/tennis/types';
import {
  TENNIS_LIST_CACHE_KEY,
  readTennisPlayerPropsListCache,
  writeTennisPlayerPropsListCache,
  deleteTennisPlayerPropsListCache,
  stripJunkTennisPlayerGameRows,
} from '@/lib/tennis/playerPropsListCache';

export { TENNIS_LIST_CACHE_KEY } from '@/lib/tennis/playerPropsListCache';

export const TENNIS_USER_NO_ODDS = 'No odds available. Come back later.';

export async function invalidateTennisPlayerPropsList(): Promise<void> {
  await Promise.allSettled([
    deleteTennisPlayerPropsListCache(),
    sharedCache.deleteJSON('tennis_props_empty_atp_v1'),
    sharedCache.deleteJSON('tennis_props_empty_wta_v1'),
    sharedCache.deleteJSON('tennis_props_empty_all_v1'),
  ]);
}

export const TENNIS_PROP_STATS = [
  'moneyline',
  'spread',
  'totalGames',
  'gamesWon',
  'gamesLost',
  'totalSets',
  'setsWon',
] as const;

export type TennisPropStat = (typeof TENNIS_PROP_STATS)[number];

export type TennisListGame = {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  homeTeamCode?: string | null;
  awayTeamCode?: string | null;
  homeTeamLogo?: string | null;
  awayTeamLogo?: string | null;
  tournamentName?: string | null;
  surface?: string | null;
  live?: boolean;
};

export type TennisListPropRow = {
  gameId: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  playerName: string;
  playerId?: string | null;
  playerTeam?: string | null;
  opponent?: string | null;
  opponentId?: string | null;
  playerIoc?: string | null;
  playerRank?: number | null;
  opponentIoc?: string | null;
  opponentRank?: number | null;
  playerSeed?: number | null;
  opponentSeed?: number | null;
  playerDrawRank?: number | null;
  opponentDrawRank?: number | null;
  tournamentName?: string | null;
  surface?: string | null;
  homeTeamCode?: string | null;
  awayTeamCode?: string | null;
  homeTeamLogo?: string | null;
  awayTeamLogo?: string | null;
  sportSource?: 'atp' | 'wta';
  statType: string;
  line: number;
  overOdds: string;
  underOdds: string;
  bookmaker: string;
  last5Avg?: number | null;
  last10Avg?: number | null;
  seasonAvg?: number | null;
  last5HitRate?: { hits: number; total: number } | null;
  last10HitRate?: { hits: number; total: number } | null;
  seasonHitRate?: { hits: number; total: number } | null;
  streak?: number | null;
  h2hAvg?: number | null;
  h2hHitRate?: { hits: number; total: number } | null;
  headshotUrl?: string | null;
  dvpRating?: number | null;
  dvpStatValue?: number | null;
  dvpFieldSize?: number | null;
  live?: boolean;
};

export type TennisPlayerPropsListPayload = {
  success: boolean;
  data: TennisListPropRow[];
  games: TennisListGame[];
  propsCount: number;
  gamesCount: number;
  lastUpdated: string | null;
  nextUpdate: string | null;
  noTennisOdds: boolean;
  noAflOdds: boolean;
  ingestMessage: string | null;
};

function tourLogo(tour: string | null | undefined): string | null {
  const t = String(tour || '').toUpperCase();
  if (t === 'WTA') return '/images/wta-logo.png';
  if (t === 'ATP') return '/images/atp-logo.webp';
  return '/images/atp-logo.webp';
}

function parseLineNumber(raw: string | number | null | undefined): number | null {
  const n = Number.parseFloat(String(raw ?? '').replace(/[^0-9.+-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function oddsPresent(value: string | undefined): boolean {
  const v = String(value || '').trim();
  return Boolean(v) && v !== 'N/A';
}

function tennisListHasFormStats(rows: TennisListPropRow[] | null | undefined): boolean {
  const list = rows || [];
  if (!list.length) return false;
  const withStats = list.filter(
    (row) =>
      row.last10Avg != null ||
      row.last5Avg != null ||
      row.seasonAvg != null ||
      row.h2hAvg != null
  ).length;
  return withStats >= Math.max(1, Math.ceil(list.length * 0.15));
}

function matchesInFormWindow(rows: TennisMatchRow[]): TennisMatchRow[] {
  const sorted = [...rows].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  const recent = sorted.filter((row) => {
    const season = Number(row.season);
    return season === TENNIS_CURRENT_YEAR || season === TENNIS_CURRENT_YEAR - 1;
  });
  return recent.length ? recent : sorted.slice(-40);
}

async function readUsableTennisListCache(): Promise<TennisPlayerPropsListPayload | null> {
  const cached = (await readTennisPlayerPropsListCache()) as TennisPlayerPropsListPayload | null;
  if (cached?.data?.length) return cached;
  return null;
}

function avg(values: number[]): number | null {
  if (!values.length) return null;
  return Math.round((values.reduce((sum, n) => sum + n, 0) / values.length) * 10) / 10;
}

function hitRate(
  stat: TennisPropStat,
  values: number[],
  line: number,
  over: boolean
): { hits: number; total: number } | null {
  const usable = values.filter((n) => Number.isFinite(n));
  if (!usable.length) return null;
  const hits = usable.filter((n) => {
    const hitOver = tennisValueHitsOver(stat, n, line);
    return over ? hitOver : !hitOver;
  }).length;
  return { hits, total: usable.length };
}

function streakOver(stat: TennisPropStat, values: number[], line: number): number | null {
  if (!values.length) return null;
  let n = 0;
  const newestFirst = [...values].reverse();
  const firstOver = tennisValueHitsOver(stat, newestFirst[0]!, line);
  for (const value of newestFirst) {
    if (tennisValueHitsOver(stat, value, line) === firstOver) n += firstOver ? 1 : -1;
    else break;
  }
  return n;
}

function statValue(row: TennisMatchRow, stat: TennisPropStat): number | null {
  if (stat === 'moneyline') return row.isWin ? 1 : 0;
  if (stat === 'spread') return row.spread;
  if (stat === 'totalGames') return row.totalGames;
  if (stat === 'gamesWon') return row.gamesWon;
  if (stat === 'gamesLost') return row.gamesLost;
  if (stat === 'totalSets') return row.totalSets;
  if (stat === 'setsWon') return row.setsWon;
  return null;
}

function recentValues(rows: TennisMatchRow[], stat: TennisPropStat, n: number): number[] {
  return rows
    .slice(-n)
    .map((row) => statValue(row, stat))
    .filter((v): v is number => v != null && Number.isFinite(v));
}

type PlayerMeta = {
  playerId: string;
  tour: TennisTour;
  name: string;
  imageUrl: string | null;
  ioc: string | null;
  rank: number | null;
};

type DvpFields = {
  dvpRating: number | null;
  dvpStatValue: number | null;
  dvpFieldSize: number | null;
};

function asTennisPropStat(statType: string): TennisPropStat | null {
  return (TENNIS_PROP_STATS as readonly string[]).includes(statType)
    ? (statType as TennisPropStat)
    : null;
}

/** Tennis DvP removed from product — never attach ranks to props rows. */
function dashboardDvpFieldsForStat(
  _stat: TennisPropStat,
  _opp: {
    drawRank?: number | null;
    seed?: number | null;
    rankPos?: number | null;
    metrics?: Array<{
      key: string;
      rank: number | null;
      value: number | null;
      fieldSize?: number | null;
    }>;
  } | null,
  _fieldSize: number | null
): DvpFields | null {
  return null;
}

function isH2hMatch(row: TennisMatchRow, opponentName: string, opponentId: string | null): boolean {
  return tennisIsH2hMatch(row, opponentName, opponentId);
}

function inferMatchTour(
  snapshot: TennisOddsSnapshot,
  homeMeta: PlayerMeta | null,
  awayMeta: PlayerMeta | null
): TennisTour {
  const keyBlob = `${snapshot.sportKey || ''} ${snapshot.tournamentName || ''}`.toLowerCase();
  if (keyBlob.includes('wta') || keyBlob.includes('atp')) {
    return tennisTourFromOdds(snapshot.sportKey, snapshot.tournamentName);
  }
  if (homeMeta?.tour && homeMeta.tour === awayMeta?.tour) return homeMeta.tour;
  if (homeMeta?.tour === 'ATP' || awayMeta?.tour === 'ATP') return 'ATP';
  if (homeMeta?.tour === 'WTA' || awayMeta?.tour === 'WTA') return 'WTA';
  const snapTour = String(snapshot.tour || '').toUpperCase();
  if (snapTour === 'WTA' || snapTour === 'ATP') return snapTour;
  return tennisTourFromOdds(snapshot.sportKey, snapshot.tournamentName);
}

function buildPlayerLookup(players: PlayerMeta[]) {
  const byName = new Map<string, PlayerMeta>();
  for (const player of players) {
    byName.set(player.name.toLowerCase().trim(), player);
  }
  return {
    find(name: string, tour?: TennisTour | null): PlayerMeta | null {
      const key = name.toLowerCase().trim();
      if (!key) return null;
      const exact = byName.get(key);
      const identityHits = players.filter((player) => tennisIdentityMatch(player.name, name));
      const scoped = tour ? identityHits.filter((player) => player.tour === tour) : identityHits;
      const pool = scoped.length ? scoped : identityHits;
      const cluster = tennisSamePersonRecords(pool);
      if (!cluster) return exact && (!tour || exact.tour === tour) ? exact : null;
      const ranked = cluster
        .filter((player) => player.rank != null)
        .sort((a, b) => (a.rank ?? 99999) - (b.rank ?? 99999));
      return ranked[0] || cluster.find((player) => player.ioc) || cluster[0];
    },
  };
}

function orientBooks(books: TennisBookRow[], playerIsHome: boolean): TennisBookRow[] {
  if (playerIsHome) return books;
  return books.map((book) => ({
    ...book,
    H2H: { home: book.H2H.away, away: book.H2H.home },
    Spread: flipOu(book.Spread),
    GamesWon: book.GamesLost,
    GamesLost: book.GamesWon,
    SpreadLines: (book.SpreadLines || []).map(flipOu),
    GamesWonLines: book.GamesLostLines || [],
    GamesLostLines: book.GamesWonLines || [],
    SetsWon: book.SetsLost,
    SetsLost: book.SetsWon,
    SetsWonLines: book.SetsLostLines || [],
    SetsLostLines: book.SetsWonLines || [],
  }));
}

function flipOu(line: TennisOuLine): TennisOuLine {
  const n = parseLineNumber(line.line);
  if (n == null) return line;
  return { line: String(-n), over: line.under, under: line.over };
}

function rowsForBook(opts: {
  game: TennisListGame;
  playerName: string;
  playerId: string | null;
  tour: string | null;
  opponent: string;
  opponentId: string | null;
  playerIoc: string | null;
  playerRank: number | null;
  opponentIoc: string | null;
  opponentRank: number | null;
  playerSeed: number | null;
  opponentSeed: number | null;
  playerDrawRank: number | null;
  opponentDrawRank: number | null;
  book: TennisBookRow;
  playerIsHome: boolean;
  recentMatches: TennisMatchRow[];
  h2hRows: TennisMatchRow[];
  headshotUrl: string | null;
  dvpFor: (stat: TennisPropStat) => DvpFields;
}): TennisListPropRow[] {
  const {
    game,
    playerName,
    playerId,
    tour,
    opponent,
    opponentId,
    playerIoc,
    playerRank,
    opponentIoc,
    opponentRank,
    playerSeed,
    opponentSeed,
    playerDrawRank,
    opponentDrawRank,
    book,
    recentMatches,
    h2hRows,
    headshotUrl,
    dvpFor,
  } = opts;
  const identity = {
    playerIoc,
    playerRank,
    opponentId,
    opponentIoc,
    opponentRank,
    playerSeed,
    opponentSeed,
    playerDrawRank,
    opponentDrawRank,
    tournamentName: game.tournamentName ?? null,
    surface: game.surface ?? null,
  };
  const out: TennisListPropRow[] = [];

  const pushOu = (stat: TennisPropStat, line: TennisOuLine | undefined) => {
    if (!line) return;
    const n = parseLineNumber(line.line);
    if (n == null) return;
    if (!oddsPresent(line.over) && !oddsPresent(line.under)) return;
    const last5 = recentValues(recentMatches, stat, 5);
    const last10 = recentValues(recentMatches, stat, 10);
    const season = recentValues(recentMatches, stat, 40);
    const h2h = recentValues(h2hRows, stat, 10);
    const dvp = dvpFor(stat);
    out.push({
      gameId: game.gameId,
      homeTeam: game.homeTeam,
      awayTeam: game.awayTeam,
      commenceTime: game.commenceTime,
      playerName,
      playerId,
      playerTeam: tour,
      opponent,
      homeTeamCode: tour,
      awayTeamCode: tour,
      homeTeamLogo: tourLogo(tour),
      awayTeamLogo: tourLogo(tour),
      ...identity,
      statType: stat,
      line: n,
      overOdds: oddsPresent(line.over) ? line.over : 'N/A',
      underOdds: oddsPresent(line.under) ? line.under : 'N/A',
      bookmaker: book.name,
      last5Avg: avg(last5),
      last10Avg: avg(last10),
      seasonAvg: avg(season),
      last5HitRate: hitRate(stat, last5, n, true),
      last10HitRate: hitRate(stat, last10, n, true),
      seasonHitRate: hitRate(stat, season, n, true),
      streak: streakOver(stat, last10, n),
      h2hAvg: avg(h2h),
      h2hHitRate: hitRate(stat, h2h, n, true),
      headshotUrl,
      dvpRating: dvp.dvpRating,
      dvpStatValue: dvp.dvpStatValue,
      dvpFieldSize: dvp.dvpFieldSize,
    });
  };

  if (oddsPresent(book.H2H.home) && tennisMoneylinePriceMeetsMin(book.H2H.home)) {
    const last5 = recentValues(recentMatches, 'moneyline', 5);
    const last10 = recentValues(recentMatches, 'moneyline', 10);
    const season = recentValues(recentMatches, 'moneyline', 40);
    const h2h = recentValues(h2hRows, 'moneyline', 10);
    const dvp = dvpFor('moneyline');
    out.push({
      gameId: game.gameId,
      homeTeam: game.homeTeam,
      awayTeam: game.awayTeam,
      commenceTime: game.commenceTime,
      playerName,
      playerId,
      playerTeam: tour,
      opponent,
      homeTeamCode: tour,
      awayTeamCode: tour,
      homeTeamLogo: tourLogo(tour),
      awayTeamLogo: tourLogo(tour),
      ...identity,
      statType: 'moneyline',
      line: 0.5,
      overOdds: book.H2H.home,
      underOdds: oddsPresent(book.H2H.away) ? book.H2H.away : 'N/A',
      bookmaker: book.name,
      last5Avg: avg(last5),
      last10Avg: avg(last10),
      seasonAvg: avg(season),
      last5HitRate: hitRate('moneyline', last5, 0.5, true),
      last10HitRate: hitRate('moneyline', last10, 0.5, true),
      seasonHitRate: hitRate('moneyline', season, 0.5, true),
      streak: streakOver('moneyline', last10, 0.5),
      h2hAvg: avg(h2h),
      h2hHitRate: hitRate('moneyline', h2h, 0.5, true),
      headshotUrl,
      dvpRating: dvp.dvpRating,
      dvpStatValue: dvp.dvpStatValue,
      dvpFieldSize: dvp.dvpFieldSize,
    });
  }

  pushOu('spread', tennisMainLineForStat(book, 'spread'));
  pushOu('totalGames', tennisMainLineForStat(book, 'totalGames'));
  pushOu('gamesWon', tennisMainLineForStat(book, 'gamesWon'));
  pushOu('gamesLost', tennisMainLineForStat(book, 'gamesLost'));
  pushOu('totalSets', tennisMainLineForStat(book, 'totalSets'));
  pushOu('setsWon', tennisMainLineForStat(book, 'setsWon'));
  return out;
}

function fillMissingTennisOpponentIoc(rows: TennisListPropRow[]): TennisListPropRow[] {
  const iocById = new Map<string, string>();
  const iocByName = new Map<string, string>();
  for (const row of rows) {
    const ioc = String(row.playerIoc || '').trim();
    if (!ioc) continue;
    const id = String(row.playerId || '').trim();
    if (id) iocById.set(id, ioc);
    iocByName.set(String(row.playerName || '').trim().toLowerCase(), ioc);
  }
  return rows.map((row) => {
    let next = row;
    if (!next.opponentIoc) {
      const oppId = String(next.opponentId || '').trim();
      const opponent = String(next.opponent || '').trim().toLowerCase();
      const resolved =
        (oppId && iocById.get(oppId)) ||
        (opponent && iocByName.get(opponent)) ||
        resolveTennisIoc(oppId || null, next.opponent);
      if (resolved) next = { ...next, opponentIoc: resolved };
    }
    return {
      ...next,
      playerIoc: canonicalTennisIoc({
        playerId: next.playerId,
        name: next.playerName,
        stored: next.playerIoc,
      }),
      opponentIoc: canonicalTennisIoc({
        playerId: next.opponentId,
        name: next.opponent,
        stored: next.opponentIoc,
      }),
    };
  });
}

function dvpPlayersFromBoard(board: TennisCachedDvpEvent | null | undefined) {
  return board?.windows?.last10 || [];
}

function findDvpPlayer(
  players: NonNullable<TennisCachedDvpEvent['windows']['last10']>,
  opponentName: string,
  opponentId: string | null
) {
  if (opponentId) {
    const want = String(opponentId).trim();
    const byId = players.find((row) => String(row.id) === want);
    if (byId) return byId;
  }
  const key = opponentName.trim().toLowerCase();
  if (!key) return null;
  const byName = players.find((row) => row.name.toLowerCase() === key);
  if (byName) return byName;
  const cluster = tennisSamePersonRecords(
    players.filter((row) => tennisIdentityMatch(row.name, opponentName))
  );
  if (!cluster) return null;
  return [...cluster].sort((a, b) => (a.rankPos ?? 99999) - (b.rankPos ?? 99999))[0];
}

function snapshotToGame(
  snapshot: TennisOddsSnapshot,
  tour: TennisTour,
  index?: TennisOddsIndexMatch
): TennisListGame {
  const logo = tourLogo(tour);
  const tournamentName = snapshot.tournamentName || index?.tournamentName || null;
  return {
    gameId: snapshot.matchId,
    homeTeam: snapshot.homeName,
    awayTeam: snapshot.awayName,
    commenceTime: String(snapshot.commenceTime || index?.commenceTime || ''),
    homeTeamCode: tour,
    awayTeamCode: tour,
    homeTeamLogo: logo,
    awayTeamLogo: logo,
    tournamentName,
    surface: lookupTennisSurface(tournamentName),
  };
}

/** Redis roster first (ranks / headshots), then the on-disk file for anyone missing — and upgrade abbreviated Redis names. */
function mergeTennisRosterPlayers(primary: TennisPlayer[], extra: TennisPlayer[]): TennisPlayer[] {
  const byId = new Map(primary.map((player) => [player.playerId, { ...player }]));
  for (const row of extra) {
    const existing = byId.get(row.playerId);
    if (!existing) {
      byId.set(row.playerId, { ...row });
      continue;
    }
    existing.name = preferFullTennisName(existing.name, row.name);
    if (!existing.imageUrl && row.imageUrl) existing.imageUrl = row.imageUrl;
    if (!existing.ioc && row.ioc) existing.ioc = row.ioc;
    if (existing.rank == null && row.rank != null) existing.rank = row.rank;
    if (existing.rankPoints == null && row.rankPoints != null) existing.rankPoints = row.rankPoints;
    if (!existing.hand && row.hand) existing.hand = row.hand;
    if (existing.height == null && row.height != null) existing.height = row.height;
  }
  return [...byId.values()];
}

async function buildTennisPlayerPropsList(): Promise<TennisPlayerPropsListPayload> {
  await hydrateTennisMatchOverlay({ allowRemote: false });
  const roster = await readTennisRosterCache();
  let extra = loadTennisPlayers();
  if (!extra.length) extra = loadTennisPlayers({ currentOnly: true });
  // Always merge the file roster: Redis alone is often missing players the odds feed names with initials,
  // which left the props board stuck on "A. Michelsen" instead of "Alex Michelsen".
  let playerRows = mergeTennisRosterPlayers(roster?.players || [], extra);
  playerRows = applyStandingsRanks(playerRows, roster?.standings);
  const [index, catalog, players, liveEvents, dvpStore] = await Promise.all([
    listTennisOddsIndex(),
    readOddsApiTennisCatalog(),
    Promise.resolve(
      playerRows.map((player) => ({
        playerId: player.playerId,
        tour: player.tour,
        name: player.name,
        imageUrl: player.imageUrl || null,
        ioc: player.ioc || null,
        rank: player.rank ?? null,
      }))
    ),
    listLiveTennisEventIndex(),
    readTennisDvpLiveStore(),
  ]);
  const lookup = buildPlayerLookup(players);
  const upcoming = await listUniqueUpcomingTennisGames({ waitForFresh: false });
  const indexById = new Map(index.map((row) => [row.matchId, row]));
  const matchIds = new Set<string>(
    index
      .filter((row) =>
        tennisOddsMatchStillOnBoard({
          homeName: row.homeName,
          awayName: row.awayName,
          matchId: row.matchId,
          commenceTime: row.commenceTime,
          playerNextGame: tennisFindUpcomingForListedMatch(upcoming, {
            matchId: row.matchId,
            homeName: row.homeName,
            awayName: row.awayName,
          }),
        })
      )
      .map((row) => row.matchId)
  );

  const snapshots: TennisOddsSnapshot[] = [];
  const ids = [...matchIds];
  for (let i = 0; i < ids.length; i += 10) {
    const batch = ids.slice(i, i + 10);
    const found = await readTennisOddsSnapshots(batch);
    for (const snapshot of found) {
      if (!snapshot?.bookmakers?.length) continue;
      if (
        !tennisOddsMatchStillOnBoard({
          homeName: snapshot.homeName,
          awayName: snapshot.awayName,
          matchId: snapshot.matchId,
          commenceTime: snapshot.commenceTime,
          playerNextGame: tennisFindUpcomingForListedMatch(upcoming, {
            matchId: snapshot.matchId,
            homeName: snapshot.homeName,
            awayName: snapshot.awayName,
          }),
        })
      ) {
        continue;
      }
      snapshots.push(snapshot);
    }
  }

  if (!snapshots.length && catalog?.matches?.length) {
    for (const match of catalog.matches) {
      if (!match.books?.length) continue;
      if (
        !tennisOddsMatchStillOnBoard({
          homeName: match.homeTeam,
          awayName: match.awayTeam,
          matchId: `odds:${match.eventId}`,
          commenceTime: match.commenceTime,
          playerNextGame: tennisFindUpcomingForListedMatch(upcoming, {
            matchId: `odds:${match.eventId}`,
            homeName: match.homeTeam,
            awayName: match.awayTeam,
          }),
        })
      ) {
        continue;
      }
      snapshots.push({
        matchId: `odds:${match.eventId}`,
        homeName: match.homeTeam,
        awayName: match.awayTeam,
        bookmakers: match.books,
        fetchedAt: catalog.fetchedAt,
        oddsApiEventId: match.eventId,
        commenceTime: match.commenceTime,
        tour: tennisTourFromOdds(match.sportKey, match.sportTitle),
        tournamentName: match.sportTitle || null,
        sportKey: match.sportKey,
      });
    }
  }

  const games: TennisListGame[] = [];
  const data: TennisListPropRow[] = [];
  const seenGames = new Set<string>();
  const matchCache = new Map<string, TennisMatchRow[]>();
  const dvpCache = new Map<string, ReturnType<typeof tennisDvpProfile>>();
  const dvpBoards = new Map<string, TennisCachedDvpEvent>();
  const listPlayerIds = [
    ...new Set(
      snapshots.flatMap((snapshot) => {
        const home = lookup.find(snapshot.homeName);
        const away = lookup.find(snapshot.awayName);
        return [home?.playerId, away?.playerId].filter((id): id is string => Boolean(id));
      })
    ),
  ];
  const redisLogs = listPlayerIds.length
    ? await readTennisPlayerLogsCacheMany(listPlayerIds)
    : new Map<string, TennisMatchRow[]>();
  if (listPlayerIds.length && redisLogs.size === 0) {
    const retry = await readTennisPlayerLogsCacheMany(listPlayerIds);
    retry.forEach((games, id) => redisLogs.set(id, games));
  }
  const historyIds = listPlayerIds.filter((id) => tennisLogsNeedHistory(redisLogs.get(id)));
  if (historyIds.length) {
    const filled = await Promise.all(historyIds.map((id) => loadPlayerMatchesCached({ playerId: id })));
    historyIds.forEach((id, index) => {
      if (filled[index]?.length) redisLogs.set(id, filled[index]);
    });
  }
  const overlayReady = Boolean(getHydratedTennisOverlay()?.matches?.length);

  const matchesFor = (playerName: string, playerId: string | null): TennisMatchRow[] => {
    const key = `${playerId || ''}|${playerName.toLowerCase()}`;
    const cached = matchCache.get(key);
    if (cached) return cached;
    const fromRedis = playerId ? redisLogs.get(playerId) || [] : [];
    const rows = fromRedis.length
      ? fromRedis
      : overlayReady
        ? loadPlayerMatches({ playerId, playerName })
        : [];
    const prepared = tennisMatchesPlayed(rows);
    matchCache.set(key, prepared);
    return prepared;
  };

  const boardFor = (
    tour: TennisTour,
    tournamentName: string | null,
    stage: 'main' | 'qualifying',
    tournamentKey?: string | null
  ) => {
    const boardKey = `${tour}|${stage}|${String(tournamentKey || '').trim() || (tournamentName || '').toLowerCase()}`;
    const hit = dvpBoards.get(boardKey);
    if (hit) return hit;
    const cached =
      findCachedTennisDvpEvent(dvpStore, {
        tour,
        tournamentKey: tournamentKey || null,
        tournamentName,
        stage,
      }) ||
      findCachedTennisDvpEvent(dvpStore, {
        tour,
        tournamentKey: null,
        tournamentName,
        stage,
      });
    if (cached) {
      const prepared = ensureTennisDvpBoardRanks(cached) || cached;
      dvpBoards.set(boardKey, prepared);
      return prepared;
    }
    const extras = tennisLiveEventPlayerIds(liveEvents, tournamentKey || null, tournamentName, stage);
    const profile = tennisDvpProfile({
      tour,
      year: TENNIS_CURRENT_YEAR,
      tournamentName,
      tournamentKey: tournamentKey || null,
      window: 'last10',
      stage,
      extraPlayerIds: extras,
      liveTournamentKeys: liveEvents.keys,
      liveTournamentNames: liveEvents.names,
      includeField: true,
    });
    const board: TennisCachedDvpEvent = {
      tour,
      stage,
      bestOf: profile.bestOf,
      tournamentKey: profile.tournamentKey,
      tournamentName: profile.tournamentName,
      fieldSize: profile.fieldSize,
      topSeed: null,
      windows: {
        last10: (profile.field || []).map((row) => ({
          id: row.id,
          name: row.name,
          ioc: row.ioc,
          rankPos: row.rankPos,
          seed: row.seed ?? null,
          drawRank: row.drawRank ?? null,
          metrics: row.metrics,
        })),
      },
    };
    const last10 = board.windows.last10 || [];
    if (!last10.some((row) => row.seed != null)) {
      const assigned = tennisAssignDrawSeeds(last10, {
        stage,
        fieldSize: board.fieldSize || last10.length,
      });
      for (const row of last10) row.seed = assigned.get(row.id) ?? null;
    }
    if (!last10.some((row) => row.drawRank != null)) {
      const assigned = tennisAssignDrawRanks(last10);
      for (const row of last10) row.drawRank = assigned.get(row.id) ?? null;
    }
    board.topSeed = last10.find((row) => row.seed === 1) || null;
    const prepared = ensureTennisDvpBoardRanks(board) || board;
    dvpBoards.set(boardKey, prepared);
    return prepared;
  };

  const dvpForOpponent = (
    tour: TennisTour,
    opponentName: string,
    opponentId: string | null,
    playerId: string | null,
    tournamentName: string | null,
    tournamentKey?: string | null
  ) => {
    const stage = tennisLiveEventStage(liveEvents, {
      playerId,
      opponentId,
      tournamentKey: tournamentKey || null,
      tournamentName,
    });
    const cacheKey = `${tour}|${stage}|${String(tournamentKey || '').trim() || (tournamentName || '').toLowerCase()}|${opponentId || opponentName.toLowerCase()}`;
    const cached = dvpCache.get(cacheKey);
    if (cached && !Array.isArray(cached)) return cached;
    const extras = [
      ...tennisLiveEventPlayerIds(liveEvents, tournamentKey || null, tournamentName, stage),
      ...[opponentId, playerId]
        .map((id) => String(id || '').trim())
        .filter((id) => /^\d+$/.test(id)),
    ];
    const board = boardFor(tour, tournamentName, stage, tournamentKey);
    const livePlayer = findDvpPlayer(dvpPlayersFromBoard(board), opponentName, opponentId);
    if (!livePlayer) {
      const computed = tennisDvpProfile({
        tour,
        year: TENNIS_CURRENT_YEAR,
        opponentName,
        opponentId,
        playerId,
        tournamentName,
        tournamentKey: tournamentKey || null,
        window: 'last10',
        stage,
        extraPlayerIds: extras,
        liveTournamentKeys: liveEvents.keys,
        liveTournamentNames: liveEvents.names,
      });
      dvpCache.set(cacheKey, computed);
      return computed;
    }
    const profile = {
      tour,
      year: TENNIS_CURRENT_YEAR,
      window: 'last10' as const,
      stage,
      bestOf:
        board.bestOf ||
        tennisDvpTournamentBestOf({
          tour,
          stage,
          tournamentName: board.tournamentName || tournamentName,
        }),
      tournamentName: board.tournamentName,
      tournamentKey: board.tournamentKey,
      fieldSize: board.fieldSize,
      opponent: livePlayer
        ? {
            id: livePlayer.id,
            name: livePlayer.name,
            ioc: livePlayer.ioc,
            rankPos: livePlayer.rankPos,
            seed: livePlayer.seed ?? null,
            drawRank: livePlayer.drawRank ?? null,
          }
        : null,
      opponents: (board.windows.last10 || []).map((row) => ({
        id: row.id,
        name: row.name,
        ioc: row.ioc,
        rankPos: row.rankPos,
        seed: row.seed ?? null,
        drawRank: row.drawRank ?? null,
      })),
      topSeed: board.topSeed
        ? {
            id: board.topSeed.id,
            name: board.topSeed.name,
            ioc: board.topSeed.ioc,
            rankPos: board.topSeed.rankPos,
            seed: board.topSeed.seed ?? 1,
            drawRank: board.topSeed.drawRank ?? 1,
          }
        : null,
      metrics: livePlayer?.metrics?.length
        ? livePlayer.metrics
        : TENNIS_DVP_METRICS.map((metric) => ({
            key: metric.key,
            label: metric.label,
            pct: metric.pct,
            value: null,
            rank: null,
            matches: 0,
            fieldSize: board.fieldSize,
          })),
    };
    dvpCache.set(cacheKey, profile);
    return profile;
  };

  for (const snapshot of snapshots) {
    if (!snapshot.bookmakers?.length) continue;
    let homeMeta = lookup.find(snapshot.homeName);
    let awayMeta = lookup.find(snapshot.awayName);
    const matchTour = inferMatchTour(snapshot, homeMeta, awayMeta);
    if (matchTour) {
      homeMeta = lookup.find(snapshot.homeName, matchTour) || homeMeta;
      awayMeta = lookup.find(snapshot.awayName, matchTour) || awayMeta;
    }
    if (matchTour) {
      homeMeta = lookup.find(snapshot.homeName, matchTour) || homeMeta;
      awayMeta = lookup.find(snapshot.awayName, matchTour) || awayMeta;
    }
    const game = snapshotToGame(snapshot, matchTour, indexById.get(snapshot.matchId));
    const liveEvent = findLiveTennisEventForPlayers(liveEvents, {
      playerId: homeMeta?.playerId || null,
      opponentId: awayMeta?.playerId || null,
      tournamentName: game.tournamentName,
      tour: matchTour,
    });
    if (liveEvent?.tournamentName && game.tournamentName !== liveEvent.tournamentName) {
      game.tournamentName = liveEvent.tournamentName;
      game.surface = lookupTennisSurface(liveEvent.tournamentName, liveEvent.tournamentKey);
    }
    const liveTournamentName = game.tournamentName || null;
    const liveTournamentKey = liveEvent?.tournamentKey || null;
    if (!seenGames.has(game.gameId)) {
      seenGames.add(game.gameId);
      games.push(game);
    }
    const sides: Array<{ name: string; isHome: boolean; meta: PlayerMeta | null; opponentMeta: PlayerMeta | null }> = [
      { name: snapshot.homeName, isHome: true, meta: homeMeta, opponentMeta: awayMeta },
      { name: snapshot.awayName, isHome: false, meta: awayMeta, opponentMeta: homeMeta },
    ];
    for (const side of sides) {
      const meta = side.meta;
      const playerId = meta?.playerId || null;
      const playerName = tennisDisplayNameFor(playerId, meta?.name || side.name);
      const tour = matchTour;
      const opponent = side.isHome ? snapshot.awayName : snapshot.homeName;
      const opponentId = side.opponentMeta?.playerId || null;
      const allMatches = matchesFor(playerName, playerId);
      const recentMatches = matchesInFormWindow(allMatches);
      const h2hRows = allMatches.filter((row) => isH2hMatch(row, opponent, opponentId));
      const headshotUrl = clientTennisHeadshotUrl(
        playerId,
        resolveTennisHeadshotUrl(playerId, meta?.imageUrl || null)
      );
      const dvpProfile = dvpForOpponent(
        tour,
        opponent,
        opponentId,
        playerId,
        liveTournamentName,
        liveTournamentKey
      );
      const dvpFor = (stat: TennisPropStat): DvpFields => {
        const liveOpp = dvpProfile.opponent
          ? { ...dvpProfile.opponent, metrics: dvpProfile.metrics }
          : null;
        return (
          dashboardDvpFieldsForStat(stat, liveOpp, dvpProfile.fieldSize ?? null) || {
            dvpRating: null,
            dvpStatValue: null,
            dvpFieldSize: dvpProfile.fieldSize ?? null,
          }
        );
      };
      const playerBoard =
        dvpProfile.opponents.find((row) => row.id === playerId) ||
        dvpProfile.opponents.find(
          (row) => row.name.toLowerCase() === playerName.trim().toLowerCase()
        ) ||
        null;
      const books = australianBooksFirst(orientBooks(snapshot.bookmakers, side.isHome));
      for (const book of books) {
        data.push(
          ...rowsForBook({
            game,
            playerName,
            playerId,
            tour,
            opponent,
            opponentId,
            playerIoc: meta?.ioc || resolveTennisIoc(playerId, playerName),
            playerRank: meta?.rank ?? null,
            opponentIoc:
              side.opponentMeta?.ioc ||
              resolveTennisIoc(opponentId, opponent) ||
              dvpProfile.opponent?.ioc ||
              null,
            opponentRank: side.opponentMeta?.rank ?? null,
            playerSeed: playerBoard?.seed ?? null,
            opponentSeed: dvpProfile.opponent?.seed ?? null,
            playerDrawRank: playerBoard?.drawRank ?? null,
            opponentDrawRank: dvpProfile.opponent?.drawRank ?? null,
            book,
            playerIsHome: side.isHome,
            recentMatches,
            h2hRows,
            headshotUrl,
            dvpFor,
          })
        );
      }
    }
  }

  // Aggregate books by identity + one row per market before cache/API (never keepAllWinningLineRows).
  const primaryData = attachTennisHeadshots(finalizeTennisPropsForPaint(data));
  const filledData = fillMissingTennisOpponentIoc(primaryData);
  games.sort((a, b) => String(a.commenceTime).localeCompare(String(b.commenceTime)));
  const lastUpdated =
    snapshots.reduce((latest, row) => (row.fetchedAt > latest ? row.fetchedAt : latest), '') || null;
  const empty = filledData.length === 0;
  return {
    success: true,
    data: filledData,
    games,
    propsCount: primaryData.length,
    gamesCount: games.length,
    lastUpdated,
    nextUpdate: null,
    noTennisOdds: empty,
    noAflOdds: empty,
    ingestMessage: empty ? TENNIS_USER_NO_ODDS : null,
  };
}

export async function overlayLiveTennisDvp(
  payload: TennisPlayerPropsListPayload
): Promise<TennisPlayerPropsListPayload> {
  if (!payload.data.length) return payload;
  const store = await readTennisDvpLiveStore();
  const live = peekLiveTennisEventIndex() || {
    keys: new Set<string>(),
    names: new Set<string>(),
    playerIdsByKey: new Map<string, string[]>(),
    playerIdsByName: new Map<string, string[]>(),
    events: [],
  };
  if (!live.events.length && !store?.events?.length) return payload;
  const boards = new Map<string, TennisCachedDvpEvent>();
  const boardFor = (
    tour: TennisTour,
    tournamentName: string | null,
    tournamentKey: string | null,
    stage: 'main' | 'qualifying'
  ) => {
    const boardKey = `${tour}|${stage}|${String(tournamentKey || '').trim() || (tournamentName || '').toLowerCase()}`;
    const hit = boards.get(boardKey);
    if (hit) return hit;
    const cached =
      findCachedTennisDvpEvent(store, {
        tour,
        tournamentKey,
        tournamentName,
        stage,
      }) ||
      findCachedTennisDvpEvent(store, {
        tour,
        tournamentKey: null,
        tournamentName,
        stage,
      });
    if (cached) boards.set(boardKey, cached);
    return cached;
  };

  const data = payload.data.map((row) => {
    const tour: TennisTour =
      `${row.playerTeam || ''} ${row.homeTeamCode || ''}`.toUpperCase().includes('WTA') ? 'WTA' : 'ATP';
    const playerId = String(row.playerId || '').trim() || null;
    const opponentId = String(row.opponentId || '').trim() || null;
    const opponentName = String(row.opponent || '');
    const event = findLiveTennisEventForPlayers(live, {
      playerId,
      opponentId,
      tournamentName: row.tournamentName || null,
      tour,
    });
    const patchedName = event?.tournamentName || row.tournamentName;
    const tournamentName = event?.tournamentName || row.tournamentName || null;
    const tournamentKey = event?.tournamentKey || null;
    const stage = tennisLiveEventStage(live, {
      playerId,
      opponentId,
      tournamentKey,
      tournamentName,
    });
    const board = boardFor(event?.tour || tour, tournamentName, tournamentKey, stage);
    const boardPlayers = dvpPlayersFromBoard(board);
    const opp = findDvpPlayer(boardPlayers, opponentName, opponentId);
    const self = findDvpPlayer(boardPlayers, String(row.playerName || ''), playerId);
    const withIoc = {
      ...row,
      opponentIoc: row.opponentIoc || opp?.ioc || null,
      tournamentName: patchedName,
      playerSeed: row.playerSeed ?? self?.seed ?? null,
      opponentSeed: row.opponentSeed ?? opp?.seed ?? null,
      playerDrawRank: row.playerDrawRank ?? self?.drawRank ?? null,
      opponentDrawRank: row.opponentDrawRank ?? opp?.drawRank ?? null,
    };
    const stat = asTennisPropStat(row.statType);
    if (!stat) return withIoc;
    const next = dashboardDvpFieldsForStat(stat, opp, board?.fieldSize ?? null);
    const nextRank = typeof next?.dvpRating === 'number' && Number.isFinite(next.dvpRating) && next.dvpRating > 0;
    const prevRank = typeof row.dvpRating === 'number' && Number.isFinite(row.dvpRating) && row.dvpRating > 0;
    if (!nextRank) return withIoc;
    const prevField = Number(row.dvpFieldSize) || 0;
    const nextField = Number(next?.dvpFieldSize) || 0;
    if (prevRank && prevField > nextField) return withIoc;
    return {
      ...withIoc,
      dvpRating: next!.dvpRating,
      dvpStatValue: next!.dvpStatValue,
      dvpFieldSize: next!.dvpFieldSize,
    };
  });
  const games = payload.games.map((game) => {
    const row = data.find((item) => item.gameId === game.gameId && item.tournamentName);
    if (!row?.tournamentName || row.tournamentName === game.tournamentName) return game;
    return { ...game, tournamentName: row.tournamentName };
  });
  return { ...payload, data, games };
}

export async function bakeCachedTennisDvp(): Promise<{ props: number; withDvp: number }> {
  const cached = await readUsableTennisListCache();
  if (!cached?.data?.length) {
    return { props: 0, withDvp: 0 };
  }
  // Clear tennis DvP from list + combined snapshot (feature removed).
  const baked: TennisPlayerPropsListPayload = {
    ...cached,
    data: cached.data.map((row) => ({
      ...row,
      dvpRating: null,
      dvpStatValue: null,
      dvpFieldSize: null,
    })),
  };
  await writeTennisPlayerPropsListCache(baked);
  try {
    const { patchCombinedSnapshotTennisDvp } = await import('@/lib/combinedPropsSnapshotPaint');
    await patchCombinedSnapshotTennisDvp(baked.data);
  } catch {
    /* list cache still cleared even if combined patch fails */
  }
  return { props: baked.data.length, withDvp: 0 };
}

/** Rows repeat the same match ~10x (one per prop line); each lookup scans every upcoming fixture. */
function memoByKey<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const cache = new Map<string, R>();
  return (...args: A) => {
    const key = args.map((arg) => String(arg ?? '')).join('\u0000');
    if (cache.has(key)) return cache.get(key) as R;
    const value = fn(...args);
    cache.set(key, value);
    return value;
  };
}

function overlayUpcomingTimes(
  payload: TennisPlayerPropsListPayload,
  upcoming: Awaited<ReturnType<typeof listUniqueUpcomingTennisGames>>,
  byPlayerId?: Map<string, TennisNextGame>
): TennisPlayerPropsListPayload {
  if (!upcoming.length && !byPlayerId?.size) return payload;
  const tipFor = memoByKey(
    (gameId: string, home: string, away: string, playerId?: string | null, playerName?: string | null) =>
      tennisUpcomingTipoffFor(byPlayerId || new Map(), upcoming, {
        playerId,
        playerName,
        matchId: gameId,
        homeName: home,
        awayName: away,
      })
  );
  const liveFor = memoByKey((gameId: string, home: string, away: string, playerId?: string | null) => {
    const listed = { matchId: gameId, homeName: home, awayName: away };
    const fromPlayer = playerId ? byPlayerId?.get(String(playerId).trim()) : undefined;
    const hit =
      (fromPlayer && tennisListedMatchupIsPlayersNextGame(listed, fromPlayer) ? fromPlayer : null) ||
      tennisFindUpcomingForListedMatch(upcoming, listed);
    return Boolean(hit?.live && tennisListedMatchupIsPlayersNextGame(listed, hit));
  });
  const games = payload.games.map((game) => {
    const tip = tipFor(game.gameId, game.homeTeam, game.awayTeam);
    const live = liveFor(game.gameId, game.homeTeam, game.awayTeam);
    if ((tip && tip !== game.commenceTime) || Boolean(game.live) !== live) {
      return { ...game, commenceTime: tip || game.commenceTime, live };
    }
    return game;
  });
  const data = payload.data.map((row) => {
    const tip = tipFor(row.gameId, row.homeTeam, row.awayTeam, row.playerId, row.playerName);
    const live = liveFor(row.gameId, row.homeTeam, row.awayTeam, row.playerId);
    const gameDate = (row as TennisListPropRow & { gameDate?: string }).gameDate;
    const needTime = Boolean(tip && (tip !== row.commenceTime || (gameDate && tip !== gameDate)));
    if (needTime || Boolean(row.live) !== live) {
      return {
        ...row,
        commenceTime: tip || row.commenceTime,
        ...(gameDate != null || tip ? { gameDate: tip || gameDate || row.commenceTime } : {}),
        live,
      };
    }
    return row;
  });
  return { ...payload, games, data };
}

function dropStaleTennisListRows(
  payload: TennisPlayerPropsListPayload,
  upcoming: Awaited<ReturnType<typeof listUniqueUpcomingTennisGames>>,
  byPlayerId?: Map<string, TennisNextGame>
): TennisPlayerPropsListPayload {
  const players = byPlayerId || new Map<string, TennisNextGame>();
  const forPlayer = memoByKey((playerId: string | null | undefined, playerName: string | null | undefined) =>
    upcomingForPropRow({ playerId, playerName } as TennisListPropRow, players)
  );
  const forListed = memoByKey((matchId: string, homeName: string, awayName: string) =>
    tennisFindUpcomingForListedMatch(upcoming, { matchId, homeName, awayName })
  );
  const data = payload.data.filter((row) => {
    const commenceTime =
      row.commenceTime || (row as TennisListPropRow & { gameDate?: string }).gameDate;
    const next = forPlayer(row.playerId, row.playerName) || forListed(row.gameId, row.homeTeam, row.awayTeam);
    if (next || upcoming.length) {
      return tennisOddsMatchStillOnBoard({
        homeName: row.homeTeam,
        awayName: row.awayTeam,
        matchId: row.gameId,
        commenceTime,
        live: row.live,
        playerNextGame: next,
        dropConfirmedLive: true,
      });
    }
    return tennisOddsMatchStillOnBoard({
      homeName: row.homeTeam,
      awayName: row.awayTeam,
      matchId: row.gameId,
      commenceTime,
      live: row.live,
      dropConfirmedLive: true,
    });
  });
  const gameIds = new Set(data.map((row) => row.gameId));
  const games = payload.games.filter(
    (game) =>
      gameIds.has(game.gameId) &&
      tennisOddsMatchStillOnBoard({
        homeName: game.homeTeam,
        awayName: game.awayTeam,
        matchId: game.gameId,
        commenceTime: game.commenceTime,
        live: game.live,
        dropConfirmedLive: true,
        playerNextGame: forListed(game.gameId, game.homeTeam, game.awayTeam),
      })
  );
  const empty = data.length === 0;
  return {
    ...payload,
    data,
    games,
    propsCount: data.length,
    gamesCount: games.length,
    noTennisOdds: empty,
    noAflOdds: empty,
    ingestMessage: empty ? TENNIS_USER_NO_ODDS : payload.ingestMessage,
  };
}

function upcomingNameKey(name: string): string {
  return `name:${name.trim().toLowerCase()}`;
}

function upcomingForPropRow(
  row: TennisListPropRow,
  byPlayerId: Map<string, TennisNextGame>
): TennisNextGame | null {
  const id = String(row.playerId || '').trim();
  if (id && byPlayerId.has(id)) return byPlayerId.get(id) || null;
  const name = String(row.playerName || '').trim();
  if (!name) return null;
  const named = byPlayerId.get(upcomingNameKey(name));
  if (named) return named;
  for (const game of byPlayerId.values()) {
    if (tennisIdentityMatch(game.opponent, name)) continue;
    if (tennisIdentityMatch(game.homeName, name) || tennisIdentityMatch(game.awayName, name)) {
      return game;
    }
  }
  return null;
}

function overlayUpcomingOpponentMeta(
  payload: TennisPlayerPropsListPayload,
  byPlayerId: Map<string, TennisNextGame>
): TennisPlayerPropsListPayload {
  if (!byPlayerId.size) return payload;
  const forPlayer = memoByKey((playerId: string | null | undefined, playerName: string | null | undefined) =>
    upcomingForPropRow({ playerId, playerName } as TennisListPropRow, byPlayerId)
  );
  const data = payload.data.map((row) => {
    const next = forPlayer(row.playerId, row.playerName);
    if (!next) return row;
    const opponent = String(row.opponent || '').trim();
    const sameOpponent =
      !opponent ||
      opponent.toLowerCase() === String(next.opponent || '').trim().toLowerCase() ||
      tennisIdentityMatch(opponent, next.opponent);
    if (!sameOpponent) return row;
    let patched = row;
    if (next.opponentIoc) patched = { ...patched, opponentIoc: next.opponentIoc };
    // World rank is applied later from standings; upcoming ranks can be stale disk values.
    if (next.opponentId) patched = { ...patched, opponentId: next.opponentId };
    if (opponent && next.tournamentName && next.tournamentName !== row.tournamentName) {
      patched = {
        ...patched,
        tournamentName: next.tournamentName,
        surface: next.surface || lookupTennisSurface(next.tournamentName, next.tournamentKey) || patched.surface,
        // Ranks were taken from the wrong tournament's field; the live DvP overlay refills them.
        dvpRating: null,
        dvpStatValue: null,
        dvpFieldSize: null,
        playerSeed: null,
        opponentSeed: null,
        playerDrawRank: null,
        opponentDrawRank: null,
      };
    }
    return patched;
  });
  if (data === payload.data) return payload;
  const nameByGame = new Map(data.map((row) => [row.gameId, row.tournamentName] as const));
  const games = payload.games.map((game) => {
    const name = nameByGame.get(game.gameId);
    return name && name !== game.tournamentName
      ? { ...game, tournamentName: name, surface: lookupTennisSurface(name) || game.surface }
      : game;
  });
  return { ...payload, data: fillMissingTennisOpponentIoc(data), games };
}

type TennisRankRoster = {
  players?: Array<{ playerId: string; name: string; ioc: string | null; rank: number | null }>;
  standings?: {
    ATP?: Array<{ playerId: string; name: string; ioc: string | null; pos?: number | null }>;
    WTA?: Array<{ playerId: string; name: string; ioc: string | null; pos?: number | null }>;
  };
};

/**
 * One world-rank source for every player and opponent on the board.
 * Prefer live Redis standings (freshest), then Redis player.rank, then the committed ranks file.
 * Falls back to name match when id is missing so the Rank column is never blank when we know them.
 */
function applyListWorldRanks(
  payload: TennisPlayerPropsListPayload,
  roster: TennisRankRoster | null | undefined
): TennisPlayerPropsListPayload {
  const standingById = new Map<string, number>();
  const standingByName: Array<{ name: string; pos: number }> = [];
  for (const row of [...(roster?.standings?.ATP || []), ...(roster?.standings?.WTA || [])]) {
    const id = String(row.playerId || '').trim();
    const pos = Number(row.pos);
    if (!(Number.isFinite(pos) && pos > 0)) continue;
    if (id) standingById.set(id, pos);
    const name = String(row.name || '').trim();
    if (name) standingByName.push({ name, pos });
  }
  const playerRankById = new Map<string, number>();
  const playerRankByName: Array<{ name: string; rank: number }> = [];
  for (const player of roster?.players || []) {
    const id = String(player.playerId || '').trim();
    const rank = Number(player.rank);
    if (!(Number.isFinite(rank) && rank > 0)) continue;
    if (id) playerRankById.set(id, rank);
    const name = String(player.name || '').trim();
    if (name) playerRankByName.push({ name, rank });
  }
  const fallback = loadTennisDisplayRanks();
  const rankByName = (name: string | null | undefined): number | null => {
    const want = String(name || '').trim();
    if (!want) return null;
    const wantLower = want.toLowerCase();
    const standingExact = standingByName.find((row) => row.name.toLowerCase() === wantLower);
    if (standingExact) return standingExact.pos;
    const standingHits = standingByName.filter((row) => tennisIdentityMatch(row.name, want));
    if (standingHits.length === 1) return standingHits[0]!.pos;
    const rosterExact = playerRankByName.find((row) => row.name.toLowerCase() === wantLower);
    if (rosterExact) return rosterExact.rank;
    const rosterHits = playerRankByName.filter((row) => tennisIdentityMatch(row.name, want));
    if (rosterHits.length === 1) return rosterHits[0]!.rank;
    return null;
  };
  const rankFor = (
    id: string | null | undefined,
    name: string | null | undefined,
    current: number | null | undefined
  ): number | null => {
    const key = String(id || '').trim();
    if (key) {
      if (standingById.has(key)) return standingById.get(key)!;
      if (playerRankById.has(key)) return playerRankById.get(key)!;
      if (fallback.has(key)) return fallback.get(key)!;
    }
    const byName = rankByName(name);
    if (byName != null) return byName;
    const cur = Number(current);
    return Number.isFinite(cur) && cur > 0 ? cur : null;
  };
  let changed = false;
  const data = payload.data.map((row) => {
    const playerRank = rankFor(row.playerId, row.playerName, row.playerRank);
    const opponentRank = rankFor(row.opponentId, row.opponent, row.opponentRank);
    if (playerRank === row.playerRank && opponentRank === row.opponentRank) return row;
    changed = true;
    return { ...row, playerRank, opponentRank };
  });
  return changed ? { ...payload, data } : payload;
}

function overlayRosterOpponentMeta(
  payload: TennisPlayerPropsListPayload,
  roster: TennisRankRoster | null | undefined
): TennisPlayerPropsListPayload {
  const players = roster?.players || [];
  const ranked = [...(roster?.standings?.ATP || []), ...(roster?.standings?.WTA || [])];
  if (!players.length && !ranked.length) return payload;
  const iocFor = memoByKey((
    id: string | null,
    name: string,
    fallbackIoc?: string | null
  ): { ioc: string | null; id: string | null; rank: number | null } | null => {
    const byId = id ? players.find((player) => player.playerId === id) : null;
    const idAgrees =
      Boolean(byId) &&
      (!name ||
        byId!.name.toLowerCase() === name.toLowerCase() ||
        tennisIdentityMatch(byId!.name, name));
    const nameHits = name ? players.filter((player) => tennisIdentityMatch(player.name, name)) : [];
    const hit =
      (idAgrees ? byId : null) ||
      nameHits.find((player) => player.name.toLowerCase() === name.toLowerCase()) ||
      (nameHits.length === 1 ? nameHits[0] : null);
    const rankedHit =
      (hit?.playerId && ranked.find((row) => row.playerId === hit.playerId)) ||
      (idAgrees && id && ranked.find((row) => row.playerId === id)) ||
      (name
        ? ranked.filter((row) => tennisIdentityMatch(row.name, name)).length === 1
          ? ranked.find((row) => tennisIdentityMatch(row.name, name))
          : null
        : null);
    const resolvedId = hit?.playerId || rankedHit?.playerId || id || null;
    const ioc = hit?.ioc || rankedHit?.ioc || fallbackIoc || resolveTennisIoc(resolvedId, name);
    if (!ioc && !resolvedId) return null;
    const standingPos = rankedHit?.pos != null && Number(rankedHit.pos) > 0 ? Number(rankedHit.pos) : null;
    return {
      ioc: ioc || null,
      id: resolvedId,
      // Standings position beats a stale player.rank on the roster row.
      rank: standingPos ?? hit?.rank ?? null,
    };
  });
  const data = payload.data.map((row) => {
    const found = iocFor(String(row.opponentId || '').trim() || null, String(row.opponent || '').trim(), row.opponentIoc);
    if (!found) return row;
    return {
      ...row,
      opponentIoc: row.opponentIoc || found.ioc,
      opponentId: row.opponentId || found.id,
      opponentRank: found.rank ?? row.opponentRank,
    };
  });
  return { ...payload, data };
}

function filterTennisListByTour(
  payload: TennisPlayerPropsListPayload,
  tour: TennisTour | null
): TennisPlayerPropsListPayload {
  if (!tour) return payload;
  const data = payload.data.filter((row) => String(row.playerTeam || '').toUpperCase() === tour);
  const gameIds = new Set(data.map((row) => row.gameId));
  const games = payload.games.filter(
    (game) => gameIds.has(game.gameId) || String(game.homeTeamCode || '').toUpperCase() === tour
  );
  const empty = data.length === 0;
  return {
    ...payload,
    data,
    games,
    propsCount: data.length,
    gamesCount: games.length,
    noTennisOdds: empty,
    noAflOdds: empty,
    ingestMessage: empty ? TENNIS_USER_NO_ODDS : payload.ingestMessage,
  };
}

export async function applyTennisListLiveOverlay(
  payload: TennisPlayerPropsListPayload
): Promise<TennisPlayerPropsListPayload> {
  let next = payload;
  let roster: TennisRankRoster | null = null;
  try {
    const byPlayerId = await listUpcomingTennisByPlayer({ waitForFresh: false });
    const upcoming = await listUniqueUpcomingTennisGames({ waitForFresh: false });
    next = overlayUpcomingTimes(next, upcoming, byPlayerId);
    next = dropStaleTennisListRows(next, upcoming, byPlayerId);
    next = overlayUpcomingOpponentMeta(next, byPlayerId);
  } catch {
    /* keep snapshot times if upcoming is cold */
    next = dropStaleTennisListRows(next, [], undefined);
  }
  try {
    roster = await readTennisRosterCache();
    next = overlayRosterOpponentMeta(next, roster);
  } catch {
    /* keep baked identity if roster is cold */
  }
  // Tennis DvP is unused in product — strip ranks (and skip live overlay) so props never show it.
  next = {
    ...next,
    data: next.data.map((row) => ({
      ...row,
      dvpRating: null,
      dvpStatValue: null,
      dvpFieldSize: null,
    })),
  };
  next = { ...next, data: fillMissingTennisOpponentIoc(fillRosterFlags(next.data)) };
  // Last: one world-rank pass so player and opponent badges match (Redis standings first).
  const ranked = applyListWorldRanks(next, roster);
  return { ...ranked, data: stripJunkTennisPlayerGameRows(ranked.data) };
}

let listBuildInflight: Promise<TennisPlayerPropsListPayload> | null = null;

function tennisPayloadStillOnBoard(payload: TennisPlayerPropsListPayload): TennisPlayerPropsListPayload {
  const data = (payload.data || []).filter((row) =>
    tennisCommenceTimeStillOnBoard(row.commenceTime || (row as TennisListPropRow & { gameDate?: string }).gameDate)
  );
  const gameIds = new Set(data.map((row) => row.gameId));
  const games = (payload.games || []).filter(
    (game) => gameIds.has(game.gameId) || tennisCommenceTimeStillOnBoard(game.commenceTime)
  );
  const empty = data.length === 0;
  return {
    ...payload,
    data,
    games,
    propsCount: data.length,
    gamesCount: games.length,
    noTennisOdds: empty,
    noAflOdds: empty,
    ingestMessage: empty ? TENNIS_USER_NO_ODDS : payload.ingestMessage,
  };
}

function emptyTennisListPayload(): TennisPlayerPropsListPayload {
  return {
    success: true,
    data: [],
    games: [],
    propsCount: 0,
    gamesCount: 0,
    lastUpdated: null,
    nextUpdate: null,
    noTennisOdds: true,
    noAflOdds: true,
    ingestMessage: TENNIS_USER_NO_ODDS,
  };
}

async function loadTennisPlayerPropsList(refresh?: boolean): Promise<TennisPlayerPropsListPayload> {
  if (!refresh) {
    const cached = await readUsableTennisListCache();
    if (cached?.data?.length) {
      let next: TennisPlayerPropsListPayload = cached;
      try {
        const filtered = await applyTennisListLiveOverlay(cached);
        // A cold upcoming feed must not wipe a cached board and then rebuild on the request.
        if (filtered.data.length) next = filtered;
      } catch {
        next = cached;
      }
      const live = tennisPayloadStillOnBoard(next.data.length ? next : cached);
      if (live.data.length) {
        const data = attachTennisHeadshots(live.data);
        return data === live.data ? live : { ...live, data };
      }
    }
    // Props page and combined read the cron-built cache only. Rebuilding here stalls ATP/WTA.
    return emptyTennisListPayload();
  }
  if (listBuildInflight) return listBuildInflight;
  listBuildInflight = (async () => {
    let payload = await buildTennisPlayerPropsList();
    const builtCount = payload.data.length;
    if (payload.data.length > 0) {
      payload = await applyTennisListLiveOverlay(payload);
    }
    if (payload.data.length > 0) {
      await writeTennisPlayerPropsListCache(payload);
      try {
        await upsertCombinedSnapshotTennisFromList(payload);
      } catch {
        /* the tennis list is already saved */
      }
      return payload;
    }
    if (builtCount > 0) {
      // Overlay filtered every row (e.g. transient upcoming miss). Never publish an empty
      // board over a healthy cache — that is what made Challenger props vanish mid-session.
      const previous = await readUsableTennisListCache();
      if (previous?.data.length) {
        try {
          const filtered = await applyTennisListLiveOverlay(previous);
          if (filtered.data.length) {
            const data = attachTennisHeadshots(filtered.data);
            return data === filtered.data ? filtered : { ...filtered, data };
          }
        } catch {
          return previous;
        }
        return previous;
      }
      const empty = {
        ...payload,
        data: [] as TennisListPropRow[],
        games: [] as TennisListGame[],
        propsCount: 0,
        gamesCount: 0,
        noTennisOdds: true,
        noAflOdds: true,
        ingestMessage: TENNIS_USER_NO_ODDS,
      };
      try {
        await deleteTennisPlayerPropsListCache();
        await upsertCombinedSnapshotTennisFromList(empty);
      } catch {
        /* empty board is still returned */
      }
      return empty;
    }
    const previous = await readUsableTennisListCache();
    if (previous?.data.length) {
      try {
        const filtered = await applyTennisListLiveOverlay(previous);
        if (filtered.data.length) {
          const data = attachTennisHeadshots(filtered.data);
          return data === filtered.data ? filtered : { ...filtered, data };
        }
      } catch {
        return previous;
      }
    }
    return payload;
  })().finally(() => {
    listBuildInflight = null;
  });
  return listBuildInflight;
}

function rosterHitForListedName(
  players: TennisPlayer[],
  playersById: Map<string, TennisPlayer>,
  name: string | null | undefined,
  id: string | null | undefined
) {
  const wantId = String(id || '').trim();
  const label = String(name || '').trim();
  const byId = wantId ? playersById.get(wantId) || null : null;
  if (byId && label && !tennisIdentityMatch(byId.name, label)) return byId.ioc ? byId : null;
  if (byId?.ioc) return byId;
  const hits = label ? players.filter((player) => player.ioc && tennisIdentityMatch(player.name, label)) : [];
  const cluster = tennisSamePersonRecords(hits);
  if (!cluster) return null;
  return (
    [...cluster].sort((a, b) => (a.rank ?? 99999) - (b.rank ?? 99999))[0] || cluster[0]
  );
}

/** Cached list rows often keep a blank country even when the roster has one, and odds-abbreviated names. */
function fillRosterFlags(rows: TennisListPropRow[]): TennisListPropRow[] {
  if (!rows.length) return rows;
  // On Vercel the compiled api-tennis roster is absent; still expand names from the committed id map.
  const players = loadTennisPlayers();
  const playersById = new Map(players.map((player) => [player.playerId, player]));
  const hits = new Map<string, TennisPlayer | null>();
  const hitFor = (name: string | null | undefined, id: string | null | undefined) => {
    if (!players.length) return null;
    const key = `${String(id || '').trim()}|${String(name || '').trim()}`;
    if (!hits.has(key)) hits.set(key, rosterHitForListedName(players, playersById, name, id));
    return hits.get(key) ?? null;
  };
  return rows.map((row) => {
    const player = hitFor(row.playerName, row.playerId);
    const opponent = hitFor(row.opponent, row.opponentId);
    let next = row;
    if (player) {
      next = {
        ...next,
        playerName: preferFullTennisName(next.playerName, player.name),
        playerId: next.playerId || player.playerId,
        playerIoc: next.playerIoc || player.ioc,
        playerRank: next.playerRank ?? player.rank ?? null,
      };
    }
    if (opponent) {
      next = {
        ...next,
        opponent: preferFullTennisName(String(next.opponent || ''), opponent.name),
        opponentId: next.opponentId || opponent.playerId,
        opponentIoc: next.opponentIoc || opponent.ioc,
        opponentRank: next.opponentRank ?? opponent.rank ?? null,
      };
    }
    // Committed full-name map: production Redis often stores "A. Michelsen" with the right id.
    next = {
      ...next,
      playerName: tennisDisplayNameFor(next.playerId, next.playerName),
      opponent: tennisDisplayNameFor(next.opponentId, String(next.opponent || '')),
    };
    return next;
  });
}

function tagTennisRows(rows: TennisListPropRow[]): TennisListPropRow[] {
  return rows
    .filter((row) => {
      const tag = (row as TennisListPropRow & { sportSource?: string }).sportSource;
      return !tag || tag === 'atp' || tag === 'wta';
    })
    .map((row) => {
      const tour = String(row.playerTeam || row.homeTeamCode || '').toUpperCase() === 'WTA' ? 'wta' : 'atp';
      const current = (row as TennisListPropRow & { sportSource?: string }).sportSource;
      return current === tour ? row : { ...row, sportSource: tour };
    });
}

export async function getTennisPlayerPropsList(opts?: {
  refresh?: boolean;
  tour?: TennisTour | null;
}): Promise<TennisPlayerPropsListPayload> {
  const tour = opts?.tour === 'ATP' || opts?.tour === 'WTA' ? opts.tour : null;
  const payload = filterTennisListByTour(await loadTennisPlayerPropsList(opts?.refresh), tour);
  let roster: TennisRankRoster | null = null;
  try {
    roster = await readTennisRosterCache();
  } catch {
    roster = null;
  }
  try {
    const overlaid = await overlayLiveTennisDvp(payload);
    const cleared = {
      ...overlaid,
      data: overlaid.data.map((row) => ({
        ...row,
        dvpRating: null,
        dvpStatValue: null,
        dvpFieldSize: null,
      })),
    };
    const ranked = applyListWorldRanks(
      { ...cleared, data: fillMissingTennisOpponentIoc(fillRosterFlags(cleared.data)) },
      roster
    );
    return { ...ranked, data: tagTennisRows(ranked.data) };
  } catch {
    const cleared = {
      ...payload,
      data: payload.data.map((row) => ({
        ...row,
        dvpRating: null,
        dvpStatValue: null,
        dvpFieldSize: null,
      })),
    };
    const ranked = applyListWorldRanks(
      { ...cleared, data: fillMissingTennisOpponentIoc(fillRosterFlags(cleared.data)) },
      roster
    );
    return { ...ranked, data: tagTennisRows(ranked.data) };
  }
}

/** Last 10 matches for one player's prop stat (oldest first), as counted by the list's L10. */
export async function tennisRecentStatGames(
  playerId: string,
  statType: string
): Promise<Array<{ date: string | null; opponent: string; value: number; advanced: number | null; advancedWeight: number | null }>> {
  const stat = asTennisPropStat(statType);
  if (!stat || !playerId) return [];
  let rows = (await readTennisPlayerLogsCacheMany([playerId])).get(playerId) ?? [];
  if (tennisLogsNeedHistory(rows)) {
    const filled = await loadPlayerMatchesCached({ playerId });
    if (filled?.length) rows = filled;
  }
  return matchesInFormWindow(tennisMatchesPlayed(rows))
    .slice(-10)
    .flatMap((row) => {
      const value = statValue(row, stat);
      if (value == null || !Number.isFinite(value)) return [];
      // Hold %: service games won / service games played, weighted by games served.
      const served = Number(row.serveGames);
      const held = Number(row.serviceGamesWon);
      const hasHold = Number.isFinite(served) && served > 0 && Number.isFinite(held) && held >= 0 && held <= served;
      return [
        {
          date: row.date,
          opponent: row.opponent,
          value,
          advanced: hasHold ? (held / served) * 100 : null,
          advancedWeight: hasHold ? served : null,
        },
      ];
    });
}
