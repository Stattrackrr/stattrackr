/**
 * Soccer player-prop line movement from odds-api.net warm snapshots.
 * Milestone-heavy: tracks the "main" over threshold (closest to even money) per book/stat.
 */

import sharedCache from '@/lib/sharedCache';
import { nbaAmericanToDecimal, type NbaPropEntry } from '@/lib/nba/dash/oddsTypes';
import {
  normalizeSoccerOddsPlayerName,
  type SoccerOddsNetGame,
} from '@/lib/soccer/oddsApiNet';

const REDIS_PREFIX = 'soccer:oddsnet:moves:v1:';
const REDIS_INDEX_KEY = 'soccer:oddsnet:moves:index:v1';
const REDIS_TTL_SECONDS = 45 * 24 * 60 * 60;
const INDEX_KEEP = 400;

export const SOCCER_LINE_MOVEMENT_STATS = [
  'total_shots',
  'shots_on_target',
  'goals',
  'assists',
  'tackles_won',
  'fouls_committed',
  'goalkeeper_saves',
  'yellow_cards',
] as const;

/** [epoch seconds, line, over decimal, under decimal] */
type MovePoint = [number, number, number | null, number | null];

type MovesDoc = {
  v: 1;
  gameKey: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  updatedAt: string;
  players: Record<string, string>;
  series: Record<string, MovePoint[]>;
};

type TrackedLine = {
  book: string;
  player: string;
  playerKey: string;
  stat: string;
  line: number;
  over: number | null;
  under: number | null;
};

function slug(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function soccerOddsNetGameKey(game: Pick<SoccerOddsNetGame, 'homeTeam' | 'awayTeam' | 'commenceTime'>): string {
  return `${String(game.commenceTime || '').slice(0, 10)}_${slug(game.homeTeam)}_vs_${slug(game.awayTeam)}`;
}

function seriesKey(playerKey: string, stat: string, book: string): string {
  return `${playerKey}|${stat}|${book}`;
}

/** Prefer two-way; else milestone over closest to 2.00 decimal. */
function mainLines(game: SoccerOddsNetGame): Map<string, TrackedLine> {
  const best = new Map<string, TrackedLine>();
  const balanceOu = (l: TrackedLine) =>
    l.over != null && l.under != null ? Math.abs(l.over - l.under) : Number.POSITIVE_INFINITY;
  const evenness = (over: number | null) => (over == null ? Number.POSITIVE_INFINITY : Math.abs(over - 2));

  for (const [book, players] of Object.entries(game.playerProps || {})) {
    for (const [player, props] of Object.entries(players || {})) {
      const playerKey = normalizeSoccerOddsPlayerName(player);
      for (const stat of SOCCER_LINE_MOVEMENT_STATS) {
        const entries = (props[stat] ?? []) as NbaPropEntry[];
        const twoWay: TrackedLine[] = [];
        const milestones: TrackedLine[] = [];
        for (const entry of entries) {
          const line = Number(entry.line);
          const over = nbaAmericanToDecimal(entry.over);
          const under = entry.milestone ? null : nbaAmericanToDecimal(entry.under);
          if (!Number.isFinite(line) || over == null) continue;
          const candidate: TrackedLine = {
            book,
            player,
            playerKey,
            stat,
            // chart uses milestone as N-0.5; store chart line for movement UI
            line: entry.milestone ? line - 0.5 : line,
            over,
            under,
          };
          if (entry.milestone) milestones.push(candidate);
          else if (under != null) twoWay.push(candidate);
        }
        let pick: TrackedLine | null = null;
        if (twoWay.length) {
          pick = twoWay.reduce((a, b) => (balanceOu(b) < balanceOu(a) ? b : a));
        } else if (milestones.length) {
          pick = milestones.reduce((a, b) => (evenness(b.over) < evenness(a.over) ? b : a));
        }
        if (!pick) continue;
        const key = seriesKey(playerKey, pick.stat, pick.book);
        const prev = best.get(key);
        if (!prev) best.set(key, pick);
      }
    }
  }
  return best;
}

const round3 = (n: number | null) => (n == null ? null : Math.round(n * 1000) / 1000);

function appendPoint(doc: MovesDoc, line: TrackedLine, epoch: number): boolean {
  const key = seriesKey(line.playerKey, line.stat, line.book);
  const point: MovePoint = [epoch, line.line, round3(line.over), round3(line.under)];
  const series = doc.series[key] ?? (doc.series[key] = []);
  const last = series.at(-1);
  if (last && last[1] === point[1] && last[2] === point[2] && last[3] === point[3]) return false;
  series.push(point);
  if (!doc.players[line.playerKey]) doc.players[line.playerKey] = line.player;
  return true;
}

async function readDoc(gameKey: string): Promise<MovesDoc | null> {
  return sharedCache.getJSON<MovesDoc>(`${REDIS_PREFIX}${gameKey}`);
}

async function writeDoc(doc: MovesDoc): Promise<void> {
  await sharedCache.setJSON(`${REDIS_PREFIX}${doc.gameKey}`, doc, REDIS_TTL_SECONDS);
  const index = (await sharedCache.getJSON<string[]>(REDIS_INDEX_KEY)) ?? [];
  const next = [doc.gameKey, ...index.filter((k) => k !== doc.gameKey)].slice(0, INDEX_KEEP);
  await sharedCache.setJSON(REDIS_INDEX_KEY, next, REDIS_TTL_SECONDS);
}

export async function appendSoccerOddsNetLineMovement(game: SoccerOddsNetGame): Promise<number> {
  const gameKey = soccerOddsNetGameKey(game);
  const epoch = Math.floor(Date.now() / 1000);
  const existing = (await readDoc(gameKey)) ?? {
    v: 1 as const,
    gameKey,
    homeTeam: game.homeTeam,
    awayTeam: game.awayTeam,
    commenceTime: game.commenceTime,
    updatedAt: new Date().toISOString(),
    players: {},
    series: {},
  };
  let changed = 0;
  for (const line of mainLines(game).values()) {
    if (appendPoint(existing, line, epoch)) changed += 1;
  }
  existing.homeTeam = game.homeTeam;
  existing.awayTeam = game.awayTeam;
  existing.commenceTime = game.commenceTime;
  existing.updatedAt = new Date().toISOString();
  if (changed > 0 || !(await readDoc(gameKey))) {
    await writeDoc(existing);
  }
  return changed;
}

export type SoccerLineMovementPayload = {
  homeTeam: string;
  awayTeam: string;
  commenceTime?: string | null;
  stats: Array<{
    stat: string;
    books: Array<{
      book: string;
      opening: { line: number; at: string; over?: number | null; under?: number | null };
      current: { line: number; at: string; over?: number | null; under?: number | null };
      points: Array<{ line: number; at: string; over?: number | null; under?: number | null }>;
    }>;
  }>;
};

function pointAt(p: MovePoint): { line: number; at: string; over?: number | null; under?: number | null } {
  return {
    line: p[1],
    at: new Date(p[0] * 1000).toISOString(),
    over: p[2],
    under: p[3],
  };
}

export async function getSoccerOddsNetLineMovement(opts: {
  player: string;
  team: string;
  opponent?: string | null;
  stat?: string | null;
}): Promise<SoccerLineMovementPayload | null> {
  const playerKey = normalizeSoccerOddsPlayerName(opts.player);
  if (!playerKey) return null;

  const index = (await sharedCache.getJSON<string[]>(REDIS_INDEX_KEY)) ?? [];
  const teamSlug = slug(opts.team);
  const oppSlug = opts.opponent ? slug(opts.opponent) : '';

  let doc: MovesDoc | null = null;
  for (const key of index) {
    const lower = key.toLowerCase();
    if (teamSlug && !lower.includes(teamSlug.slice(0, Math.min(8, teamSlug.length)))) continue;
    if (oppSlug && !lower.includes(oppSlug.slice(0, Math.min(8, oppSlug.length)))) continue;
    const candidate = await readDoc(key);
    if (!candidate) continue;
    const hasPlayer = Object.keys(candidate.series).some((k) => k.startsWith(`${playerKey}|`));
    if (!hasPlayer) continue;
    doc = candidate;
    break;
  }

  // Fallback: scan recent docs for player match
  if (!doc) {
    for (const key of index.slice(0, 80)) {
      const candidate = await readDoc(key);
      if (!candidate) continue;
      if (Object.keys(candidate.series).some((k) => k.startsWith(`${playerKey}|`))) {
        doc = candidate;
        break;
      }
    }
  }
  if (!doc) return null;

  const wantStat = String(opts.stat || '').trim();
  const byStat = new Map<string, SoccerLineMovementPayload['stats'][number]['books']>();

  for (const [key, series] of Object.entries(doc.series)) {
    const [pk, stat, book] = key.split('|');
    if (pk !== playerKey || !stat || !book || !series?.length) continue;
    if (wantStat && stat !== wantStat) continue;
    const opening = pointAt(series[0]!);
    const current = pointAt(series[series.length - 1]!);
    const points = series.map(pointAt);
    const books = byStat.get(stat) ?? [];
    books.push({ book, opening, current, points });
    byStat.set(stat, books);
  }

  const stats = [...byStat.entries()].map(([stat, books]) => ({
    stat,
    books: books.sort((a, b) => a.book.localeCompare(b.book)),
  }));
  if (!stats.length) return null;

  return {
    homeTeam: doc.homeTeam,
    awayTeam: doc.awayTeam,
    commenceTime: doc.commenceTime,
    stats,
  };
}
