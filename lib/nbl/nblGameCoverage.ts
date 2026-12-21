/**
 * Check that every completed NBL game is present in the dashboard caches.
 * Player box-score match IDs differ from schedule fixture IDs, so logs are
 * matched by tipoff time plus the clubs involved.
 */

import fs from 'fs';
import path from 'path';
import { nblScheduleGameIsComplete, type NblScheduleGame } from '@/lib/nbl/teamGameLogs';
import { resolveNblClubName } from '@/lib/nblTeamCanonical';

export type NblCoverageGap = {
  kind: 'period-scores' | 'shot-chart' | 'pbp' | 'lineups' | 'player-logs';
  gameId: string;
  label: string;
};

export type NblCoverageReport = {
  year: number;
  completedGames: number;
  gaps: NblCoverageGap[];
};

function dataDir(): string {
  return path.join(process.cwd(), 'data');
}

function readJson<T>(file: string): T | null {
  try {
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function clubKey(name: string | null | undefined): string {
  return String(resolveNblClubName(name) || name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function tipoffKey(value: string | null | undefined): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const iso = raw.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(raw) ? raw : `${raw}Z`;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return raw.slice(0, 16);
  return new Date(ms).toISOString().slice(0, 16);
}

function fixtureId(game: NblScheduleGame): string {
  return String(game.externalId || game.id || '').trim();
}

function cacheExists(kind: string, id: string): boolean {
  return fs.existsSync(path.join(dataDir(), 'nbl-model', 'cache', kind, `${id}.json`));
}

export function loadCompletedNblGames(year: number): NblScheduleGame[] {
  const snap = readJson<{ games?: NblScheduleGame[] }>(
    path.join(dataDir(), `nbl-schedule-${year}.json`)
  );
  return (snap?.games || []).filter((game) => nblScheduleGameIsComplete(game));
}

function playerLogCoverage(year: number): Map<string, number> {
  const counts = new Map<string, number>();
  const dir = path.join(dataDir(), 'nbl-model', 'cache', 'player-logs');
  if (!fs.existsSync(dir)) return counts;
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(`-${year}.json`)) continue;
    const payload = readJson<{
      games?: Array<{
        date?: string | null;
        team?: string | null;
        opponent?: string | null;
      }>;
    }>(path.join(dir, file));
    for (const game of payload?.games || []) {
      const when = tipoffKey(game.date);
      const team = clubKey(game.team);
      const opponent = clubKey(game.opponent);
      if (!when || !team || !opponent) continue;
      const key = `${when}|${[team, opponent].sort().join('|')}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return counts;
}

export function checkNblGameCoverage(year: number): NblCoverageReport {
  const games = loadCompletedNblGames(year);
  const gaps: NblCoverageGap[] = [];
  const periods =
    readJson<{ games?: Record<string, unknown> }>(
      path.join(dataDir(), 'nbl-model', 'cache', 'period-scores', `${year}.json`)
    )?.games || {};
  const logs = playerLogCoverage(year);

  for (const game of games) {
    const id = fixtureId(game);
    const label = `${game.startTime || ''} ${game.homeTeam || ''} vs ${game.awayTeam || ''}`.trim();
    if (!id) {
      gaps.push({ kind: 'player-logs', gameId: '', label: `${label} (missing fixture id)` });
      continue;
    }
    if (!periods[id]) gaps.push({ kind: 'period-scores', gameId: id, label });
    if (!cacheExists('shot-charts', id)) gaps.push({ kind: 'shot-chart', gameId: id, label });
    if (!cacheExists('pbp', id)) gaps.push({ kind: 'pbp', gameId: id, label });
    if (!cacheExists('lineups', id)) gaps.push({ kind: 'lineups', gameId: id, label });

    const when = tipoffKey(game.startTime);
    const home = clubKey(game.homeTeam);
    const away = clubKey(game.awayTeam);
    const logKey = `${when}|${[home, away].sort().join('|')}`;
    if ((logs.get(logKey) || 0) < 8) {
      gaps.push({ kind: 'player-logs', gameId: id, label });
    }
  }

  return { year, completedGames: games.length, gaps };
}
