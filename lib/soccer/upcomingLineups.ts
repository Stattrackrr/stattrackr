/**
 * Pre-match AF lineup poll for soccer shadow: confirmed starting XI before kickoff.
 * Finished-fixture lineup warm stays in lineupWarm.ts.
 */

import {
  afLoadFixtureLineups,
  afLoadFixtures,
  getApiFootballRequestCount,
  isFinishedAfStatus,
  resetApiFootballRequestCount,
  type AfFixture,
} from '@/lib/soccer/apiFootball';
import {
  readSoccerAfFixtureLineups,
  readSoccerAfNextGame,
  readSoccerAfTeams,
  writeSoccerAfFixtureLineups,
} from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  resolveSoccerClubWarmLeagues,
  type SoccerClubLeague,
} from '@/lib/soccer/clubLeagues';
import type { SoccerAfFixtureLineupsCache, SoccerAfTeamLineup } from '@/lib/soccer/clubTypes';
import { normalizeSoccerOpponentKey, soccerTeamsMatch } from '@/lib/soccer/teamNameMatch';
import sharedCache from '@/lib/sharedCache';

const UPCOMING_PREFIX = 'soccer:af:v1:upcoming-xi';
const UPCOMING_TTL = 6 * 60 * 60;
const MATCH_INDEX_PREFIX = `${UPCOMING_PREFIX}:by-match`;
const TIP_MATCH_SEC = 3 * 60 * 60;

export type SoccerUpcomingXiCache = {
  fetchedAt: string;
  /** First time AF returned a full starting XI (sticky once set). */
  confirmedAt: string | null;
  fixtureId: number;
  leagueId: number;
  leagueKey?: string;
  kickoffUnix: number;
  confirmed: boolean;
  home: SoccerAfTeamLineup | null;
  away: SoccerAfTeamLineup | null;
};

export function soccerUpcomingXiKey(fixtureId: number): string {
  return `${UPCOMING_PREFIX}:${fixtureId}`;
}

function matchIndexKey(leagueKey: string, homeTeam: string, awayTeam: string, kickoffUnix: number): string {
  const home = normalizeSoccerOpponentKey(homeTeam);
  const away = normalizeSoccerOpponentKey(awayTeam);
  // Bucket tip to the hour so oddsnet vs AF clock skew still hits.
  const tipHour = Math.floor(kickoffUnix / 3600) * 3600;
  return `${MATCH_INDEX_PREFIX}:${leagueKey}:${home}:${away}:${tipHour}`;
}

export async function readSoccerUpcomingXi(fixtureId: number): Promise<SoccerUpcomingXiCache | null> {
  const cached = await sharedCache.getJSON<SoccerUpcomingXiCache>(soccerUpcomingXiKey(fixtureId));
  return cached && cached.fixtureId ? cached : null;
}

export async function writeSoccerUpcomingXi(payload: SoccerUpcomingXiCache): Promise<void> {
  await sharedCache.setJSON(soccerUpcomingXiKey(payload.fixtureId), payload, UPCOMING_TTL);
  if (payload.leagueKey && payload.home?.teamName && payload.away?.teamName && payload.kickoffUnix) {
    await sharedCache.setJSON(
      matchIndexKey(payload.leagueKey, payload.home.teamName, payload.away.teamName, payload.kickoffUnix),
      { fixtureId: payload.fixtureId, confirmed: payload.confirmed, confirmedAt: payload.confirmedAt },
      UPCOMING_TTL
    );
  }
}

/**
 * Map an oddsnet game → AF fixture id + upcoming XI.
 * Odds event ids are not AF fixture ids — match on teams + tip time via next-game cache and warm index.
 */
export async function resolveUpcomingXiForOddsGame(opts: {
  leagueKey: string;
  leagueId: number;
  homeTeam: string;
  awayTeam: string;
  tipMs: number;
  season?: number;
}): Promise<{ fixtureId: number; xi: SoccerUpcomingXiCache | null; via: string } | null> {
  const tipSec = Math.floor((opts.tipMs || 0) / 1000);
  if (!Number.isFinite(tipSec) || tipSec <= 0) return null;

  const indexed = await sharedCache.getJSON<{ fixtureId: number }>(
    matchIndexKey(opts.leagueKey, opts.homeTeam, opts.awayTeam, tipSec)
  );
  if (indexed?.fixtureId) {
    const xi = await readSoccerUpcomingXi(indexed.fixtureId);
    return { fixtureId: indexed.fixtureId, xi, via: 'match-index' };
  }

  const season = opts.season ?? currentSoccerClubSeasonYear();
  const teams = await readSoccerAfTeams(opts.leagueId, season);
  const home = teams?.teams?.find((t) => soccerTeamsMatch(t.name, opts.homeTeam));
  const away = teams?.teams?.find((t) => soccerTeamsMatch(t.name, opts.awayTeam));
  if (!home || !away) return null;

  const nexts = await Promise.all([readSoccerAfNextGame(home.teamId), readSoccerAfNextGame(away.teamId)]);
  for (const next of nexts) {
    const f = next?.fixture;
    if (!f) continue;
    if (Math.abs(f.kickoffUnix - tipSec) > TIP_MATCH_SEC) continue;
    const teamsOk =
      (f.home.id === home.teamId && f.away.id === away.teamId) ||
      (soccerTeamsMatch(f.home.name, opts.homeTeam) && soccerTeamsMatch(f.away.name, opts.awayTeam));
    if (!teamsOk) continue;
    const xi = await readSoccerUpcomingXi(f.fixtureId);
    return { fixtureId: f.fixtureId, xi, via: 'next-game' };
  }
  return null;
}

function afPlayerPhotoUrl(playerId: number | string): string {
  return `https://media.api-sports.io/football/players/${String(playerId).trim()}.png`;
}

function mapTeam(row: NonNullable<Awaited<ReturnType<typeof afLoadFixtureLineups>>>[number]): SoccerAfTeamLineup {
  const mapPlayer = (slot: (typeof row.startXI)[number]) => ({
    playerId: String(slot.player.id),
    name: String(slot.player.name || '').trim(),
    number: slot.player.number ?? null,
    position: slot.player.pos ?? null,
    grid: slot.player.grid ?? null,
    photo: afPlayerPhotoUrl(slot.player.id),
  });
  return {
    teamId: row.team.id,
    teamName: row.team.name,
    teamLogo: row.team.logo || null,
    formation: row.formation || null,
    starters: (row.startXI ?? []).map(mapPlayer).filter((p) => p.name),
    substitutes: (row.substitutes ?? []).map(mapPlayer).filter((p) => p.name),
  };
}

/** True when AF returned a usable starting XI for both sides. */
export function lineupLooksConfirmed(home: SoccerAfTeamLineup | null, away: SoccerAfTeamLineup | null): boolean {
  return Boolean(home && away && home.starters.length >= 11 && away.starters.length >= 11);
}

export function isConfirmedStarter(xi: SoccerUpcomingXiCache | null, playerId: string | null | undefined): boolean {
  if (!xi?.confirmed || !playerId) return false;
  const id = String(playerId);
  return Boolean(
    xi.home?.starters.some((p) => p.playerId === id) || xi.away?.starters.some((p) => p.playerId === id)
  );
}

export type UpcomingLineupWarmOptions = {
  scope?: string | null;
  season?: number | null;
  /** Only fixtures tipping within this many ms (default 6h). */
  withinMs?: number;
  maxFixtures?: number;
  maxRequests?: number;
  force?: boolean;
};

export type UpcomingLineupWarmResult = {
  ok: boolean;
  season: number;
  scope: string;
  requestCount: number;
  checked: number;
  confirmed: number;
  fetched: number;
  elapsedMs: number;
  errors: string[];
};

function upcomingStatus(fx: AfFixture): boolean {
  const st = String(fx.fixture?.status?.short || '').toUpperCase();
  if (isFinishedAfStatus(st)) return false;
  // NS / TBD / PST etc. — anything not live/finished is fair game.
  if (st === '1H' || st === '2H' || st === 'HT' || st === 'ET' || st === 'BT' || st === 'P' || st === 'LIVE') {
    return false;
  }
  return true;
}

/**
 * Poll AF lineups for fixtures tipping soon; store confirmed XI for shadow gating.
 */
export async function warmSoccerUpcomingLineups(
  options: UpcomingLineupWarmOptions = {}
): Promise<UpcomingLineupWarmResult> {
  const started = Date.now();
  resetApiFootballRequestCount();
  const season = options.season ?? currentSoccerClubSeasonYear();
  const scope = options.scope ?? 'big5';
  const withinMs = options.withinMs ?? 6 * 60 * 60 * 1000;
  const maxFixtures = options.maxFixtures ?? 40;
  const maxRequests = options.maxRequests ?? 80;
  const leagues = resolveSoccerClubWarmLeagues(scope);
  const nowSec = Math.floor(Date.now() / 1000);
  const endSec = nowSec + Math.floor(withinMs / 1000);

  const result: UpcomingLineupWarmResult = {
    ok: true,
    season,
    scope,
    requestCount: 0,
    checked: 0,
    confirmed: 0,
    fetched: 0,
    elapsedMs: 0,
    errors: [],
  };

  const targets: Array<{ league: SoccerClubLeague; fixture: AfFixture }> = [];
  for (const league of leagues) {
    if (getApiFootballRequestCount() >= maxRequests) break;
    try {
      const fixtures = await afLoadFixtures(league.leagueId, season);
      for (const fx of fixtures) {
        const tip = Number(fx.fixture?.timestamp);
        if (!Number.isFinite(tip) || tip < nowSec || tip > endSec) continue;
        if (!upcomingStatus(fx)) continue;
        targets.push({ league, fixture: fx });
      }
    } catch (e) {
      result.errors.push(`${league.key}: ${(e as Error).message}`);
    }
  }

  targets.sort((a, b) => Number(a.fixture.fixture.timestamp) - Number(b.fixture.fixture.timestamp));

  for (const { league, fixture } of targets.slice(0, maxFixtures)) {
    if (getApiFootballRequestCount() >= maxRequests) break;
    const fixtureId = fixture.fixture.id;
    result.checked += 1;
    try {
      if (!options.force) {
        const prev = await readSoccerUpcomingXi(fixtureId);
        if (prev?.confirmed) {
          result.confirmed += 1;
          // Refresh match index / TTL so oddsnet→AF resolve stays warm.
          await writeSoccerUpcomingXi({
            ...prev,
            leagueKey: prev.leagueKey || league.key,
            confirmedAt: prev.confirmedAt || prev.fetchedAt,
          });
          continue;
        }
      }
      const rows = await afLoadFixtureLineups(fixtureId);
      result.fetched += 1;
      const mapped = (rows ?? []).map(mapTeam);
      const homeId = fixture.teams.home.id;
      const awayId = fixture.teams.away.id;
      const home = mapped.find((t) => t.teamId === homeId) ?? mapped[0] ?? null;
      const away = mapped.find((t) => t.teamId === awayId) ?? mapped[1] ?? null;
      const confirmed = lineupLooksConfirmed(home, away);
      const prev = await readSoccerUpcomingXi(fixtureId);
      const nowIso = new Date().toISOString();
      const payload: SoccerUpcomingXiCache = {
        fetchedAt: nowIso,
        confirmedAt: confirmed ? prev?.confirmedAt || nowIso : prev?.confirmedAt ?? null,
        fixtureId,
        leagueId: league.leagueId,
        leagueKey: league.key,
        kickoffUnix: Number(fixture.fixture.timestamp) || 0,
        confirmed,
        home,
        away,
      };
      await writeSoccerUpcomingXi(payload);
      if (confirmed) {
        result.confirmed += 1;
        // Also persist under finished-lineup key shape so other readers can reuse starters.
        const cache: SoccerAfFixtureLineupsCache = {
          fetchedAt: payload.fetchedAt,
          fixtureId,
          date: fixture.fixture.date || null,
          kickoffUnix: Number(fixture.fixture.timestamp) || null,
          home,
          away,
        };
        const existing = await readSoccerAfFixtureLineups(fixtureId);
        if (!existing?.home?.starters?.length) await writeSoccerAfFixtureLineups(cache);
      }
    } catch (e) {
      result.errors.push(`fixture ${fixtureId}: ${(e as Error).message}`);
    }
  }

  result.requestCount = getApiFootballRequestCount();
  result.elapsedMs = Date.now() - started;
  result.ok = result.errors.length === 0;
  return result;
}
