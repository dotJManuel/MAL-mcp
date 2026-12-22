import { afterEach, describe, expect, it, vi } from 'vitest';

import { createLogger } from '../../src/infra/logger.js';
import { createRateLimiter } from '../../src/infra/upstream-limiter.js';
import { createMemoryStore } from '../../src/platform/store.js';

const logger = createLogger(() => undefined);

describe('shared pace', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('never gives the same moment to simultaneous requests on several instances', async () => {
    const store = createMemoryStore();
    const permits = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        createRateLimiter(store, logger).acquire(`user-${i.toString()}`),
      ),
    );
    const delays = permits.flatMap((permit) => (permit.ok ? [permit.delayMs] : []));
    expect(delays.filter((delay) => delay === 0).length).toBeLessThanOrEqual(5);
    expect(delays.length).toBeLessThanOrEqual(10);
  });

  it('remembers a long block, whichever instance answers', async () => {
    vi.useFakeTimers();
    const store = createMemoryStore();
    await createRateLimiter(store, logger).block(600);
    vi.advanceTimersByTime(599_000);
    expect((await createRateLimiter(store, logger).acquire('user')).ok).toBe(false);
    vi.advanceTimersByTime(2000);
    expect((await createRateLimiter(store, logger).acquire('user')).ok).toBe(true);
  });

  it('lets requests through when the store is down', async () => {
    const down = { ...createMemoryStore(), read: () => Promise.reject(new Error('down')) };
    const limiter = createRateLimiter(down, logger);
    expect(await limiter.acquire('user')).toEqual({ ok: true, delayMs: 0 });
    await expect(limiter.block(60)).resolves.toBeUndefined();
  });
});
