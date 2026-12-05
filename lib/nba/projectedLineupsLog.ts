/**
 * BallDontLie projected NBA starters (and injury "may not play" tags), logged per game so
 * predictions can be checked against who actually started. The dashboard's predicted lineups
 * card reads this log (lib/nba/dash/predictedLineups.ts); the NBA prop log keeps every version
 * in the database (lib/nba/propLog/context.ts).
 *
 * Fetched lightly (see projectedLineupsFetchDue).
 */

import { BdlClient } from '@/lib/nba/bdl/client';
import { getNbaClubById } from '@/lib/nba/dash/teams';
import sharedCache from '@/lib/sharedCache';

const KEY_PREFIX = 'nba_bdl_projected_lineups_v1';
const STATE_KEY = `${KEY_PREFIX}:state`;
const LOG_TTL_S = 21 * 24 * 60 * 60;
const MIN = 60_000;
const DAY_MS = 86_400_000;

export const projectedLineupsDayKey = (date: string) => `${KEY_PREFIX}:${date}`;

export type ProjectedPlayer = {
  name: string;
  pos: string;
  /** Chance-to-play bucket when known: 100, 75, 50, 25 or 0. */
  playPct: number | null;
  /** Injury tag such as Out, Ques, Doubt, Prob, GTD, OFS. */
  tag: string | null;
  /** BallDontLie player id when known. */
  playerId?: string | null;
};

export type ProjectedTeamLineup = {
  team: string;
  confirmed: boolean;
  status: string;
  starters: ProjectedPlayer[];
  mayNotPlay: ProjectedPlayer[];
};

export type ProjectedGame = {
  tipEt: string | null;
  tipAt: string | null;
  away: ProjectedTeamLineup;
  home: ProjectedTeamLineup;
};

export type ProjectedPage = { date: string | null; games: ProjectedGame[] };

export type ProjectedTeamSnapshot = Omit<ProjectedTeamLineup, 'team'> & { at: string; seenAt: string };
export type ProjectedGameLog = {
  tipEt: string | null;
  tipAt: string | null;
  away: string;
  home: string;
  teams: Record<string, ProjectedTeamSnapshot[]>;
};
export type ProjectedDayLog = { date: string; checkedAt: string; games: Record<string, ProjectedGameLog> };

type FetchState = { fetchedAt: string; tips: string[] };

type BdlGame = {
  id: number;
  date: string;
  datetime?: string | null;
  status?: string | null;
  home_team?: { id?: number; abbreviation?: string } | null;
  visitor_team?: { id?: number; abbreviation?: string } | null;
};

type BdlProjected = {
  id: number;
  game_id: number;
  team_id: number;
  status?: string | null;
  updated_at?: string | null;
  lineup?: Array<{
    position?: string | null;
    player?: { id?: number; first_name?: string; last_name?: string } | null;
  }> | null;
};

type BdlInjury = {
  status?: string | null;
  player?: {
    id?: number;
    first_name?: string;
    last_name?: string;
    position?: string | null;
    team_id?: number | null;
  } | null;
};

function etDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms));
}

function playerName(p: { first_name?: string; last_name?: string } | null | undefined): string {
  return [p?.first_name, p?.last_name].filter(Boolean).join(' ').trim();
}

function tipAtOf(g: BdlGame): string | null {
  const raw = g.datetime || (typeof g.status === 'string' && g.status.includes('T') ? g.status : null);
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function tipEtOf(tipAt: string | null): string | null {
  if (!tipAt) return null;
  const ms = Date.parse(tipAt);
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));
}

function injuryBucket(status: string | null | undefined): { tag: string; playPct: number | null } | null {
  if (!status) return null;
  const s = status.trim().toLowerCase();
  if (!s || s === 'available' || s === 'active') return null;
  if (s.includes('out for season') || s === 'ofs') return { tag: 'OFS', playPct: 0 };
  if (s === 'out') return { tag: 'Out', playPct: 0 };
  if (s.includes('doubt')) return { tag: 'Doubt', playPct: 25 };
  if (s.includes('question')) return { tag: 'Ques', playPct: 50 };
  if ((s.includes('game') && s.includes('time')) || s === 'gtd') return { tag: 'GTD', playPct: 50 };
  if (s.includes('prob')) return { tag: 'Prob', playPct: 75 };
  if (s.includes('susp')) return { tag: 'Susp', playPct: 0 };
  return { tag: status.trim(), playPct: null };
}

function teamCode(teamId: number | null | undefined, abbr?: string | null): string | null {
  if (teamId != null) {
    const club = getNbaClubById(teamId);
    if (club) return club.code;
  }
  return abbr ? abbr.toUpperCase() : null;
}

function startersFrom(row: BdlProjected | undefined): ProjectedPlayer[] {
  if (!row?.lineup?.length) return [];
  return row.lineup
    .map((slot) => {
      const name = playerName(slot.player);
      if (!name) return null;
      return {
        name,
        pos: String(slot.position || '').toUpperCase(),
        playPct: 100,
        tag: null,
        playerId: slot.player?.id != null ? String(slot.player.id) : null,
      } satisfies ProjectedPlayer;
    })
    .filter((p): p is ProjectedPlayer => !!p);
}

function mayNotPlayFor(
  teamId: number,
  starterIds: Set<string>,
  injuries: BdlInjury[]
): ProjectedPlayer[] {
  const out: ProjectedPlayer[] = [];
  for (const row of injuries) {
    const p = row.player;
    if (!p?.id || Number(p.team_id) !== teamId) continue;
    const id = String(p.id);
    if (starterIds.has(id)) continue;
    const bucket = injuryBucket(row.status);
    if (!bucket) continue;
    const name = playerName(p);
    if (!name) continue;
    out.push({
      name,
      pos: String(p.position || '').toUpperCase(),
      playPct: bucket.playPct,
      tag: bucket.tag,
      playerId: id,
    });
  }
  return out;
}

function teamLineup(
  code: string,
  teamId: number,
  proj: BdlProjected | undefined,
  injuries: BdlInjury[]
): ProjectedTeamLineup {
  const starters = startersFrom(proj);
  const starterIds = new Set(starters.map((s) => s.playerId).filter((id): id is string => !!id));
  const confirmed = String(proj?.status || '').toLowerCase() === 'confirmed';
  return {
    team: code,
    confirmed,
    status: confirmed ? 'Confirmed Lineup' : proj ? 'Expected Lineup' : '',
    starters,
    mayNotPlay: mayNotPlayFor(teamId, starterIds, injuries),
  };
}

/** Every 3h to find the next slate, every 30 min within 12h of a tip, every cron run inside 90 min. */
export function projectedLineupsFetchDue(state: FetchState | null, nowMs: number): { due: boolean; reason: string } {
  if (!state?.fetchedAt) return { due: true, reason: 'first fetch' };
  const since = nowMs - Date.parse(state.fetchedAt);
  const soonest = Math.min(...state.tips.map((t) => Date.parse(t)).filter((t) => t > nowMs), Infinity);
  const interval = soonest - nowMs <= 90 * MIN ? 9 * MIN : soonest - nowMs <= 12 * 60 * MIN ? 29 * MIN : 179 * MIN;
  return since >= interval
    ? { due: true, reason: `${Math.round(since / MIN)} min since last fetch` }
    : { due: false, reason: `next fetch in ${Math.ceil((interval - since) / MIN)} min` };
}

const lineupSig = (t: Omit<ProjectedTeamLineup, 'team'>) =>
  JSON.stringify({ confirmed: t.confirmed, status: t.status, starters: t.starters, mayNotPlay: t.mayNotPlay });

/** Adds each pre-tip team lineup as a new snapshot when it changed; otherwise just marks it seen again. */
export function mergeProjectedDay(
  log: ProjectedDayLog | null,
  page: ProjectedPage & { date: string },
  nowMs: number
): { log: ProjectedDayLog; changed: number } {
  const now = new Date(nowMs).toISOString();
  const out: ProjectedDayLog = log ?? { date: page.date, checkedAt: now, games: {} };
  out.checkedAt = now;
  let changed = 0;
  for (const g of page.games) {
    if (g.tipAt && nowMs >= Date.parse(g.tipAt)) continue;
    const id = `${g.away.team}@${g.home.team}`;
    const game = (out.games[id] ??= { tipEt: g.tipEt, tipAt: g.tipAt, away: g.away.team, home: g.home.team, teams: {} });
    game.tipEt = g.tipEt;
    game.tipAt = g.tipAt;
    for (const { team, ...lineup } of [g.away, g.home]) {
      if (!lineup.starters.length) continue;
      const snaps = (game.teams[team] ??= []);
      const last = snaps[snaps.length - 1];
      if (last && lineupSig(last) === lineupSig(lineup)) {
        last.seenAt = now;
        continue;
      }
      snaps.push({ ...lineup, at: now, seenAt: now });
      changed++;
    }
  }
  return { log: out, changed };
}

export type ProjectedLogResult =
  | { fetched: false; reason: string }
  | {
      fetched: true;
      dates: string[];
      games: number;
      changed: number;
      warning?: string;
      pages?: Array<ProjectedPage & { date: string }>;
    };

function bdl(): BdlClient {
  return new BdlClient({
    apiKey: process.env.BALLDONTLIE_API_KEY || process.env.BALL_DONT_LIE_API_KEY || '',
    perMinute: 120,
    maxRetries: 2,
  });
}

async function loadSlate(client: BdlClient, dates: string[]): Promise<{
  games: BdlGame[];
  projections: BdlProjected[];
  injuries: BdlInjury[];
}> {
  const dateQs = dates.map((d) => `dates[]=${encodeURIComponent(d)}`).join('&');
  const [games, datedProjections, injuries] = await Promise.all([
    client.all<BdlGame>(`/v1/games?${dateQs}`),
    client.all<BdlProjected>(`/v1/projected_lineups?${dateQs}`),
    client.all<BdlInjury>('/v1/player_injuries'),
  ]);

  // Also fetch by upcoming game_id — BDL sometimes omits a date filter hit until closer to tip.
  const upcomingIds = [
    ...new Set(
      games
        .filter((g) => {
          const tip = tipAtOf(g);
          return tip != null && Date.parse(tip) > Date.now() - 3 * 60 * 60_000;
        })
        .map((g) => Number(g.id))
        .filter((id) => Number.isFinite(id))
    ),
  ];
  let byGame: BdlProjected[] = [];
  if (upcomingIds.length) {
    const qs = upcomingIds.map((id) => `game_ids[]=${id}`).join('&');
    byGame = await client.all<BdlProjected>(`/v1/projected_lineups?${qs}`);
  }

  const byKey = new Map<string, BdlProjected>();
  for (const p of [...datedProjections, ...byGame]) {
    if (p.game_id == null || p.team_id == null) continue;
    byKey.set(`${p.game_id}:${p.team_id}`, p);
  }
  return { games, projections: [...byKey.values()], injuries };
}

function buildPages(
  dates: string[],
  games: BdlGame[],
  projections: BdlProjected[],
  injuries: BdlInjury[]
): Array<ProjectedPage & { date: string }> {
  const projByGameTeam = new Map<string, BdlProjected>();
  for (const p of projections) {
    if (p.game_id == null || p.team_id == null) continue;
    projByGameTeam.set(`${p.game_id}:${p.team_id}`, p);
  }

  const byDate = new Map<string, ProjectedGame[]>();
  for (const g of games) {
    const date = String(g.date || '').slice(0, 10);
    if (!dates.includes(date)) continue;
    const homeId = Number(g.home_team?.id);
    const awayId = Number(g.visitor_team?.id);
    if (!Number.isFinite(homeId) || !Number.isFinite(awayId)) continue;
    const homeCode = teamCode(homeId, g.home_team?.abbreviation);
    const awayCode = teamCode(awayId, g.visitor_team?.abbreviation);
    if (!homeCode || !awayCode) continue;
    const homeProj = projByGameTeam.get(`${g.id}:${homeId}`);
    const awayProj = projByGameTeam.get(`${g.id}:${awayId}`);
    if (!homeProj || !awayProj) continue;
    const tipAt = tipAtOf(g);
    const game: ProjectedGame = {
      tipEt: tipEtOf(tipAt),
      tipAt,
      away: teamLineup(awayCode, awayId, awayProj, injuries),
      home: teamLineup(homeCode, homeId, homeProj, injuries),
    };
    if (!game.away.starters.length || !game.home.starters.length) continue;
    (byDate.get(date) ?? byDate.set(date, []).get(date)!).push(game);
  }

  return dates
    .filter((d) => byDate.has(d))
    .map((date) => ({ date, games: byDate.get(date)! }));
}

/** Writes `nba_bdl_projected_lineups_v1:<ET date>` (21-day TTL) and the fetch-throttle state in Redis. */
export async function logProjectedLineups(
  nowMs = Date.now(),
  opts: { force?: boolean } = {}
): Promise<ProjectedLogResult> {
  const state = await sharedCache.getJSON<FetchState>(STATE_KEY);
  const due = opts.force ? { due: true, reason: 'forced' } : projectedLineupsFetchDue(state, nowMs);
  if (!due.due) return { fetched: false, reason: due.reason };

  const dates = [...new Set([-1, 0, 1].map((d) => etDate(nowMs + d * DAY_MS)))];
  const client = bdl();
  let games: BdlGame[] = [];
  let projections: BdlProjected[] = [];
  let injuries: BdlInjury[] = [];
  try {
    ({ games, projections, injuries } = await loadSlate(client, dates));
  } catch (err) {
    const fetchedAt = new Date(nowMs).toISOString();
    await sharedCache.setJSON(STATE_KEY, { fetchedAt, tips: state?.tips ?? [] }, LOG_TTL_S);
    return {
      fetched: true,
      dates: [],
      games: 0,
      changed: 0,
      warning: err instanceof Error ? err.message : String(err),
    };
  }

  const pages = buildPages(dates, games, projections, injuries);
  // Throttle off the slate's tips even before projections exist, so we poll into tip night.
  const tips = [
    ...new Set(
      games
        .map((g) => tipAtOf(g))
        .filter((t): t is string => !!t && Date.parse(t) > nowMs - 3 * 60 * 60_000)
    ),
  ];
  const fetchedAt = new Date(nowMs).toISOString();
  await sharedCache.setJSON(STATE_KEY, { fetchedAt, tips }, LOG_TTL_S);

  let changed = 0;
  for (const page of pages) {
    const key = projectedLineupsDayKey(page.date);
    const merged = mergeProjectedDay(await sharedCache.getJSON<ProjectedDayLog>(key), page, nowMs);
    await sharedCache.setJSON(key, merged.log, LOG_TTL_S);
    changed += merged.changed;
  }

  const gameCount = pages.reduce((n, p) => n + p.games.length, 0);
  const short = pages.reduce(
    (n, p) => n + p.games.filter((g) => g.away.starters.length !== 5 || g.home.starters.length !== 5).length,
    0
  );

  return {
    fetched: true,
    dates: pages.map((p) => p.date),
    games: gameCount,
    changed,
    pages,
    ...(gameCount === 0
      ? { warning: projections.length ? 'no joinable projected lineups for slate dates' : 'no projected lineups for slate dates yet' }
      : short
        ? { warning: `${short} game(s) without five starters per side` }
        : {}),
  };
}
