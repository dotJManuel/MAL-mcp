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

const INCREMENT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count`;

// Checks and removes in one step, so a name written meanwhile is not lost.
const FORGET_EXPIRED = `
for i, name in ipairs(ARGV) do
  if redis.call('EXISTS', KEYS[i + 1]) == 0 then redis.call('ZREM', KEYS[1], name) end
end
return 1`;

export interface RedisCredentials {
  readonly url: string;
  readonly token: string;
}

/**
 * Redis over HTTP, which suits functions that start and stop at any moment.
 * Each space keeps its names in a sorted set, because scanning the whole
 * database to list one user's records would get slower with every user.
 */
export function createRedisStore({ url, token }: RedisCredentials): Store {
  const redis = new Redis({
    url,
    token,
    automaticDeserialization: false,
    enableTelemetry: false,
    retry: { retries: 2, backoff: (attempt) => 100 * 2 ** attempt },
  });
  const recordKey = (space: string, name: string) => `record:${space}:${name}`;
  const indexKey = (space: string) => `names:${space}`;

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
    async remove(key) {
      await redis.del(key);
    },
    increment: async (key, ttlSeconds) =>
      Number(await redis.eval(INCREMENT, [key], [ttlSeconds.toString()])),

    getRecords: (space, names) =>
      redis.mget<(string | null)[]>(names.map((name) => recordKey(space, name))),
    async putRecord(space, name, value, expiresAt) {
      const transaction = redis.multi();
      if (expiresAt === undefined) transaction.set(recordKey(space, name), value);
      else transaction.set(recordKey(space, name), value, { exat: expiresAt });
      transaction.zadd(indexKey(space), { score: 0, member: name });
      await transaction.exec();
    },
    async deleteRecord(space, name) {
      const transaction = redis.multi();
      transaction.del(recordKey(space, name));
      transaction.zrem(indexKey(space), name);
      await transaction.exec();
    },
    listNames(space, prefix, after, limit) {
      const from = after > prefix ? (`(${after}` as const) : (`[${prefix}` as const);
      // The highest character there is: ends the range of names with the prefix.
      return redis.zrange<string[]>(indexKey(space), from, `[${prefix}\u{10ffff}`, {
        byLex: true,
        offset: 0,
        count: limit,
      });
    },
    async forgetExpired(space, names) {
      const keys = [indexKey(space), ...names.map((name) => recordKey(space, name))];
      await redis.eval(FORGET_EXPIRED, keys, [...names]);
    },
  };
}
