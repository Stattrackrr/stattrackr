#!/usr/bin/env tsx
/**
 * Build NBL27 roster from the official NBL Roster Tracker article when that
 * page still lists clubs, otherwise from the live Rosetta season roster.
 *
 * Writes:
 *   data/nbl-roster-2026.json
 *   data/nbl-rosters-by-team-2026.json
 *
 * Usage: npx tsx scripts/fetch-nbl27-roster-from-tracker.ts
 */
import fs from 'fs';
import path from 'path';
import { fetchNblSeasonPlayers, fetchNblTeamRoster } from '../lib/nbl/rosettaPlayer';
import { fetchRosettaJson } from '../lib/nbl/rosettaHttp';
import {
  MIN_TRACKER_TEAMS,
  NBL27_TEAM_TO_COACH,
  NBL27_TRACKER_URL,
  cleanText,
  parseTrackerPage,
  type TrackerTeam,
} from '../lib/nbl/nblRosterTracker';
import {
  NBL_CLUBS,
  NBL_CURRENT_SEASON_YEAR,
  isCurrentNblClubId,
  nblSeasonLabel,
} from '../lib/nblTeamCanonical';
import type { RosettaRosterEntry } from '../lib/nbl/rosettaTypes';

const YEAR = NBL_CURRENT_SEASON_YEAR; // 2026 = NBL27

function normalizePlayerName(name: string): string {
  return cleanText(name)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function nameKeys(name: string): string[] {
  const full = normalizePlayerName(name);
  if (!full) return [];
  const parts = full.split(' ').filter(Boolean);
  const keys = new Set<string>([full]);
  if (parts.length >= 2) {
    keys.add(`${parts[0]} ${parts[parts.length - 1]}`);
    keys.add(`${parts[parts.length - 1]} ${parts[0]}`);
    const aliases: Record<string, string[]> = {
      dan: ['daniel'],
      daniel: ['dan'],
      will: ['william'],
      william: ['will'],
      johny: ['johnny'],
      johnny: ['johny'],
      chris: ['christopher'],
      joe: ['joseph'],
    };
    const first = parts[0];
    const last = parts[parts.length - 1];
    for (const alt of aliases[first] || []) {
      keys.add(`${alt} ${last}`);
    }
  }
  return [...keys];
}

type IdHit = {
  playerId: string;
  name: string;
  team: string | null;
  teamCode: string | null;
  teamId: string | null;
  position: string | null;
  jersey: string | null;
  imageUrl: string | null;
};

type RosterRow = {
  playerId: string | null;
  name: string;
  team: string;
  teamCode: string | null;
  teamId: string | null;
  position: string | null;
  jersey: string | null;
  imageUrl: string | null;
  trackerStatus: 'contracted' | 'incoming';
  trackerNote: string | null;
  idSource: 'rosetta' | 'unmatched';
};

function playerName(entry: RosettaRosterEntry): string {
  return (
    entry.player.full_name ||
    `${entry.player.first_name || ''} ${entry.player.last_name || ''}`.trim()
  );
}

function hitFromEntry(entry: RosettaRosterEntry, fallbackTeam?: { name: string; code: string; id: string }): IdHit {
  return {
    playerId: entry.player.id,
    name: playerName(entry),
    team: entry.team?.name ?? fallbackTeam?.name ?? null,
    teamCode: entry.team?.team_code ?? fallbackTeam?.code ?? null,
    teamId: entry.team?.id ?? fallbackTeam?.id ?? null,
    position: entry.playing_position ?? entry.player.playing_position ?? null,
    jersey:
      entry.jersey_number != null
        ? String(entry.jersey_number)
        : entry.player.latest_jersey_number != null
          ? String(entry.player.latest_jersey_number)
          : null,
    imageUrl: entry.player.external_player_image ?? entry.player.image ?? null,
  };
}

async function buildRosettaIndex(): Promise<Map<string, IdHit>> {
  const index = new Map<string, IdHit>();

  const add = (hit: IdHit) => {
    for (const key of nameKeys(hit.name)) {
      if (!index.has(key)) index.set(key, hit);
    }
  };

  const season = (await fetchNblSeasonPlayers(YEAR)) || [];
  for (const r of season) add(hitFromEntry(r));
  for (const club of NBL_CLUBS) {
    const rows = (await fetchNblTeamRoster(club.id, YEAR)) || [];
    for (const r of rows) add(hitFromEntry(r, club));
  }

  for (const y of [2025, 2024, 2023]) {
    const file = path.join(process.cwd(), 'data', `nbl-roster-${y}.json`);
    if (!fs.existsSync(file)) continue;
    try {
      const json = JSON.parse(fs.readFileSync(file, 'utf8')) as {
        players?: Array<{
          playerId: string;
          name: string;
          team?: string;
          teamCode?: string | null;
          teamId?: string | null;
          position?: string | null;
          jersey?: string | null;
          imageUrl?: string | null;
        }>;
      };
      for (const p of json.players || []) {
        add({
          playerId: p.playerId,
          name: p.name,
          team: p.team ?? null,
          teamCode: p.teamCode ?? null,
          teamId: p.teamId ?? null,
          position: p.position ?? null,
          jersey: p.jersey ?? null,
          imageUrl: p.imageUrl ?? null,
        });
      }
    } catch {
      /* ignore */
    }
  }

  const global = await fetchRosettaJson<Array<{ player?: Record<string, unknown> }>>('nbl/players');
  if (global.ok && Array.isArray(global.data)) {
    for (const row of global.data) {
      const p = row.player || {};
      const name = String(p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim());
      const id = String(p.id || '');
      if (!id || !name) continue;
      add({
        playerId: id,
        name,
        team: null,
        teamCode: null,
        teamId: null,
        position: (p.latest_playing_position as string) || (p.playing_position as string) || null,
        jersey:
          p.latest_jersey_number != null
            ? String(p.latest_jersey_number)
            : p.jersey_number != null
              ? String(p.jersey_number)
              : null,
        imageUrl: (p.external_player_image as string) || (p.image as string) || null,
      });
    }
  }

  return index;
}

function existingCoachByTeam(): Map<string, string> {
  const coaches = new Map<string, string>();
  const file = path.join(process.cwd(), 'data', `nbl-rosters-by-team-${YEAR}.json`);
  if (!fs.existsSync(file)) return coaches;
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      teams?: Array<{ team?: string; headCoach?: string }>;
    };
    for (const team of json.teams || []) {
      if (team.team && team.headCoach) coaches.set(team.team, team.headCoach);
    }
  } catch {
    /* ignore */
  }
  return coaches;
}

async function loadTrackerTeams(): Promise<TrackerTeam[]> {
  console.log('Fetching NBL27 roster tracker…');
  try {
    const res = await fetch(NBL27_TRACKER_URL, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        Accept: 'text/html',
      },
    });
    if (!res.ok) {
      console.warn(`Tracker HTTP ${res.status}; falling back to Rosetta roster`);
      return [];
    }
    const page = await res.text();
    const trackerTeams = parseTrackerPage(page);
    if (trackerTeams.length < MIN_TRACKER_TEAMS) {
      console.warn(
        `Tracker article listed ${trackerTeams.length} teams; falling back to Rosetta season roster`
      );
      return [];
    }
    console.log(`Parsed ${trackerTeams.length} teams from tracker`);
    return trackerTeams;
  } catch (error) {
    console.warn('Tracker fetch failed; falling back to Rosetta roster', error);
    return [];
  }
}

async function rosettaTeams(): Promise<TrackerTeam[]> {
  const coaches = existingCoachByTeam();
  const seasonPlayers = ((await fetchNblSeasonPlayers(YEAR)) || []).filter((r) =>
    isCurrentNblClubId(r.team?.id)
  );
  const teams: TrackerTeam[] = [];
  for (const club of NBL_CLUBS) {
    const clubRows = ((await fetchNblTeamRoster(club.id, YEAR)) || []).filter((r) =>
      isCurrentNblClubId(r.team?.id ?? club.id)
    );
    const rows =
      clubRows.length > 0 ? clubRows : seasonPlayers.filter((r) => r.team?.id === club.id);
    const players = rows
      .map((r) => ({
        name: playerName(r),
        status: 'contracted' as const,
        note: null,
      }))
      .filter((p) => p.name)
      .sort((a, b) => a.name.localeCompare(b.name));
    teams.push({
      team: club.name,
      headCoach: coaches.get(club.name) || NBL27_TEAM_TO_COACH[club.name] || '',
      players,
    });
  }
  return teams;
}

function writeRosterFiles(
  source: string,
  byTeam: Array<{
    team: string;
    teamCode: string;
    teamId: string;
    headCoach: string;
    playerCount: number;
    players: RosterRow[];
  }>,
  flatPlayers: RosterRow[]
) {
  const rosterFile = path.join(process.cwd(), 'data', `nbl-roster-${YEAR}.json`);
  fs.writeFileSync(
    rosterFile,
    JSON.stringify(
      {
        year: YEAR,
        seasonLabel: nblSeasonLabel(YEAR),
        generatedAt: new Date().toISOString(),
        source,
        trackerUrl: NBL27_TRACKER_URL,
        playerCount: flatPlayers.length,
        matchedPlayerIds: flatPlayers.filter((p) => p.playerId).length,
        unmatchedPlayers: flatPlayers.filter((p) => !p.playerId).length,
        players: flatPlayers,
      },
      null,
      2
    )
  );

  const byTeamFile = path.join(process.cwd(), 'data', `nbl-rosters-by-team-${YEAR}.json`);
  fs.writeFileSync(
    byTeamFile,
    JSON.stringify(
      {
        year: YEAR,
        seasonLabel: nblSeasonLabel(YEAR),
        generatedAt: new Date().toISOString(),
        source,
        trackerUrl: NBL27_TRACKER_URL,
        teamCount: byTeam.length,
        teams: byTeam,
      },
      null,
      2
    )
  );

  console.log(
    `Wrote ${rosterFile} (${flatPlayers.length} players, ${flatPlayers.filter((p) => p.playerId).length} matched IDs)`
  );
  console.log(`Wrote ${byTeamFile}`);
}

async function main() {
  const trackerTeams = await loadTrackerTeams();
  const usingTracker = trackerTeams.length >= MIN_TRACKER_TEAMS;
  const teams = usingTracker ? trackerTeams : await rosettaTeams();
  if (teams.filter((t) => t.players.length > 0).length < MIN_TRACKER_TEAMS) {
    throw new Error(`NBL27 roster unavailable from tracker and Rosetta (got ${teams.length} teams)`);
  }

  const index = await buildRosettaIndex();
  console.log(`Rosetta name index size: ${index.size}`);
  console.log(`Building NBL27 roster from ${usingTracker ? 'tracker' : 'Rosetta'}`);

  const flatPlayers: RosterRow[] = [];
  const byTeam = [];

  for (const club of NBL_CLUBS) {
    const block = teams.find((t) => t.team === club.name);
    if (!block) {
      console.warn(`No roster block for ${club.name}`);
      continue;
    }
    const teamPlayers: RosterRow[] = [];
    for (const tp of block.players) {
      let hit: IdHit | null = null;
      for (const key of nameKeys(tp.name)) {
        if (index.has(key)) {
          hit = index.get(key)!;
          break;
        }
      }
      const row: RosterRow = {
        playerId: hit?.playerId ?? null,
        name: hit?.name || tp.name,
        team: club.name,
        teamCode: club.code,
        teamId: club.id,
        position: hit?.position ?? null,
        jersey: hit?.jersey ?? null,
        imageUrl: hit?.imageUrl ?? null,
        trackerStatus: tp.status,
        trackerNote: tp.note,
        idSource: hit ? 'rosetta' : 'unmatched',
      };
      teamPlayers.push(row);
      flatPlayers.push(row);
    }
    teamPlayers.sort((a, b) => a.name.localeCompare(b.name));
    byTeam.push({
      team: club.name,
      teamCode: club.code,
      teamId: club.id,
      headCoach: block.headCoach,
      playerCount: teamPlayers.length,
      players: teamPlayers,
    });
    const unmatched = teamPlayers.filter((p) => !p.playerId).map((p) => p.name);
    console.log(
      `${club.code}: ${teamPlayers.length} players` +
        (unmatched.length ? ` (unmatched: ${unmatched.join(', ')})` : '')
    );
  }

  if (byTeam.length < MIN_TRACKER_TEAMS || flatPlayers.length < 80) {
    throw new Error(
      `NBL27 roster too small after build (${byTeam.length} teams, ${flatPlayers.length} players)`
    );
  }

  flatPlayers.sort((a, b) => a.name.localeCompare(b.name));
  writeRosterFiles(
    usingTracker
      ? 'nbl.com.au roster tracker + rosetta.nbl.com.au'
      : 'rosetta.nbl.com.au (tracker lists unavailable)',
    byTeam,
    flatPlayers
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
