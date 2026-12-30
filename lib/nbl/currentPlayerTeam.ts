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

function applyLatestTeam<T extends NblTeamAwarePlayer>(player: T, year: number): T {
  const latest = player.playerId ? readLatestNblPlayerTeam(String(player.playerId), year) : null;
  if (!latest) return player;
  return {
    ...player,
    team: latest.team,
    teamCode: latest.teamCode || player.teamCode || null,
  };
}

/** One row per playerId, with team set from the latest game when logs exist. */
export function collapseNblPlayersToCurrentTeam<T extends NblTeamAwarePlayer>(
  players: T[],
  year: number
): T[] {
  const byKey = new Map<string, T>();
  for (const raw of players) {
    if (!raw) continue;
    const player = applyLatestTeam(raw, year);
    const key = player.playerId
      ? `id:${player.playerId}`
      : `name:${String(player.name || '').toLowerCase()}|${clubName(player.team)}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, player);
      continue;
    }
    const latest = player.playerId ? readLatestNblPlayerTeam(String(player.playerId), year) : null;
    const playerMatches = latest && clubName(player.team) === latest.team;
    const existingMatches = latest && clubName(existing.team) === latest.team;
    byKey.set(key, playerMatches && !existingMatches ? player : existing);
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
