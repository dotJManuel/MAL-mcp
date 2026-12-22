import type { Config } from './config.js';
import type { Logger } from './infra/logger.js';
import { createMalGateway, type MalGateway } from './infra/mal-client.js';
import { createPublicCache } from './infra/public-cache.js';
import { createRateLimiter } from './infra/upstream-limiter.js';
import type { Store } from './platform/store.js';

/** What the host provides. */
export interface Platform {
  readonly store: Store;
  /** Keeps the function running until the promise settles. */
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

export function createGateway(
  { store, waitUntil }: Platform,
  config: Config,
  logger: Logger,
): MalGateway {
  return createMalGateway({
    clientId: config.malClientId,
    logger,
    waitUntil,
    limiter: createRateLimiter(store, logger),
    cache: createPublicCache(store, logger),
    userAgent: `anime-tracker-mcp/${config.serverVersion}`,
  });
}
