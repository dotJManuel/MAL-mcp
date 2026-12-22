import { Redis } from '@upstash/redis';

import type { Store } from './store.js';

const COMPARE_AND_SET = `
local current = redis.call('GET', KEYS[1])
if ARGV[1] == '0' then
  if current then return 0 end
elseif current ~= ARGV[2] then
  return 0
end
redis.call('SET', KEYS[1], ARGV[3], 'EX', ARGV[4])
return 1`;

export interface RedisCredentials {
  readonly url: string;
  readonly token: string;
}

/** Redis over HTTP, which suits functions that start and stop at any moment. */
export function createRedisStore({ url, token }: RedisCredentials): Store {
  const redis = new Redis({
    url,
    token,
    automaticDeserialization: false,
    enableTelemetry: false,
    retry: { retries: 2, backoff: (attempt) => 100 * 2 ** attempt },
  });

  return {
    read: (key) => redis.get<string>(key),
    async write(key, value, ttlSeconds) {
      await redis.set(key, value, { ex: ttlSeconds });
    },
    async compareAndSet(key, expected, value, ttlSeconds) {
      const known = expected === null ? '0' : '1';
      const args = [known, expected ?? '', value, ttlSeconds.toString()];
      return Number(await redis.eval(COMPARE_AND_SET, [key], args)) === 1;
    },
  };
}
