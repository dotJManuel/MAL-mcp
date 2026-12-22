import { describe, expect, it } from 'vitest';

import { cleanUp } from '../src/cleanup.js';
import { createKeyValue, createMemoryStore } from '../src/platform/store.js';

const inAMinute = () => Date.now() + 60_000;

describe('clean-up', () => {
  it('forgets the names of expired records, beyond the first page', async () => {
    const store = createMemoryStore();
    const space = createKeyValue(store, 'account');
    const past = Math.floor(Date.now() / 1000) - 1;
    for (let i = 0; i < 1100; i += 1) {
      await space.put(`web:${i.toString().padStart(4, '0')}`, 'x', { expiration: past });
    }
    await space.put('web:kept', 'x');
    const purge = () => Promise.resolve({ done: true });
    expect(await cleanUp({ spaces: [space], purge, deadline: inAMinute() })).toBe(true);
    expect(await store.listNames('account', '', '', 2000)).toEqual(['web:kept']);
  });

  it('continues each batch where the last one stopped', async () => {
    const seen: (string | undefined)[] = [];
    const purge = (cursor: string | undefined) => {
      seen.push(cursor);
      return Promise.resolve(
        seen.length < 3 ? { done: false, cursor: seen.length.toString() } : { done: true },
      );
    };
    expect(await cleanUp({ spaces: [], purge, deadline: inAMinute() })).toBe(true);
    expect(seen).toEqual([undefined, '1', '2']);
  });

  it('stops when time runs out, and says so', async () => {
    const purge = () => Promise.resolve({ done: false, cursor: 'more' });
    expect(await cleanUp({ spaces: [], purge, deadline: Date.now() + 20 })).toBe(false);
  });
});
