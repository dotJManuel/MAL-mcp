import type { Store } from '../platform/store.js';
import { errorMessage, type Logger } from './logger.js';
import { RequestPace, type Permit } from './request-pace.js';

const KEY = 'limiter:mal';
/** Outlives any booked moment. A longer block extends it. */
const MIN_TTL_SECONDS = 120;
const MAX_ATTEMPTS = 8;

export interface RateLimiter {
  acquire(userId: string): Promise<Permit>;
  /** Stops every request for a while, after MyAnimeList refuses one. */
  block(seconds: number): Promise<void>;
}

/**
 * The pace that every user shares, kept in the store because function
 * instances do not share memory. Each change is written only if nobody else
 * changed it since it was read, and worked out again otherwise.
 *
 * If the store is unreachable, requests go through: a database failure should
 * not take the server down with it, and refusals are still honoured.
 */
export function createRateLimiter(store: Store, logger: Logger): RateLimiter {
  async function update<T>(change: (pace: RequestPace, now: number) => T, busy: T): Promise<T> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const before = await store.read(KEY);
      const now = Date.now();
      const pace = RequestPace.parse(before);
      const result = change(pace, now);
      const after = pace.serialize();
      if (after === before) return result;
      const ttl = Math.max(MIN_TTL_SECONDS, Math.ceil((pace.blockedUntil - now) / 1000));
      if (await store.compareAndSet(KEY, before, after, ttl)) return result;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 20 * (attempt + 1)));
    }
    logger.warn('limiter_busy');
    return busy;
  }

  return {
    async acquire(userId) {
      try {
        return await update<Permit>((pace, now) => pace.acquire(now, userId), {
          ok: false,
          retryAfterSeconds: 1,
        });
      } catch (error) {
        logger.error('limiter_unavailable', { message: errorMessage(error) });
        return { ok: true, delayMs: 0 };
      }
    },
    async block(seconds) {
      try {
        await update((pace, now) => {
          pace.block(now, seconds);
        }, undefined);
      } catch (error) {
        logger.error('limiter_unavailable', { message: errorMessage(error) });
      }
    },
  };
}
