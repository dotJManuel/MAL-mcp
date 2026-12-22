import { describe, expect, it } from 'vitest';

import { createLogger } from '../../src/infra/logger.js';
import { createPublicCache } from '../../src/infra/public-cache.js';
import { createMemoryStore } from '../../src/platform/store.js';

const logger = createLogger(() => undefined);

describe('public cache', () => {
  it('stores and returns values', async () => {
    const cache = createPublicCache(createMemoryStore(), logger);
    expect(await cache.get('url')).toBeUndefined();
    await cache.put('url', { a: 1 }, 60);
    expect(await cache.get('url')).toEqual({ a: 1 });
    expect(await cache.get('other')).toBeUndefined();
  });

  it('degrades to a miss when the store fails', async () => {
    const broken = {
      ...createMemoryStore(),
      read: () => Promise.reject(new Error('down')),
      write: () => Promise.reject(new Error('down')),
    };
    const cache = createPublicCache(broken, logger);
    expect(await cache.get('url')).toBeUndefined();
    await expect(cache.put('url', 1, 60)).resolves.toBeUndefined();
  });
});
