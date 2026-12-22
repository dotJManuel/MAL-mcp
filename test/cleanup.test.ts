import { describe, expect, it, vi } from 'vitest';

import { cleanUp } from '../src/cleanup.js';
import { createMemoryStore } from '../src/platform/store.js';

const inAMinute = () => Date.now() + 60_000;

describe('clean-up', () => {
  it('asks the store to delete what has expired', async () => {
    const store = createMemoryStore();
    const removeExpired = vi.spyOn(store, 'removeExpired');
    const purge = () => Promise.resolve({ done: true });
    expect(await cleanUp({ store, purge, deadline: inAMinute() })).toBe(true);
    expect(removeExpired).toHaveBeenCalledOnce();
  });

  it('continues each batch where the last one stopped', async () => {
    const seen: (string | undefined)[] = [];
    const purge = (cursor: string | undefined) => {
      seen.push(cursor);
      return Promise.resolve(
        seen.length < 3 ? { done: false, cursor: seen.length.toString() } : { done: true },
      );
    };
    expect(await cleanUp({ store: createMemoryStore(), purge, deadline: inAMinute() })).toBe(true);
    expect(seen).toEqual([undefined, '1', '2']);
  });

  it('stops when time runs out, and says so', async () => {
    const purge = () => Promise.resolve({ done: false, cursor: 'more' });
    expect(await cleanUp({ store: createMemoryStore(), purge, deadline: Date.now() + 20 })).toBe(
      false,
    );
  });
});
