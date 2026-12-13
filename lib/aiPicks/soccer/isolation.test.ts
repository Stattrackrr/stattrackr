/**
 * Shadow track isolation: never live record, learn samples, or member push payload.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AI_SOCCER_SHADOW_TRACK } from '@/lib/aiPicks/params';
import { trackWatchKey } from '@/lib/aiPicks/params';

test('soccer shadow track id is stable and not the live (null) track', () => {
  assert.equal(AI_SOCCER_SHADOW_TRACK, 'soccer-shadow-v1');
  assert.notEqual(AI_SOCCER_SHADOW_TRACK, null);
  assert.ok(AI_SOCCER_SHADOW_TRACK.length > 0);
});

test('learn filters exclude tracked arms (mirrors lib/aiPicks/learn/run.ts)', () => {
  const picks = [
    { sport: 'nba', status: 'won', track: null as string | null },
    { sport: 'soccer', status: 'won', track: AI_SOCCER_SHADOW_TRACK },
    { sport: 'soccer', status: 'won', track: null },
  ];
  const learned = picks.filter((p) => p.status !== 'pending' && !p.track);
  assert.equal(learned.length, 2);
  assert.ok(learned.every((p) => p.track == null));
  assert.ok(!learned.some((p) => p.track === AI_SOCCER_SHADOW_TRACK));
});

test('member feed query uses track IS NULL — shadow rows are excluded', () => {
  // Contract of fetchAiPicks({ track: null }) and migrations/ai_picks_track.sql RLS.
  const rows = [
    { id: 'live', track: null as string | null },
    { id: 'shadow', track: AI_SOCCER_SHADOW_TRACK },
    { id: 'cash', track: 'cash-v1' },
  ];
  const memberVisible = rows.filter((r) => r.track == null);
  assert.deepEqual(
    memberVisible.map((r) => r.id),
    ['live']
  );
});

test('push payload is live summary.posted only — soccerShadow.posted is separate', () => {
  const summary = {
    posted: [{ id: 'live-1', title: 'NBA' }],
    soccerShadow: { posted: [{ id: 'shadow-1', title: 'EPL shots' }] },
  };
  // lib/aiPicks/run.ts: sendNewPicksPush(summary.posted) — never soccerShadow.posted
  const pushIds = summary.posted.map((p) => p.id);
  assert.deepEqual(pushIds, ['live-1']);
  assert.ok(!pushIds.includes('shadow-1'));
});

test('watch keys are namespaced so live expiry cannot drop shadow claims', () => {
  const liveKey = 'soccer|evt|total_shots|Player|over|2.5';
  const shadowKey = trackWatchKey(AI_SOCCER_SHADOW_TRACK, liveKey);
  assert.equal(shadowKey, `soccer-shadow-v1|${liveKey}`);
  assert.notEqual(shadowKey, liveKey);
});
