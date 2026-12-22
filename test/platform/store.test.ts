import { describe, expect, it } from 'vitest';

import { createRedisStore } from '../../src/platform/redis-store.js';
import { createMemoryStore, type Store } from '../../src/platform/store.js';

const { TEST_REDIS_URL: url, TEST_REDIS_TOKEN: token } = process.env;

function contract(createStore: () => Store) {
  const store = createStore();
  // Fresh names, so that a shared database can be used again and again.
  const run = crypto.randomUUID();
  const key = (name: string) => `test:${run}:${name}`;

  it('reads what was written, until it expires', async () => {
    await store.write(key('a'), 'value ñ "quoted"', 1);
    expect(await store.read(key('a'))).toBe('value ñ "quoted"');
    expect(await store.read(key('missing'))).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(await store.read(key('a'))).toBeNull();
  });

  it('replaces a value only if nobody changed it', async () => {
    expect(await store.compareAndSet(key('cas'), 'x', '1', 60)).toBe(false);
    expect(await store.compareAndSet(key('cas'), null, '1', 60)).toBe(true);
    expect(await store.compareAndSet(key('cas'), null, '2', 60)).toBe(false);
    const both = await Promise.all(
      ['2', '3'].map((value) => store.compareAndSet(key('cas'), '1', value, 60)),
    );
    expect(both.filter(Boolean)).toHaveLength(1);
  });
}

describe('store in memory', () => {
  contract(createMemoryStore);
});

// Needs a real database: see "Configuración" in the README.
describe.skipIf(!url || !token)('store in Redis', () => {
  contract(() => createRedisStore({ url: url ?? '', token: token ?? '' }));
});
