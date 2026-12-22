import type { Config } from './config.js';
import type { Logger } from './infra/logger.js';
import {
  createMalGateway,
  type MalClient,
  type MalClientDeps,
  type MalGateway,
} from './infra/mal-client.js';
import { createPublicCache } from './infra/public-cache.js';
import { createRateLimiter } from './infra/upstream-limiter.js';
import type { Store } from './platform/store.js';

/** What tools get. */
export interface Services {
  readonly mal: Pick<MalClient, 'getPublic'>;
  readonly logger: Logger;
}

/** What the host provides. */
export interface Platform {
  readonly store: Store;
  /** Keeps the function running until the promise settles. */
  readonly waitUntil: (promise: Promise<unknown>) => void;
  /** Replaces the global one in tests. */
  readonly fetch?: MalClientDeps['fetch'];
}

export function createGateway(
  { store, waitUntil, fetch }: Platform,
  config: Config,
  logger: Logger,
): MalGateway {
  return createMalGateway({
    clientId: config.malClientId,
    logger,
    waitUntil,
    ...(fetch && { fetch }),
    limiter: createRateLimiter(store, logger),
    cache: createPublicCache(store, logger),
    userAgent: `anime-tracker-mcp/${config.serverVersion}`,
  });
}
