import { describe, expect, it } from 'vitest';
import { nblScheduleGameIsComplete } from '@/lib/nbl/teamGameLogs';

describe('NBL completed-game detection', () => {
  it('requires real scores and ignores cancelled fixtures', () => {
    expect(
      nblScheduleGameIsComplete({
        status: 'complete',
        homeScore: 101,
        awayScore: 94,
      })
    ).toBe(true);
    expect(
      nblScheduleGameIsComplete({
        status: 'cancelled',
        homeScore: null,
        awayScore: null,
      })
    ).toBe(false);
    expect(
      nblScheduleGameIsComplete({
        status: 'scheduled',
        homeScore: null,
        awayScore: null,
      })
    ).toBe(false);
  });
});
