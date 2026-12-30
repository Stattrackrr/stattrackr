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
        },
        {
          playerId: '006371b2-9a3f-4d04-8057-723db3ee6042',
          name: 'Raul Neto',
          team: 'Illawarra Hawks',
          teamCode: 'ILL',
        },
      ],
      2026
    );
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0]?.team).toBe('Illawarra Hawks');
  });
});
