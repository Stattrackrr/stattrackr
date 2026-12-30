import { describe, expect, it } from 'vitest';
import { latestTeamFromGames } from '@/lib/nbl/currentPlayerTeam';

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
});
