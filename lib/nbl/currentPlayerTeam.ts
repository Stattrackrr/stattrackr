/**
 * Rosetta season rosters keep a row for every club a player appeared for.
 * Mid-season trades therefore duplicate the same playerId on two teams.
 * Current club is the team from that player's latest game log.
 */

import fs from 'fs';
import path from 'path';
import { resolveNblClubName } from '@/lib/nblTeamCanonical';

export type NblTeamAwarePlayer = {
  playerId?: string | null;
  name?: string;
  team?: string | null;
  teamCode?: string | null;
  teamId?: string | null;
  [key: string]: unknown;
};

export type NblLatestTeam = {
  team: string;
  teamCode: string | null;
};

function dataDir(): string {
  return path.join(process.cwd(), 'data');
}

function clubName(value: string | null | undefined): string {
  return resolveNblClubName(value) || String(value || '').trim();
}

export function latestTeamFromGames(
  games: Array<{ date?: string | null; team?: string | null; teamCode?: string | null }> | null | undefined
): NblLatestTeam | null {
  if (!Array.isArray(games) || games.length === 0) return null;
  const ordered = [...games].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const team = clubName(ordered[i]?.team);
    if (!team) continue;
    return {
      team,
      teamCode: ordered[i]?.teamCode ? String(ordered[i].teamCode) : null,
    };
  }
  return null;
}

export function readLatestNblPlayerTeam(playerId: string, year: number): NblLatestTeam | null {
  const id = String(playerId || '').trim();
  if (!id) return null;
  const file = path.join(dataDir(), 'nbl-model', 'cache', 'player-logs', `${id}-${year}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    const payload = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      games?: Array<{ date?: string | null; team?: string | null; teamCode?: string | null }>;
    };
    return latestTeamFromGames(payload.games);
  } catch {
    return null;
  }
}

function rosterClubsByPlayerId<T extends NblTeamAwarePlayer>(players: T[]): Map<string, Set<string>> {
  const clubs = new Map<string, Set<string>>();
  for (const player of players) {
    const id = String(player.playerId || '').trim();
    const team = clubName(player.team);
    if (!id || !team) continue;
    const set = clubs.get(id) || new Set<string>();
    set.add(team);
    clubs.set(id, set);
  }
  return clubs;
}

/**
 * Keep the roster row for the latest-game club when Rosetta lists the player twice.
 * Rewriting only the club name would leave the previous club's teamId on that row.
 * A unique roster club stays as-is, even if a game log is missing or stale.
 */
function preferredDuplicateRow<T extends NblTeamAwarePlayer>(
  existing: T,
  candidate: T,
  year: number,
  clubsById: Map<string, Set<string>>
): T {
  const id = String(candidate.playerId || existing.playerId || '').trim();
  const clubs = id ? clubsById.get(id) : null;
  if (!clubs || clubs.size < 2) return existing;
  const latest = readLatestNblPlayerTeam(id, year);
  if (!latest || !clubs.has(latest.team)) return existing;
  const candidateMatches = clubName(candidate.team) === latest.team;
  const existingMatches = clubName(existing.team) === latest.team;
  return candidateMatches && !existingMatches ? candidate : existing;
}

/** One row per playerId. Latest-game club is used only for mid-season duplicates. */
export function collapseNblPlayersToCurrentTeam<T extends NblTeamAwarePlayer>(
  players: T[],
  year: number
): T[] {
  const clubsById = rosterClubsByPlayerId(players);
  const byKey = new Map<string, T>();
  for (const raw of players) {
    if (!raw) continue;
    const key = raw.playerId
      ? `id:${raw.playerId}`
      : `name:${String(raw.name || '').toLowerCase()}|${clubName(raw.team)}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, raw);
      continue;
    }
    byKey.set(key, preferredDuplicateRow(existing, raw, year, clubsById));
  }
  return [...byKey.values()];
}

export function syncNblCurrentTeamsFromLogs(year: number): { roster: number; stats: number } {
  const rosterFile = path.join(dataDir(), `nbl-roster-${year}.json`);
  const statsFile = path.join(dataDir(), `nbl-league-player-stats-${year}.json`);
  let rosterCount = 0;
  let statsCount = 0;

  if (fs.existsSync(rosterFile)) {
    const json = JSON.parse(fs.readFileSync(rosterFile, 'utf8')) as {
      players?: NblTeamAwarePlayer[];
      playerCount?: number;
    };
    const players = collapseNblPlayersToCurrentTeam(json.players || [], year).sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''))
    );
    json.players = players;
    json.playerCount = players.length;
    fs.writeFileSync(rosterFile, `${JSON.stringify(json, null, 2)}\n`);
    rosterCount = players.length;
  }

  if (fs.existsSync(statsFile)) {
    const json = JSON.parse(fs.readFileSync(statsFile, 'utf8')) as {
      players?: NblTeamAwarePlayer[];
      playerCount?: number;
    };
    const players = collapseNblPlayersToCurrentTeam(json.players || [], year).sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''))
    );
    json.players = players;
    json.playerCount = players.length;
    fs.writeFileSync(statsFile, `${JSON.stringify(json, null, 2)}\n`);
    statsCount = players.length;
  }

  return { roster: rosterCount, stats: statsCount };
}
