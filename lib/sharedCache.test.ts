import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { gzipSync } from 'node:zlib';
import sharedCache from './sharedCache';
import { withRedisReadMetrics } from './cronRedisMetrics';

function mockUpstash(t: TestContext, respond: (command: string[]) => unknown) {
  const original = process.env;
  process.env = { ...original, UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'test' };
  t.after(() => { process.env = original; });
  const calls: string[][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const commands: string[][] = JSON.parse(String(init.body));
    calls.push(...commands);
    return Response.json(commands.map(respond));
  });
  return calls;
}

test('MGET preserves order, independent duplicates, gzip and missing or corrupt slots', async (t) => {
  const packed = JSON.stringify({
    v: 1, encoding: 'gzip-json', payload: gzipSync('{"games":[42]}').toString('base64'),
  });
  const calls = mockUpstash(t, () => ({ result: [packed, null, 'bad json', '0', 'false'] }));
  assert.deepEqual(await sharedCache.getJSONMany([]), []);
  const values = await sharedCache.getJSONMany(['logs', 'miss', 'bad', 'zero', 'logs', 'bool']);
  assert.deepEqual(values, [{ games: [42] }, null, null, 0, { games: [42] }, false]);
  assert.notEqual(values[0], values[4]);
  assert.deepEqual(calls, [['MGET', 'logs', 'miss', 'bad', 'zero', 'bool']]);
});

test('large boards use bounded MGETs and a second read sees updated data', async (t) => {
  let version = 1;
  const calls = mockUpstash(t, ([, ...keys]) => ({ result: keys.map((key) => JSON.stringify([key, version])) }));
  const keys = Array.from({ length: 101 }, (_, i) => `player:${i}`);
  assert.deepEqual(await sharedCache.getJSONMany(keys), keys.map((key) => [key, 1]));
  assert.equal(calls.length, 6);
  assert.ok(calls.every(([op, ...chunk]) => op === 'MGET' && chunk.length <= 20));
  version++;
  assert.deepEqual(await sharedCache.getJSONMany(['player:1']), [['player:1', 2]]);
});

test('malformed MGET never shifts data to a different key; strict reads stay independent', async (t) => {
  const calls = mockUpstash(t, ([op, key]) =>
    op === 'MGET' ? { result: ['"partial"'] } : { result: JSON.stringify(key) }
  );
  assert.deepEqual(await sharedCache.getJSONMany(['a', 'b']), ['a', 'b']);
  assert.deepEqual(await sharedCache.getRawManyStrict(['a', 'b']), ['"a"', '"b"']);
  assert.deepEqual(calls.map(([op]) => op), ['MGET', 'GET', 'GET', 'GET', 'GET']);
});

test('transport failures retain per-key memory fallback without a GET storm', async (t) => {
  const calls = mockUpstash(t, ([op]) => {
    if (op !== 'SET') throw new Error('offline');
    return { result: 'OK' };
  });
  await sharedCache.setJSON('backup', { revision: 2 }, 60);
  assert.deepEqual(await sharedCache.getJSONMany(['missing', 'backup']), [null, { revision: 2 }]);
  assert.deepEqual(calls.map(([op]) => op), ['SET', 'MGET']);
});

test('an oversized combined reply falls back to the original per-key pipeline', async (t) => {
  const original = process.env;
  process.env = { ...original, UPSTASH_REDIS_REST_URL: 'https://redis.invalid', UPSTASH_REDIS_REST_TOKEN: 'test' };
  t.after(() => { process.env = original; });
  const requests: string[][][] = [];
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const commands: string[][] = JSON.parse(String(init.body));
    requests.push(commands);
    if (commands[0][0] === 'MGET') return new Response(null, { status: 413 });
    return Response.json(commands.map(([, key]) => ({ result: JSON.stringify(key) })));
  });
  assert.deepEqual(await sharedCache.getJSONMany(['a', 'b']), ['a', 'b']);
  assert.deepEqual(requests, [[['MGET', 'a', 'b']], [['GET', 'a'], ['GET', 'b']]]);
});

test('job summaries isolate concurrent reads and log neither keys nor values', async (t) => {
  const calls = mockUpstash(t, ([op]) => ({ result: op === 'MGET' ? ['"é"', null] : '"abc"' }));
  const logs: unknown[] = [];
  t.mock.method(console, 'info', (_prefix: string, record: unknown) => { logs.push(record); });
  const one = withRedisReadMetrics('one', async () => {
    await sharedCache.getJSONMany(['private', 'missing', 'private']);
    return sharedCache.getJSON('private');
  });
  const two = withRedisReadMetrics('two', async () => {
    await sharedCache.getRawManyStrict(['secret']);
    throw new Error('job failed');
  });
  const [value] = await Promise.all([one(), assert.rejects(two(), /job failed/), sharedCache.getJSON('outside')]);
  assert.equal(value, 'abc');
  assert.equal(calls.length, 4);
  assert.deepEqual(new Set(logs), new Set([
    { job: 'one', get: 1, mget: 1, keys: 3, valueBytes: 9 },
    { job: 'two', get: 1, mget: 0, keys: 1, valueBytes: 5 },
  ]));
});
