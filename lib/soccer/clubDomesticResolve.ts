/**
 * Resolve a club team → its warmed domestic league (product or UEFA feeder).
 * Used so cup / UEFA props and Defense cards reuse domestic DVP/STE — never cup matrices.
 *
 * Odds boards use names like "FC Barcelona" / "Bayern Munich" while AF caches
 * "Barcelona" / "Bayern München" — always resolve via shared team-name aliases.
 */

import { readSoccerAfTeamsMany } from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerAllWarmDomestics,
  soccerClubLeagueById,
  type SoccerClubLeague,
} from '@/lib/soccer/clubLeagues';
import { normalizeSoccerOpponentKey, soccerTeamsMatch } from '@/lib/soccer/teamNameMatch';

export type SoccerDomesticTeamIndex = {
  season: number;
  /** teamId → domestic leagueId */
  byTeamId: Map<number, number>;
  /** lowercase / canonical team name → domestic leagueId */
  byTeamName: Map<string, number>;
  /** AF display names for soft matching odds-board strings */
  teamNames: Array<{ name: string; leagueId: number }>;
};

function normName(raw: string | null | undefined): string {
  return String(raw || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function addNameKey(
  byTeamName: Map<string, number>,
  key: string | null | undefined,
  leagueId: number
) {
  const k = String(key || '').trim();
  if (!k || byTeamName.has(k)) return;
  byTeamName.set(k, leagueId);
}

let cachedIndex: SoccerDomesticTeamIndex | null = null;
let cachedAtMs = 0;
const INDEX_TTL_MS = 10 * 60 * 1000;

export async function buildSoccerDomesticTeamIndex(
  season = currentSoccerClubSeasonYear()
): Promise<SoccerDomesticTeamIndex> {
  const byTeamId = new Map<number, number>();
  const byTeamName = new Map<string, number>();
  const teamNames: Array<{ name: string; leagueId: number }> = [];

  const leagues = soccerAllWarmDomestics();
  const caches = await readSoccerAfTeamsMany(leagues.map((league) => league.leagueId), season);
  for (const [i, league] of leagues.entries()) {
    for (const team of caches[i]?.teams ?? []) {
      const id = Number(team.teamId);
      if (!Number.isFinite(id) || id <= 0) continue;
      // Prefer product domestics over feeders if a team somehow appears in both.
      const existing = byTeamId.get(id);
      if (existing != null) {
        const existingLeague = soccerClubLeagueById(existing);
        if (existingLeague && !existingLeague.feeder) continue;
      }
      byTeamId.set(id, league.leagueId);
      const raw = String(team.name || '').trim();
      if (raw) {
        teamNames.push({ name: raw, leagueId: league.leagueId });
        addNameKey(byTeamName, normName(raw), league.leagueId);
        addNameKey(byTeamName, normalizeSoccerOpponentKey(raw), league.leagueId);
      }
    }
  }

  return { season, byTeamId, byTeamName, teamNames };
}

export async function getSoccerDomesticTeamIndex(
  season = currentSoccerClubSeasonYear(),
  opts?: { force?: boolean }
): Promise<SoccerDomesticTeamIndex> {
  const now = Date.now();
  if (
    !opts?.force &&
    cachedIndex &&
    cachedIndex.season === season &&
    now - cachedAtMs < INDEX_TTL_MS
  ) {
    return cachedIndex;
  }
  cachedIndex = await buildSoccerDomesticTeamIndex(season);
  cachedAtMs = now;
  return cachedIndex;
}

export function resolveDomesticLeagueIdForTeam(
  index: SoccerDomesticTeamIndex,
  teamId: number | null | undefined,
  teamName?: string | null
): number | null {
  const id = Number(teamId);
  if (Number.isFinite(id) && id > 0) {
    const hit = index.byTeamId.get(id);
    if (hit != null) return hit;
  }

  const raw = String(teamName || '').trim();
  if (!raw) return null;

  const canonical = normalizeSoccerOpponentKey(raw);
  if (canonical) {
    const hit = index.byTeamName.get(canonical);
    if (hit != null) return hit;
  }

  const plain = normName(raw);
  if (plain) {
    const hit = index.byTeamName.get(plain);
    if (hit != null) return hit;
  }

  // Soft match odds names ("FC Barcelona") against AF names ("Barcelona").
  const soft = index.teamNames.find((row) => soccerTeamsMatch(row.name, raw));
  return soft?.leagueId ?? null;
}

export function resolveDomesticLeagueForTeam(
  index: SoccerDomesticTeamIndex,
  teamId: number | null | undefined,
  teamName?: string | null
): SoccerClubLeague | undefined {
  const leagueId = resolveDomesticLeagueIdForTeam(index, teamId, teamName);
  return leagueId != null ? soccerClubLeagueById(leagueId) : undefined;
}

/** Both sides must resolve to a warmed domestic (product or feeder) for cup/UEFA props. */
export function bothTeamsHaveDomesticCoverage(
  index: SoccerDomesticTeamIndex,
  home: { teamId?: number | null; name?: string | null },
  away: { teamId?: number | null; name?: string | null }
): boolean {
  const homeId = resolveDomesticLeagueIdForTeam(index, home.teamId, home.name);
  const awayId = resolveDomesticLeagueIdForTeam(index, away.teamId, away.name);
  return homeId != null && awayId != null;
}
