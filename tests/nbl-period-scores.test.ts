import { describe, expect, it } from 'vitest';
import { parseNblPeriodScores } from '@/lib/nbl/sportRadarPeriods';

describe('NBL SportRadar period scores', () => {
  it('parses the older teamScores map', () => {
    const parsed = parseNblPeriodScores('game-1', {
      data: {
        fixture: {
          competitors: [
            { id: 'home', name: 'Sydney Kings', isHome: true },
            { id: 'away', name: 'Perth Wildcats', isHome: false },
          ],
        },
        periodData: {
          teamScores: {
            home: [
              { periodId: 1, score: 20 },
              { periodId: 2, score: 22 },
              { periodId: 3, score: 18 },
              { periodId: 4, score: 25 },
            ],
            away: [
              { periodId: 1, score: 19 },
              { periodId: 2, score: 21 },
              { periodId: 3, score: 24 },
              { periodId: 4, score: 17 },
            ],
          },
        },
      },
    });
    expect(parsed).toMatchObject({
      home_q1: 20,
      home_q4: 25,
      visitor_q1: 19,
      visitor_q3: 24,
    });
  });

  it('parses the current periodData array with teamScore maps', () => {
    const parsed = parseNblPeriodScores('3757e2b3-58ad-11f1-801d-e3b03d7fb141', {
      data: {
        fixture: {
          competitors: [
            { entityId: 'cns', name: 'Cairns Taipans', isHome: true, score: '113' },
            { entityId: 'per', name: 'Perth Wildcats', isHome: false, score: '108' },
          ],
        },
        periodData: [
          { periodId: 1, teamScore: { cns: 30, per: 28 } },
          { periodId: 2, teamScore: { cns: 27, per: 25 } },
          { periodId: 3, teamScore: { cns: 29, per: 31 } },
          { periodId: 4, teamScore: { cns: 27, per: 24 } },
        ],
      },
    });
    expect(parsed).toMatchObject({
      homeTeam: 'Cairns Taipans',
      awayTeam: 'Perth Wildcats',
      home_q1: 30,
      home_q2: 27,
      home_q3: 29,
      home_q4: 27,
      visitor_q1: 28,
      visitor_q2: 25,
      visitor_q3: 31,
      visitor_q4: 24,
    });
  });
});
