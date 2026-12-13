import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectSoccerShots, soccerShotSideProbs } from './soccerShots';
import type { SoccerAfPlayerGameLog } from '@/lib/soccer/clubTypes';

function game(over: Partial<SoccerAfPlayerGameLog> & { minutes: number; shots: number; sot: number }): SoccerAfPlayerGameLog {
  return {
    fixtureId: over.fixtureId ?? 1,
    date: over.date ?? '2026-01-01',
    kickoffUnix: over.kickoffUnix ?? 1_700_000_000,
    leagueId: 39,
    leagueName: 'Premier League',
    season: 2025,
    round: null,
    teamId: 1,
    teamName: 'A',
    opponentId: 2,
    opponentName: 'B',
    opponentLogoUrl: null,
    venue: 'HOME',
    goalsFor: 1,
    goalsAgainst: 0,
    scoreline: '1-0',
    result: 'W',
    position: 'F',
    minutes: over.minutes,
    stats: { total_shots: over.shots, shots_on_target: over.sot, minutes_played: over.minutes },
    rating: null,
  };
}

test('projects shots from recent per-90 × minutes', () => {
  const games = Array.from({ length: 10 }, (_, i) =>
    game({ fixtureId: i + 1, kickoffUnix: 1_700_000_000 + i * 86400, minutes: 90, shots: 3, sot: 1 })
  );
  const proj = projectSoccerShots(games, 'total_shots');
  assert.ok(proj);
  assert.ok(proj!.mean > 2.5 && proj!.mean < 3.5);
  const p = soccerShotSideProbs(proj!, 2.5);
  assert.ok(p.over > 0.4);
});

test('SOT mean is below shots mean', () => {
  const games = Array.from({ length: 12 }, (_, i) =>
    game({ fixtureId: i + 1, kickoffUnix: 1_700_000_000 + i * 86400, minutes: 85, shots: 4, sot: 1 })
  );
  const shots = projectSoccerShots(games, 'total_shots');
  const sot = projectSoccerShots(games, 'shots_on_target');
  assert.ok(shots && sot);
  assert.ok(sot!.mean < shots!.mean);
});
