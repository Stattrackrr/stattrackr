import type { SoccerShotZoneId, SoccerShotZoneStat, XgstatsShot } from '@/lib/soccer/xgstats/types';

/** xgstats half-pitch metres (goal at y=0). */
export const XGSTATS_PITCH = {
  width: 68,
  depth: 52.64,
  /** Visible chart depth — attacking third only (fills the card like NBA court). */
  chartDepth: 36,
  box: { x: 13.84, y: 0, w: 40.32, h: 16.5 },
  sixYard: { x: 24.84, y: 0, w: 18.32, h: 5.5 },
} as const;

/** Clear pitch zones: 6-yard, rest of box, everything outside. */
export const SOCCER_SHOT_ZONE_IDS: SoccerShotZoneId[] = ['sixYard', 'penalty', 'outside'];

export const SOCCER_SHOT_ZONE_LABELS: Record<SoccerShotZoneId, string> = {
  sixYard: '6-Yard Box',
  penalty: 'Penalty Area',
  outside: 'Outside Box',
};

export function assignSoccerShotZone(x: number, y: number): SoccerShotZoneId {
  const { box, sixYard } = XGSTATS_PITCH;
  const inSix =
    x >= sixYard.x &&
    x <= sixYard.x + sixYard.w &&
    y >= sixYard.y &&
    y <= sixYard.y + sixYard.h;
  if (inSix) return 'sixYard';

  const inBox = x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
  if (inBox) return 'penalty';
  return 'outside';
}

export function isSotOutcome(outcome: string | null | undefined): boolean {
  const o = String(outcome || '').toLowerCase();
  return o === 'goal' || o === 'saved' || o === 'post';
}

export function isGoalOutcome(outcome: string | null | undefined): boolean {
  return String(outcome || '').toLowerCase() === 'goal';
}

export function buildZoneStats(shots: XgstatsShot[]): SoccerShotZoneStat[] {
  const buckets = Object.fromEntries(
    SOCCER_SHOT_ZONE_IDS.map((id) => [
      id,
      { attempts: 0, sot: 0, goals: 0, xgSum: 0 },
    ])
  ) as Record<SoccerShotZoneId, { attempts: number; sot: number; goals: number; xgSum: number }>;

  for (const shot of shots) {
    const zone = assignSoccerShotZone(shot.x, shot.y);
    const b = buckets[zone];
    b.attempts += 1;
    if (isSotOutcome(shot.outcome)) b.sot += 1;
    if (isGoalOutcome(shot.outcome)) b.goals += 1;
    b.xgSum += Number(shot.xg) || 0;
  }

  const total = shots.length || 1;
  return SOCCER_SHOT_ZONE_IDS.map((zone) => {
    const b = buckets[zone];
    return {
      zone,
      label: SOCCER_SHOT_ZONE_LABELS[zone],
      attempts: b.attempts,
      sot: b.sot,
      goals: b.goals,
      xgSum: Math.round(b.xgSum * 1000) / 1000,
      share: Math.round((b.attempts / total) * 1000) / 10,
    };
  });
}
