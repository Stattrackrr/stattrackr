import { AsyncLocalStorage } from 'node:async_hooks';
import { registerRedisReadMetrics, type RedisReadMetrics } from './sharedCache';

const readMetrics = new AsyncLocalStorage<RedisReadMetrics>();
registerRedisReadMetrics(() => readMetrics.getStore());

// A single aggregate per instrumented background job, never Redis keys or values.
// Counts submitted reads (including retries), not provider billing or HTTP overhead.
export function withRedisReadMetrics<Args extends unknown[], T>(job: string, handler: (...args: Args) => Promise<T>) {
  return async (...args: Args): Promise<T> => {
    const counters = { get: 0, mget: 0, keys: 0, valueBytes: 0 };
    try {
      return await readMetrics.run(counters, handler, ...args);
    } finally {
      if (counters.keys) console.info('[redis-reads]', { job, ...counters });
    }
  };
}
