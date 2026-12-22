import { afterAll, describe, expect, it } from 'vitest';

import { createRedisStore } from '../../src/platform/redis-store.js';
import { createKeyValue, createMemoryStore, type Store } from '../../src/platform/store.js';

const { TEST_REDIS_URL: url, TEST_REDIS_TOKEN: token } = process.env;
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const inSeconds = (seconds: number) => Math.floor(Date.now() / 1000) + seconds;

function contract(createStore: () => Store) {
  const store = createStore();
  // Fresh names, so that a shared database can be used again and again.
  const run = crypto.randomUUID();
  const key = (name: string) => `test:${run}:${name}`;
  const space = (name: string) => createKeyValue(store, `test-${run}-${name}`);

  it('reads what was written, until it expires', async () => {
    await store.write(key('a'), 'value ñ "quoted"', 1);
    expect(await store.read(key('a'))).toBe('value ñ "quoted"');
    expect(await store.read(key('missing'))).toBeNull();
    await pause(1100);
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

  it('counts simultaneous increments, and starts over after a while', async () => {
    const counts = await Promise.all([1, 2, 3].map(() => store.increment(key('count'), 1)));
    expect(counts.sort()).toEqual([1, 2, 3]);
    await pause(1100);
    expect(await store.increment(key('count'), 1)).toBe(1);
  });

  it('keeps records as text or JSON, apart from other spaces', async () => {
    const kv = space('records');
    await kv.put('user:1', '{"a":1}');
    expect(await kv.get('user:1')).toBe('{"a":1}');
    expect(await kv.get('user:1', 'json')).toEqual({ a: 1 });
    expect(await kv.get('user:1', { type: 'json' })).toEqual({ a: 1 });
    expect(await space('others').get('user:1')).toBeNull();
    await kv.delete('user:1');
    expect(await kv.get('user:1')).toBeNull();
    expect((await kv.list()).keys).toEqual([]);
  });

  it('lists by prefix, in order and by pages, with metadata', async () => {
    const kv = space('list');
    for (const name of ['b:2', 'a:1', 'b:1', 'b:3', 'c:1', 'b']) {
      await kv.put(name, 'x', { metadata: { name } });
    }
    const first = await kv.list({ prefix: 'b:', limit: 2 });
    expect(first.keys).toEqual([
      { name: 'b:1', metadata: { name: 'b:1' } },
      { name: 'b:2', metadata: { name: 'b:2' } },
    ]);
    const cursor = first.list_complete ? '' : first.cursor;
    const second = await kv.list({ prefix: 'b:', limit: 2, cursor });
    expect(second.keys.map(({ name }) => name)).toEqual(['b:3']);
    expect(second.list_complete).toBe(true);
    expect((await kv.list()).keys).toHaveLength(6);
  });

  it('leaves expired records out of lists, even across a whole page', async () => {
    const kv = space('expiry');
    await kv.put('a:1', 'x', { expirationTtl: 1 });
    await kv.put('a:2', 'x', { expiration: inSeconds(1) });
    await kv.put('a:3', 'x', { expiration: inSeconds(60) });
    await pause(2100);
    const page = await kv.list({ prefix: 'a:', limit: 2 });
    expect(page.keys).toEqual([]);
    expect(page.list_complete).toBe(false);
    expect((await kv.list({ prefix: 'a:' })).keys).toEqual([{ name: 'a:3' }]);
    expect(await store.listNames(`test-${run}-expiry`, 'a:', '', 10)).toEqual(['a:3']);
  });

  afterAll(async () => {
    for (const name of ['records', 'list', 'expiry']) {
      const kv = space(name);
      for (const record of (await kv.list()).keys) await kv.delete(record.name);
    }
  });
}

describe('store in memory', () => {
  contract(createMemoryStore);
});

// Needs a real database: see "Desarrollo" in the README.
describe.skipIf(!url || !token)('store in Redis', () => {
  contract(() => createRedisStore({ url: url ?? '', token: token ?? '' }));
});
