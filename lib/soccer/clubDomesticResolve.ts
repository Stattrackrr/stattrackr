/**
 * Resolve a club team → its warmed domestic league (product or UEFA feeder).
 * Used so cup / UEFA props and Defense cards reuse domestic DVP/STE — never cup matrices.
 */

import { readSoccerAfTeams } from '@/lib/soccer/clubCache';
import {
  currentSoccerClubSeasonYear,
  soccerAllWarmDomestics,
  soccerClubLeagueById,
  type SoccerClubLeague,
} from '@/lib/soccer/clubLeagues';

export type SoccerDomesticTeamIndex = {
  season: number;
  /** teamId → domestic leagueId */
  byTeamId: Map<number, number>;
  /** lowercase team name → domestic leagueId (best-effort) */
  byTeamName: Map<string, number>;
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

let cachedIndex: SoccerDomesticTeamIndex | null = null;
let cachedAtMs = 0;
const INDEX_TTL_MS = 10 * 60 * 1000;

export async function buildSoccerDomesticTeamIndex(
  season = currentSoccerClubSeasonYear()
): Promise<SoccerDomesticTeamIndex> {
  const byTeamId = new Map<number, number>();
  const byTeamName = new Map<string, number>();

  await Promise.all(
    soccerAllWarmDomestics().map(async (league) => {
      const cache = await readSoccerAfTeams(league.leagueId, season);
      for (const team of cache?.teams ?? []) {
        const id = Number(team.teamId);
        if (!Number.isFinite(id) || id <= 0) continue;
        // Prefer product domestics over feeders if a team somehow appears in both.
        const existing = byTeamId.get(id);
        if (existing != null) {
          const existingLeague = soccerClubLeagueById(existing);
          if (existingLeague && !existingLeague.feeder) continue;
        }
        byTeamId.set(id, league.leagueId);
        const nameKey = normName(team.name);
        if (nameKey && !byTeamName.has(nameKey)) {
          byTeamName.set(nameKey, league.leagueId);
        }
      }
    })
  );

  return { season, byTeamId, byTeamName };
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
  const nameKey = normName(teamName);
  if (nameKey) {
    const hit = index.byTeamName.get(nameKey);
    if (hit != null) return hit;
  }
  return null;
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
