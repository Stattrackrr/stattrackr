import { NextRequest } from 'next/server';
import sharedCache from '@/lib/sharedCache';
import type { CombinedPlayerProp, CombinedPropsSnapshot } from '@/lib/combinedPropsSnapshotTypes';
import { propsSportFromTennisTour } from '@/lib/nbaConstants';
import { compareDefaultPropRank } from '@/lib/props/defaultRank';
import { KEY_STAT_LABEL, type BoardKeyStat, type BoardPreviewSport, type BoardTopProp, type RecentGame } from '@/lib/boardPreview/types';

/**
 * Today's top prop per sport for the plan page, picked exactly like the props board's
 * default order (the same row a free account sees), plus the player's last 10 games.
 */

const CACHE_PREFIX = 'board_preview_top_v3';
const CACHE_TTL_SECONDS = 10 * 60;
/** A game that started within this window still counts as today's board. */
const STARTED_GRACE_MS = 3 * 60 * 60 * 1000;
const RECENT_GAMES_TIMEOUT_MS = 4000;
/** Only production writes the shared cache, so local runs never touch it. */
const CACHE_WRITES = process.env.NODE_ENV === 'production';
/** Win/lose markets have no per-game stat to chart. */
const NON_STAT_MARKETS = new Set(['moneyline', 'spread', 'anytime_goal_scorer']);

const MARKET_LABELS: Record<string, string> = {
  PTS: 'Points',
  REB: 'Rebounds',
  AST: 'Assists',
  THREES: '3-Pointers',
  PRA: 'Pts + Reb + Ast',
  PR: 'Pts + Reb',
  PA: 'Pts + Ast',
  RA: 'Reb + Ast',
  points: 'Points',
  rebounds: 'Rebounds',
  assists: 'Assists',
  threeMade: '3-Pointers',
  pra: 'Pts + Reb + Ast',
  pr: 'Pts + Reb',
  pa: 'Pts + Ast',
  ra: 'Reb + Ast',
  disposals: 'Disposals',
  disposals_over: 'Disposals',
  goals_over: 'Goals',
  SHOTS: 'Shots',
  SOT: 'Shots on target',
  GOALS: 'Goals',
  TACKLES: 'Tackles',
  FOULS: 'Fouls',
  'FOULS DRAWN': 'Fouls drawn',
  SAVES: 'Saves',
  CARDS: 'Cards',
  totalGames: 'Total games',
  gamesWon: 'Games won',
  gamesLost: 'Opp games won',
  totalSets: 'Total sets',
  setsWon: 'Sets won',
};

export function marketLabel(statType: string): string {
  return MARKET_LABELS[statType] ?? statType;
}

/** "+125" → 2.25, "-150" → 1.67, "1.87" → 1.87. */
export function decimalPrice(odds: string | null | undefined): number | null {
  const raw = String(odds ?? '').trim();
  if (!raw || raw === 'N/A') return null;
  const n = Number(raw.replace(/[^0-9.+-]/g, ''));
  if (!Number.isFinite(n) || n === 0) return null;
  let decimal: number;
  if (raw.startsWith('+') || n >= 100) decimal = 1 + n / 100;
  else if (n <= -100) decimal = 1 + 100 / Math.abs(n);
  else decimal = n;
  return decimal > 1 ? Math.round(decimal * 100) / 100 : null;
}

type SportRows = Record<BoardPreviewSport, CombinedPlayerProp[]>;

/** Split the combined board into the six sports the survey offers. */
export function rowsBySport(snapshot: CombinedPropsSnapshot): SportRows {
  const tennis = snapshot.tennis?.props ?? [];
  return {
    nba: snapshot.nba?.props ?? [],
    nbl: snapshot.nbl?.props ?? [],
    afl: snapshot.afl?.props ?? [],
    soccer: snapshot.soccer?.props ?? [],
    atp: tennis.filter((row) => propsSportFromTennisTour(row.team || row.homeTeamCode) === 'atp'),
    wta: tennis.filter((row) => propsSportFromTennisTour(row.team || row.homeTeamCode) === 'wta'),
  };
}

/**
 * The board's #1 stat prop. Upcoming games first; with no games left today it falls back
 * to the latest slate so the preview never shows an empty board.
 */
export function pickTopProp(
  rows: CombinedPlayerProp[],
  nowMs = Date.now()
): { prop: CombinedPlayerProp; upcoming: boolean } | null {
  const usable = rows.filter(
    (row) =>
      row.playerName &&
      Number.isFinite(row.line) &&
      !NON_STAT_MARKETS.has(row.statType) &&
      decimalPrice(row.overOdds) != null &&
      (row.last10HitRate?.total ?? 0) > 0
  );
  if (!usable.length) return null;
  const upcoming = usable.filter((row) => {
    const start = Date.parse(row.gameDate || '');
    return !Number.isFinite(start) || start >= nowMs - STARTED_GRACE_MS;
  });
  const pool = upcoming.length ? upcoming : usable;
  const prop = [...pool].sort(compareDefaultPropRank)[0];
  return { prop, upcoming: upcoming.length > 0 };
}

/**
 * The sport's key stat (usage, CBA %, rating, hold %) averaged over the games that have it,
 * weighted where a game says so (tennis: by service games, so it's held ÷ served overall).
 */
export function averageKeyStat(sport: BoardPreviewSport, games: RecentGame[]): BoardKeyStat | null {
  let sum = 0;
  let weight = 0;
  for (const game of games) {
    if (typeof game.advanced !== 'number' || !Number.isFinite(game.advanced)) continue;
    const w = typeof game.advancedWeight === 'number' && game.advancedWeight > 0 ? game.advancedWeight : 1;
    sum += game.advanced * w;
    weight += w;
  }
  if (!weight) return null;
  const { label, suffix } = KEY_STAT_LABEL[sport];
  return { label, suffix, value: Math.round((sum / weight) * 10) / 10 };
}

/** L10 / L5 hit rates and L10 average from a player's games (oldest first). Over = value above the line. */
export function formFromGames(games: RecentGame[], line: number, sport: BoardPreviewSport = 'nba') {
  const hitRate = (list: RecentGame[]) => ({ hits: list.filter((g) => g.value > line).length, total: list.length });
  const last10 = games.slice(-10);
  return {
    last10: hitRate(last10),
    last5: hitRate(games.slice(-5)),
    last10Avg: Math.round((last10.reduce((sum, g) => sum + g.value, 0) / last10.length) * 10) / 10,
    keyStat: averageKeyStat(sport, last10),
  };
}

function withTimeout<T>(promise: Promise<T>, fallback: T, ms = RECENT_GAMES_TIMEOUT_MS): Promise<T> {
  return Promise.race([promise.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

async function recentGamesFor(sport: BoardPreviewSport, prop: CombinedPlayerProp, appUrl: string): Promise<RecentGame[]> {
  switch (sport) {
    case 'nba': {
      const { nbaRecentStatGames } = await import('@/lib/nba/dash/playerPropsList');
      return nbaRecentStatGames(prop.playerId, prop.statType);
    }
    case 'nbl': {
      const { nblRecentStatGames } = await import('@/lib/nbl/playerPropsList');
      return nblRecentStatGames(prop.playerId, prop.statType);
    }
    case 'soccer': {
      const { soccerRecentStatGames } = await import('@/lib/soccer/playerPropsList');
      return soccerRecentStatGames(prop.playerId, prop.statType);
    }
    case 'atp':
    case 'wta': {
      const { tennisRecentStatGames } = await import('@/lib/tennis/playerPropsList');
      return tennisRecentStatGames(prop.playerId, prop.statType);
    }
    case 'afl': {
      const { aflRecentStatGames } = await import('@/lib/aflPropStatsCache');
      return aflRecentStatGames(appUrl, prop.playerName, prop.playerTeam || prop.team, prop.statType);
    }
  }
}

function headshotFor(prop: CombinedPlayerProp, appUrl: string): string | null {
  const url = String(prop.headshotUrl || '').trim();
  if (!url) return null;
  if (url.startsWith('/')) return `${appUrl}${url}`;
  return url.startsWith('https://') ? url : null;
}

export async function buildTopProp(
  sport: BoardPreviewSport,
  rows: CombinedPlayerProp[],
  appUrl: string,
  nowMs = Date.now()
): Promise<BoardTopProp | null> {
  const picked = pickTopProp(rows, nowMs);
  if (!picked) return null;
  const { prop, upcoming } = picked;
  const games = (await withTimeout(recentGamesFor(sport, prop, appUrl), [] as RecentGame[])).slice(-10);
  // Hit rates come from the same games the chart draws, so the numbers always match the bars.
  const form = games.length ? formFromGames(games, prop.line, sport) : null;
  return {
    sport,
    playerName: prop.playerName,
    team: String(prop.playerTeam || prop.team || ''),
    opponent: String(prop.opponent || ''),
    market: marketLabel(prop.statType),
    line: prop.line,
    overPrice: decimalPrice(prop.overOdds),
    bookmaker: prop.bookmaker || null,
    gameDate: prop.gameDate || null,
    headshotUrl: headshotFor(prop, appUrl),
    last10: form ? form.last10 : (prop.last10HitRate ?? null),
    last5: form ? form.last5 : (prop.last5HitRate ?? null),
    seasonAvg: prop.seasonAvg ?? null,
    last10Avg: form ? form.last10Avg : (prop.last10Avg ?? null),
    opponentRank: prop.dvpRating != null && prop.dvpRating > 0 ? prop.dvpRating : null,
    opponentFieldSize: prop.dvpFieldSize ?? null,
    keyStat: form?.keyStat ?? null,
    upcoming,
    games,
  };
}

/** The same board the props page paints (cache-only, never rebuilds). */
async function loadBoard(): Promise<CombinedPropsSnapshot | null> {
  const { GET } = await import('@/app/api/props/combined/route');
  const res = await GET(new NextRequest('http://internal/api/props/combined'));
  if (!res.ok) return null;
  const body = (await res.json()) as CombinedPropsSnapshot & { success?: boolean };
  return body?.success === false ? null : body;
}

/** Top prop per requested sport, cached per sport for 10 minutes. */
export async function getBoardTopProps(sports: BoardPreviewSport[], appUrl: string): Promise<BoardTopProp[]> {
  const out = new Map<BoardPreviewSport, BoardTopProp | null>();
  const misses: BoardPreviewSport[] = [];
  await Promise.all(
    sports.map(async (sport) => {
      const cached = await sharedCache.getJSON<{ prop: BoardTopProp | null }>(`${CACHE_PREFIX}:${sport}`).catch(() => null);
      if (cached && typeof cached === 'object' && 'prop' in cached) out.set(sport, cached.prop);
      else misses.push(sport);
    })
  );
  if (misses.length) {
    const board = await loadBoard();
    const bySport = board ? rowsBySport(board) : null;
    await Promise.all(
      misses.map(async (sport) => {
        const prop = bySport ? await buildTopProp(sport, bySport[sport], appUrl) : null;
        out.set(sport, prop);
        // Only cache a real answer; an empty board retries on the next visit.
        if (bySport && CACHE_WRITES) await sharedCache.setJSON(`${CACHE_PREFIX}:${sport}`, { prop }, CACHE_TTL_SECONDS).catch(() => undefined);
      })
    );
  }
  return sports.map((sport) => out.get(sport)).filter((prop): prop is BoardTopProp => Boolean(prop));
}
