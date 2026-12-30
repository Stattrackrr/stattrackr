import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  collapseNblPlayersToCurrentTeam,
  latestTeamFromGames,
} from '@/lib/nbl/currentPlayerTeam';

describe('NBL current team from game logs', () => {
  it('uses the club from the most recent game after a mid-season trade', () => {
    expect(
      latestTeamFromGames([
        { date: '2026-10-21T08:30:00', team: 'Brisbane Bullets', teamCode: 'BRI' },
        { date: '2026-12-04T08:30:00', team: 'Illawarra Hawks', teamCode: 'ILL' },
        { date: '2026-12-27T04:00:00', team: 'Illawarra Hawks', teamCode: 'ILL' },
      ])
    ).toEqual({ team: 'Illawarra Hawks', teamCode: 'ILL' });
  });

  it('returns null when no game has a team', () => {
    expect(latestTeamFromGames([])).toBeNull();
    expect(latestTeamFromGames([{ date: '2026-12-01', team: '' }])).toBeNull();
  });

  it('does not rewrite a player who is listed on only one club', () => {
    const collapsed = collapseNblPlayersToCurrentTeam(
      [
        {
          playerId: 'unique-player',
          name: 'Bryce Cotton',
          team: 'Adelaide 36ers',
          teamCode: 'ADL',
        },
      ],
      2026
    );
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0]?.team).toBe('Adelaide 36ers');
  });

  it('moves a duplicated traded player onto the club from his latest game', () => {
    const collapsed = collapseNblPlayersToCurrentTeam(
      [
        {
          playerId: '006371b2-9a3f-4d04-8057-723db3ee6042',
          name: 'Raul Neto',
          team: 'Brisbane Bullets',
          teamCode: 'BRI',
          teamId: 'f8185bc5-2674-4293-a2a7-aeb8c7549b30',
        },
        {
          playerId: '006371b2-9a3f-4d04-8057-723db3ee6042',
          name: 'Raul Neto',
          team: 'Illawarra Hawks',
          teamCode: 'ILL',
          teamId: '105249a3-251d-4a9d-94f4-f57b8e0854b3',
        },
      ],
      2026
    );
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0]?.team).toBe('Illawarra Hawks');
    expect(collapsed[0]?.teamCode).toBe('ILL');
    expect(collapsed[0]?.teamId).toBe('105249a3-251d-4a9d-94f4-f57b8e0854b3');
  });

  it('bundles player logs into the roster routes that resolve a traded player club', () => {
    const config = fs.readFileSync(path.join(process.cwd(), 'next.config.ts'), 'utf8');
    for (const route of ['/api/nbl/players', '/api/nbl/league-player-stats']) {
      const include = new RegExp(
        `'${route}': \\[\\.\\.\\.NBL_STATS_TRACE, '\\./data/nbl-model/cache/player-logs/\\*\\*/\\*'\\]`
      );
      expect(config, `${route} must ship player logs past the Vercel cache exclude`).toMatch(include);
      expect(config).toMatch(
        new RegExp(
          `'${route}/route': \\[\\.\\.\\.NBL_STATS_TRACE, '\\./data/nbl-model/cache/player-logs/\\*\\*/\\*'\\]`
        )
      );
    }
  });
});
