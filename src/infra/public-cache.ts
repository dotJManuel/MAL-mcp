import type { Store } from '../platform/store.js';
import { errorMessage, type Logger } from './logger.js';

/**
 * Shared cache. PUBLIC DATA ONLY: entries are visible to every user, and
 * MyAnimeList's licence forbids storing its users' data. Nothing fetched with a
 * user's credentials may ever be stored here.
 */
export interface PublicCache {
  /** Undefined on a miss. */
  get(url: string): Promise<unknown>;
  put(url: string, value: unknown, ttlSeconds: number): Promise<void>;
}

/** Cache failures degrade to a miss, never to an error. */
export function createPublicCache(store: Store, logger: Logger): PublicCache {
  return {
    async get(url) {
      try {
        const hit = await store.read(await cacheKey(url));
        return hit === null ? undefined : (JSON.parse(hit) as unknown);
      } catch (error) {
        logger.warn('cache_read_failed', { message: errorMessage(error) });
        return undefined;
      }
    },
    async put(url, value, ttlSeconds) {
      try {
        await store.write(await cacheKey(url), JSON.stringify(value), ttlSeconds);
      } catch (error) {
        logger.warn('cache_write_failed', { message: errorMessage(error) });
      }
    },
  };
}

/** Hashed, so what people search for is not readable in the database. */
async function cacheKey(url: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url));
  return `cache:${Buffer.from(digest).toString('hex')}`;
}
