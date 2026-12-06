/**
 * Last starting XIs for a club and its next (or last) opponent.
 * Redis-first: avoid paced API-Football round-trips on every dashboard refresh.
 */
import {
  afLoadFixtureLineups,
  afLoadTeamLastFixtures,
  afLoadTeamNextFixtures,
  type AfFixture,
  type AfFixtureLineupTeam,
} from '@/lib/soccer/apiFootball';
import {
  readSoccerAfFixtureLineups,
  readSoccerAfNextGame,
  readSoccerAfPlayerLogs,
  readSoccerAfTeamResults,
  writeSoccerAfFixtureLineups,
} from '@/lib/soccer/clubCache';
import sharedCache from '@/lib/sharedCache';
import type {
  SoccerAfFixtureLineupsCache,
  SoccerAfLineupPlayer,
  SoccerAfTeamLineup,
} from '@/lib/soccer/clubTypes';

export type SoccerLastLineupsPlayer = SoccerAfLineupPlayer & {
  /** Minutes played in this fixture; null if unknown. */
  minutes: number | null;
  /** True when this starter was replaced (short minutes heuristic). */
  subbedOff: boolean;
};

export type SoccerLastLineupsTeam = {
  teamId: number;
  teamName: string;
  teamLogo: string | null;
  formation: string | null;
  playedAt: string | null;
  kickoffUnix: number | null;
  fixtureId: number | null;
  side: 'home' | 'away' | null;
  starters: SoccerLastLineupsPlayer[];
  substitutes: SoccerLastLineupsPlayer[];
};

export type SoccerLastLineupsPayload = {
  success: true;
  selectedTeamId: number;
  opponentTeamId: number | null;
  opponentName: string | null;
  opponentLogo: string | null;
  opponentSource: 'next' | 'last' | null;
  teams: SoccerLastLineupsTeam[];
};

const LAST_LINEUPS_PAYLOAD_TTL = 60 * 60 * 2; // 2h redis
const LAST_LINEUPS_PAYLOAD_PREFIX = 'soccer:af:v1:last-lineups-payload:';

function lastLineupsPayloadKey(teamId: number): string {
  return `${LAST_LINEUPS_PAYLOAD_PREFIX}${teamId}`;
}

function afPlayerPhotoUrl(playerId: number | string): string {
  return `https://media.api-sports.io/football/players/${String(playerId).trim()}.png`;
}

function mapTeamLineup(row: AfFixtureLineupTeam): SoccerAfTeamLineup {
  const mapPlayer = (slot: AfFixtureLineupTeam['startXI'][number]) => ({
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

function finishedStatus(fx: AfFixture): boolean {
  const short = String(fx.fixture?.status?.short || '').toUpperCase();
  return short === 'FT' || short === 'AET' || short === 'PEN';
}

function ensurePhotos(lineup: SoccerAfTeamLineup | null): SoccerAfTeamLineup | null {
  if (!lineup) return null;
  return {
    ...lineup,
    starters: lineup.starters.map((p) => ({
      ...p,
      photo: p.photo || (p.playerId ? afPlayerPhotoUrl(p.playerId) : null),
    })),
    substitutes: lineup.substitutes.map((p) => ({
      ...p,
      photo: p.photo || (p.playerId ? afPlayerPhotoUrl(p.playerId) : null),
    })),
  };
}

async function loadFixtureLineupsCached(
  fixtureId: number,
  meta?: { date?: string | null; kickoffUnix?: number | null },
  opts?: { allowAf?: boolean }
): Promise<SoccerAfFixtureLineupsCache | null> {
  const cached = await readSoccerAfFixtureLineups(fixtureId);
  if (cached?.home?.starters?.length || cached?.away?.starters?.length) {
    return {
      ...cached,
      home: ensurePhotos(cached.home),
      away: ensurePhotos(cached.away),
    };
  }

  if (opts?.allowAf === false) return null;

  const rows = await afLoadFixtureLineups(fixtureId);
  if (!rows.length) return null;
  const mapped = rows.map(mapTeamLineup);
  const payload: SoccerAfFixtureLineupsCache = {
    fetchedAt: new Date().toISOString(),
    fixtureId,
    date: meta?.date ?? null,
    kickoffUnix: meta?.kickoffUnix ?? null,
    home: mapped[0] ?? null,
    away: mapped[1] ?? null,
  };
  await writeSoccerAfFixtureLineups(payload);
  return payload;
}

function pickSide(
  cache: SoccerAfFixtureLineupsCache,
  teamId: number,
  homeId: number,
  awayId: number
): { lineup: SoccerAfTeamLineup; side: 'home' | 'away' } | null {
  if (cache.home && cache.home.teamId === teamId) return { lineup: cache.home, side: 'home' };
  if (cache.away && cache.away.teamId === teamId) return { lineup: cache.away, side: 'away' };
  if (teamId === homeId && cache.home) return { lineup: { ...cache.home, teamId }, side: 'home' };
  if (teamId === awayId && cache.away) return { lineup: { ...cache.away, teamId }, side: 'away' };
  if (teamId === homeId && cache.away && cache.away.teamId === teamId) {
    return { lineup: cache.away, side: 'home' };
  }
  if (teamId === awayId && cache.home && cache.home.teamId === teamId) {
    return { lineup: cache.home, side: 'away' };
  }
  const hit = [cache.home, cache.away].find((t) => t && t.teamId === teamId) ?? null;
  if (!hit) return null;
  const side = teamId === homeId ? 'home' : teamId === awayId ? 'away' : null;
  if (!side) return null;
  return { lineup: hit, side };
}

type LastFixtureRef = {
  fixtureId: number;
  date: string | null;
  kickoffUnix: number | null;
  homeId: number;
  awayId: number;
};

/** Prefer warmed team-results Redis over live AF /fixtures?last=… */
async function lastFinishedFixtureRef(teamId: number): Promise<LastFixtureRef | null> {
  const results = await readSoccerAfTeamResults(teamId);
  const match = results?.matches?.[0];
  if (match?.fixtureId) {
    return {
      fixtureId: match.fixtureId,
      date: match.date || null,
      kickoffUnix: match.kickoffUnix || null,
      homeId: match.home.id,
      awayId: match.away.id,
    };
  }

  const lasts = await afLoadTeamLastFixtures(teamId, 10);
  const fx = lasts.find(finishedStatus) ?? lasts[0] ?? null;
  if (!fx?.fixture?.id) return null;
  return {
    fixtureId: fx.fixture.id,
    date: fx.fixture.date || null,
    kickoffUnix: fx.fixture.timestamp || null,
    homeId: fx.teams.home.id,
    awayId: fx.teams.away.id,
  };
}

/**
 * Minutes from warmed per-player Redis logs only (no live fixtures/players AF call).
 */
async function minutesByPlayerForFixture(
  playerIds: string[],
  fixtureId: number
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const unique = [...new Set(playerIds.map((id) => String(id || '').trim()).filter(Boolean))];
  const BATCH = 40;
  for (let i = 0; i < unique.length; i += BATCH) {
    const batch = unique.slice(i, i + BATCH);
    const logs = await Promise.all(batch.map((id) => readSoccerAfPlayerLogs(id)));
    for (let j = 0; j < batch.length; j++) {
      const id = batch[j]!;
      const game = (logs[j]?.games ?? []).find((g) => Number(g.fixtureId) === fixtureId);
      if (game) out.set(id, Math.max(0, Number(game.minutes) || 0));
    }
  }
  return out;
}

function withPlayMeta(
  players: SoccerAfLineupPlayer[],
  minutesMap: Map<string, number>,
  opts?: { asStarters?: boolean }
): SoccerLastLineupsPlayer[] {
  return players.map((p) => {
    const minutes = minutesMap.has(p.playerId) ? (minutesMap.get(p.playerId) ?? 0) : null;
    const subbedOff =
      !!opts?.asStarters && minutes != null && minutes > 0 && minutes < 90;
    return { ...p, minutes, subbedOff };
  });
}

async function lineupForTeamLastGame(
  teamId: number,
  opts?: { allowAf?: boolean }
): Promise<SoccerLastLineupsTeam | null> {
  const fx = await lastFinishedFixtureRef(teamId);
  if (!fx?.fixtureId) return null;
  const cache = await loadFixtureLineupsCached(
    fx.fixtureId,
    { date: fx.date, kickoffUnix: fx.kickoffUnix },
    { allowAf: opts?.allowAf !== false }
  );
  if (!cache) return null;

  if (cache.home && cache.away) {
    if (cache.home.teamId === fx.awayId && cache.away.teamId === fx.homeId) {
      const swapped = { ...cache, home: cache.away, away: cache.home };
      await writeSoccerAfFixtureLineups(swapped);
      Object.assign(cache, swapped);
    }
  }

  const picked = pickSide(cache, teamId, fx.homeId, fx.awayId);
  if (!picked?.lineup.starters.length) return null;

  const starters = picked.lineup.starters;
  const substitutes = picked.lineup.substitutes ?? [];
  const minutesMap = await minutesByPlayerForFixture(
    [...starters, ...substitutes].map((p) => p.playerId),
    fx.fixtureId
  );

  return {
    teamId: picked.lineup.teamId,
    teamName: picked.lineup.teamName,
    teamLogo: picked.lineup.teamLogo,
    formation: picked.lineup.formation,
    playedAt: fx.date,
    kickoffUnix: fx.kickoffUnix,
    fixtureId: fx.fixtureId,
    side: picked.side,
    starters: withPlayMeta(starters, minutesMap, { asStarters: true }),
    substitutes: withPlayMeta(substitutes, minutesMap),
  };
}

async function resolveOpponent(teamId: number): Promise<{
  opponentTeamId: number | null;
  opponentName: string | null;
  opponentLogo: string | null;
  opponentSource: 'next' | 'last' | null;
}> {
  const cachedNext = await readSoccerAfNextGame(teamId);
  const fx = cachedNext?.fixture;
  if (fx?.home?.id && fx?.away?.id) {
    if (fx.home.id === teamId) {
      return {
        opponentTeamId: fx.away.id,
        opponentName: fx.away.name,
        opponentLogo: fx.away.logo || null,
        opponentSource: 'next',
      };
    }
    if (fx.away.id === teamId) {
      return {
        opponentTeamId: fx.home.id,
        opponentName: fx.home.name,
        opponentLogo: fx.home.logo || null,
        opponentSource: 'next',
      };
    }
  }

  try {
    const next = (await afLoadTeamNextFixtures(teamId, 3))[0] ?? null;
    if (next?.teams) {
      const home = next.teams.home;
      const away = next.teams.away;
      if (home.id === teamId) {
        return {
          opponentTeamId: away.id,
          opponentName: away.name,
          opponentLogo: away.logo || null,
          opponentSource: 'next',
        };
      }
      if (away.id === teamId) {
        return {
          opponentTeamId: home.id,
          opponentName: home.name,
          opponentLogo: home.logo || null,
          opponentSource: 'next',
        };
      }
    }
  } catch {
    /* redis / last fallback */
  }

  const last = await lastFinishedFixtureRef(teamId);
  if (last) {
    if (last.homeId === teamId) {
      const results = await readSoccerAfTeamResults(teamId);
      const m = results?.matches?.[0];
      return {
        opponentTeamId: last.awayId,
        opponentName: m?.away.name ?? null,
        opponentLogo: m?.away.logo ?? null,
        opponentSource: 'last',
      };
    }
    if (last.awayId === teamId) {
      const results = await readSoccerAfTeamResults(teamId);
      const m = results?.matches?.[0];
      return {
        opponentTeamId: last.homeId,
        opponentName: m?.home.name ?? null,
        opponentLogo: m?.home.logo ?? null,
        opponentSource: 'last',
      };
    }
  }

  return {
    opponentTeamId: null,
    opponentName: null,
    opponentLogo: null,
    opponentSource: null,
  };
}

export async function loadSoccerLastLineups(teamId: number): Promise<SoccerLastLineupsPayload> {
  const cached = await sharedCache.getJSON<SoccerLastLineupsPayload>(lastLineupsPayloadKey(teamId));
  if (cached?.success && Array.isArray(cached.teams) && cached.teams.length > 0) {
    return cached;
  }

  const opponent = await resolveOpponent(teamId);

  // Redis-first pass (no AF lineup fetch). Fast path when warmers already stored XIs.
  let [selectedLineup, opponentLineup] = await Promise.all([
    lineupForTeamLastGame(teamId, { allowAf: false }),
    opponent.opponentTeamId != null
      ? lineupForTeamLastGame(opponent.opponentTeamId, { allowAf: false })
      : Promise.resolve(null),
  ]);

  // Only hit AF for missing sides.
  if (!selectedLineup?.starters.length) {
    selectedLineup = await lineupForTeamLastGame(teamId, { allowAf: true });
  }
  if (opponent.opponentTeamId != null && !opponentLineup?.starters.length) {
    opponentLineup = await lineupForTeamLastGame(opponent.opponentTeamId, { allowAf: true });
  }

  const teams = [selectedLineup, opponentLineup].filter(
    (t): t is NonNullable<typeof selectedLineup> => !!t && t.starters.length > 0
  );
  teams.sort((a, b) => (a.teamId === teamId ? -1 : b.teamId === teamId ? 1 : 0));

  const payload: SoccerLastLineupsPayload = {
    success: true,
    selectedTeamId: teamId,
    opponentTeamId: opponent.opponentTeamId,
    opponentName: opponent.opponentName,
    opponentLogo: opponent.opponentLogo,
    opponentSource: opponent.opponentSource,
    teams,
  };

  if (teams.length > 0) {
    await sharedCache.setJSON(lastLineupsPayloadKey(teamId), payload, LAST_LINEUPS_PAYLOAD_TTL);
  }

  return payload;
}
