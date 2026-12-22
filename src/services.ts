import type { Config } from './config.js';
import type { Logger } from './infra/logger.js';
import { createMalGateway, type MalClient, type MalGateway } from './infra/mal-client.js';
import { createPublicCache } from './infra/public-cache.js';
import { createRateLimiter } from './infra/upstream-limiter.js';
import type { Store } from './platform/store.js';
import type { Confirmations } from './tools/confirmation.js';

/** What tools get: everything is bound to the user making the request. */
export interface Services {
  readonly mal: MalClient;
  readonly logger: Logger;
  readonly confirmations: Confirmations;
  /** Whether to list the tools that make changes. */
  readonly offersChanges: boolean;
  /** Ends this connection after MyAnimeList stops accepting its sign-in. */
  readonly disconnect: () => Promise<void>;
}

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
    clientId: config.malApp.clientId,
    logger,
    waitUntil,
    limiter: createRateLimiter(store, logger),
    cache: createPublicCache(store, logger),
    userAgent: `anime-tracker-mcp/${config.serverVersion}`,
  });
}
