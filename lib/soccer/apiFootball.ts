/**
 * API-Football (api-sports) client for club soccer dashboard.
 * Auth: API_FOOTBALL_KEY → x-apisports-key. Paces requests to avoid 429s.
 */

const API_FOOTBALL_BASE = 'https://v3.football.api-sports.io';

export type AfPaging = { current: number; total: number };

export type AfEnvelope<T> = {
  get?: string;
  parameters?: Record<string, unknown>;
  errors?: unknown;
  results?: number;
  paging?: AfPaging;
  response: T;
};

export type AfFixture = {
  fixture: {
    id: number;
    date: string;
    timestamp: number;
    status: { long: string; short: string; elapsed: number | null };
    venue?: { id: number | null; name: string | null; city: string | null };
  };
  league: { id: number; name: string; country: string; season: number; round: string };
  teams: {
    home: { id: number; name: string; logo: string; winner: boolean | null };
    away: { id: number; name: string; logo: string; winner: boolean | null };
  };
  goals: { home: number | null; away: number | null };
  score: {
    halftime: { home: number | null; away: number | null };
    fulltime: { home: number | null; away: number | null };
  };
};

export type AfPlayerStatBlock = {
  games: {
    minutes: number | null;
    number: number | null;
    position: string | null;
    rating: string | null;
    captain: boolean;
    substitute: boolean;
  };
  offsides: number | null;
  shots: { total: number | null; on: number | null };
  goals: { total: number | null; conceded: number | null; assists: number | null; saves: number | null };
  passes: { total: number | null; key: number | null; accuracy: number | string | null };
  tackles: { total: number | null; blocks: number | null; interceptions: number | null };
  duels: { total: number | null; won: number | null };
  dribbles: { attempts: number | null; success: number | null; past: number | null };
  fouls: { drawn: number | null; committed: number | null };
  cards: { yellow: number | null; red: number | null };
  penalty: {
    won: number | null;
    commited: number | null;
    scored: number | null;
    missed: number | null;
    saved: number | null;
  };
};

export type AfFixturePlayersTeam = {
  team: { id: number; name: string; logo: string; update?: string };
  players: Array<{
    player: { id: number; name: string; photo: string };
    statistics: AfPlayerStatBlock[];
  }>;
};

export type AfFixtureStatisticsTeam = {
  team: { id: number; name: string; logo: string };
  statistics: Array<{ type: string; value: number | string | null }>;
};

export type AfSquadPlayer = {
  id: number;
  name: string;
  age: number | null;
  number: number | null;
  position: string | null;
  photo: string | null;
};

export type AfSquadResponse = {
  team: { id: number; name: string; logo: string };
  players: AfSquadPlayer[];
};

export type AfTeam = {
  team: { id: number; name: string; code: string | null; country: string; logo: string };
  venue?: { id: number | null; name: string | null; city: string | null };
};

export type AfInjury = {
  player: { id: number; name: string; photo: string | null; type: string | null; reason: string | null };
  team: { id: number; name: string; logo: string };
  fixture?: { id: number; timezone: string; date: string; timestamp: number };
  league?: { id: number; season: number; name: string; country: string; logo: string | null };
};

let requestCount = 0;

function apiKey(): string {
  const key = String(process.env.API_FOOTBALL_KEY || '').trim();
  if (!key) throw new Error('API_FOOTBALL_KEY missing');
  return key;
}

export function getApiFootballRequestCount(): number {
  return requestCount;
}

export function resetApiFootballRequestCount(): void {
  requestCount = 0;
}

export async function apiFootballFetch<T>(
  path: string,
  params: Record<string, string | number> = {}
): Promise<T> {
  const url = new URL(`${API_FOOTBALL_BASE}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v === '' || v == null) continue;
    url.searchParams.set(k, String(v));
  }

  if (requestCount > 0 && requestCount % 9 === 0) {
    await new Promise((r) => setTimeout(r, 1100));
  }
  requestCount += 1;

  const maxAttempts = 4;
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url.toString(), {
        headers: { 'x-apisports-key': apiKey(), Accept: 'application/json' },
        cache: 'no-store',
        // A stalled request must not use up a cron's whole time limit.
        signal: AbortSignal.timeout(20_000),
      });
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      if (!res.ok) {
        throw new Error(`API-Football HTTP ${res.status} for ${path}`);
      }
      const json = (await res.json()) as AfEnvelope<T>;
      const errors = json.errors;
      if (errors && (Array.isArray(errors) ? errors.length : typeof errors === 'object' && Object.keys(errors as object).length)) {
        const msg = Array.isArray(errors) ? errors.join('; ') : JSON.stringify(errors);
        const lower = String(msg).toLowerCase();
        // Daily quota / rate limit still returns HTTP 200 with an errors object.
        if (
          lower.includes('rate') ||
          lower.includes('request limit') ||
          lower.includes('reached the request') ||
          lower.includes('upgrade your plan')
        ) {
          lastError = new Error(`API-Football rate/quota for ${path}: ${msg}`);
          await new Promise((r) => setTimeout(r, 1500 * attempt));
          continue;
        }
      }
      return json.response;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }
    }
  }
  throw lastError ?? new Error(`API-Football failed for ${path}`);
}

export async function afLoadFixtures(leagueId: number, season: number): Promise<AfFixture[]> {
  const rows = await apiFootballFetch<AfFixture[]>('/fixtures', { league: leagueId, season });
  return Array.isArray(rows) ? rows : [];
}

export async function afLoadFixturePlayers(fixtureId: number): Promise<AfFixturePlayersTeam[]> {
  const rows = await apiFootballFetch<AfFixturePlayersTeam[]>('/fixtures/players', { fixture: fixtureId });
  return Array.isArray(rows) ? rows : [];
}

export async function afLoadFixtureStatistics(fixtureId: number): Promise<AfFixtureStatisticsTeam[]> {
  const rows = await apiFootballFetch<AfFixtureStatisticsTeam[]>('/fixtures/statistics', { fixture: fixtureId });
  return Array.isArray(rows) ? rows : [];
}

export async function afLoadTeams(leagueId: number, season: number): Promise<AfTeam[]> {
  const rows = await apiFootballFetch<AfTeam[]>('/teams', { league: leagueId, season });
  return Array.isArray(rows) ? rows : [];
}

export async function afLoadSquad(teamId: number, season?: number): Promise<AfSquadResponse | null> {
  const params: Record<string, string | number> = { team: teamId };
  if (season != null) params.season = season;
  const rows = await apiFootballFetch<AfSquadResponse[]>('/players/squads', params);
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

export async function afLoadInjuries(params: {
  league?: number;
  season?: number;
  team?: number;
  player?: number;
}): Promise<AfInjury[]> {
  const q: Record<string, string | number> = {};
  if (params.league != null) q.league = params.league;
  if (params.season != null) q.season = params.season;
  if (params.team != null) q.team = params.team;
  if (params.player != null) q.player = params.player;
  const rows = await apiFootballFetch<AfInjury[]>('/injuries', q);
  return Array.isArray(rows) ? rows : [];
}

export async function afLoadTeamNextFixtures(teamId: number, next = 5): Promise<AfFixture[]> {
  const rows = await apiFootballFetch<AfFixture[]>('/fixtures', { team: teamId, next });
  return Array.isArray(rows) ? rows : [];
}

export async function afLoadTeamLastFixtures(teamId: number, last = 20): Promise<AfFixture[]> {
  const rows = await apiFootballFetch<AfFixture[]>('/fixtures', { team: teamId, last });
  return Array.isArray(rows) ? rows : [];
}

/** Prior meetings between two clubs across competitions (`h2h=33-34`). */
export async function afLoadHeadToHead(
  teamIdA: number,
  teamIdB: number,
  opts?: { last?: number; status?: string }
): Promise<AfFixture[]> {
  const a = Math.trunc(Number(teamIdA));
  const b = Math.trunc(Number(teamIdB));
  if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(b) || b <= 0 || a === b) return [];
  const params: Record<string, string | number> = {
    h2h: `${Math.min(a, b)}-${Math.max(a, b)}`,
  };
  if (opts?.last != null && Number.isFinite(opts.last) && opts.last > 0) {
    params.last = Math.min(50, Math.floor(opts.last));
  }
  if (opts?.status) params.status = opts.status;
  const rows = await apiFootballFetch<AfFixture[]>('/fixtures/headtohead', params);
  return Array.isArray(rows) ? rows : [];
}

export type AfLineupPlayer = {
  player: {
    id: number;
    name: string;
    number: number | null;
    pos: string | null;
    grid: string | null;
  };
};

export type AfFixtureLineupTeam = {
  team: { id: number; name: string; logo: string; colors?: { player?: { primary?: string; number?: string; border?: string } } };
  formation: string | null;
  startXI: AfLineupPlayer[];
  substitutes: AfLineupPlayer[];
  coach?: { id: number | null; name: string | null; photo: string | null };
};

/** Finished / published XIs for a fixture (home + away). */
export async function afLoadFixtureLineups(fixtureId: number): Promise<AfFixtureLineupTeam[]> {
  const rows = await apiFootballFetch<AfFixtureLineupTeam[]>('/fixtures/lineups', { fixture: fixtureId });
  return Array.isArray(rows) ? rows : [];
}

export type AfFixtureEvent = {
  time: { elapsed: number | null; extra: number | null };
  team: { id: number; name: string; logo?: string };
  player: { id: number | null; name: string | null };
  assist: { id: number | null; name: string | null };
  type: string;
  detail: string;
};

/** Goals, cards, substitutions, etc. for a fixture. */
export async function afLoadFixtureEvents(fixtureId: number): Promise<AfFixtureEvent[]> {
  const rows = await apiFootballFetch<AfFixtureEvent[]>('/fixtures/events', { fixture: fixtureId });
  return Array.isArray(rows) ? rows : [];
}

export type AfStandingSideStats = {
  played: number;
  win: number;
  draw: number;
  lose: number;
  goals: { for: number; against: number };
};

export type AfStandingRow = {
  rank: number;
  team: { id: number; name: string; logo: string };
  points: number;
  goalsDiff: number;
  group?: string;
  form?: string | null;
  status?: string | null;
  description?: string | null;
  all: AfStandingSideStats;
  home?: AfStandingSideStats;
  away?: AfStandingSideStats;
};

export type AfStandingsLeagueBlock = {
  league: {
    id: number;
    name: string;
    country: string;
    logo: string | null;
    flag: string | null;
    season: number;
    standings: AfStandingRow[][] | AfStandingRow[];
  };
};

export async function afLoadStandings(leagueId: number, season: number): Promise<AfStandingsLeagueBlock[]> {
  const rows = await apiFootballFetch<AfStandingsLeagueBlock[]>('/standings', {
    league: leagueId,
    season,
  });
  return Array.isArray(rows) ? rows : [];
}

export function isFinishedAfStatus(short: string | null | undefined): boolean {
  const s = String(short || '').toUpperCase();
  return s === 'FT' || s === 'AET' || s === 'PEN';
}
