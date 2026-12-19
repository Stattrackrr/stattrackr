import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { currentSoccerClubSeasonYear } from './clubLeagues';

test('dashboard warm fills shared caches without rendering discarded player and team responses', async (t) => {
  const original = process.env;
  process.env = {
    ...original,
    NEXT_PUBLIC_SUPABASE_URL: 'https://db.invalid',
    SUPABASE_SERVICE_ROLE_KEY: 'test',
    UPSTASH_REDIS_REST_URL: 'https://redis.invalid',
    UPSTASH_REDIS_REST_TOKEN: 'test',
    CRON_SECRET: 'test',
  };
  t.after(() => { process.env = original; });
  // One club outside the shot-chart leagues, 11 listed players and a squad of 25.
  const season = currentSoccerClubSeasonYear();
  const players = Array.from({ length: 25 }, (_, i) => ({
    playerId: String(100 + i), name: `Player ${i}`, teamId: 20, teamName: 'Club', matchCount: 1,
  }));
  const rows = players.slice(0, 11).map((p) => ({
    ...p, playerName: p.name, playerTeam: 'Club', opponent: 'Opponent', soccerLeagueId: 188,
  }));
  const read = (key: string) => {
    if (key === 'soccer_player_props_list_v7') return { data: rows };
    if (key.includes(':teams:') || key.includes(':standings:')) return { teams: [{ teamId: 20, name: 'Club' }] };
    if (key.includes(':injuries:')) return { injuries: [{ teamId: 20, playerId: 123 }] };
    if (key.includes(':next:')) return { fixture: { home: { id: 20 }, away: { id: 21 } } };
    if (key.includes(':last-lineups-payload:')) return { success: true, teams: [{}] };
    if (key.includes(':dvp:')) return { opponents: ['Opponent'], opponentRows: [{ name: 'Opponent' }] };
    if (key.includes(':roster:')) return { players: key.includes(':188:') ? players : [] };
    if (key.includes(':logs:')) return { games: [{ teamId: 20, leagueId: 188, season, minutes: 90, stats: {} }] };
    return null;
  };
  const keys: string[] = [];
  let commands = 0;
  let bytes = 0;
  const unexpected: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url !== 'https://redis.invalid/pipeline') {
      unexpected.push(url);
      throw new Error('unexpected external request');
    }
    const batch: string[][] = JSON.parse(String(init.body));
    commands += batch.length;
    return Response.json(batch.map(([op, ...args]) => {
      if (op !== 'GET' && op !== 'MGET') unexpected.push(op);
      keys.push(...args);
      const results = args.map((key) => {
        const value = JSON.stringify(read(key));
        bytes += Buffer.byteLength(value);
        return value;
      });
      return { result: op === 'MGET' ? results : results[0] };
    }));
  });
  const { GET } = await import('@/app/api/cron/warm-soccer-dashboard/route');
  const res = await GET(new NextRequest('https://local.invalid/', { headers: { 'x-cron-secret': 'test' } }));
  const report = await res.json();
  t.diagnostic(`commands=${commands} valueBytes=${bytes} players=${report.players} tasks=${report.tasks}`);
  assert.deepEqual(report.failed, []);
  assert.deepEqual(unexpected, []);
  assert.equal(report.players, 11);
  for (const family of ['injuries', 'standings', 'next', 'last-lineups-payload']) {
    assert.ok(keys.some((key) => key.includes(`:${family}:`)), family);
  }
  assert.equal(keys.filter((key) => key.includes(':dvp:')).length, 3);
  assert.ok(!keys.some((key) => /:(logs|roster):/.test(key)));
  assert.ok(commands <= 30);
});
