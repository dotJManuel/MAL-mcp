import { restrictFetchToPublicNetwork } from './public-network.js';

/**
 * The OAuth library is written for Cloudflare Workers. It refuses to fetch
 * client metadata documents unless the runtime declares that `fetch` only
 * reaches the public internet. That is made true first, and declared after.
 */
restrictFetchToPublicNetwork();
Object.assign(globalThis, {
  Cloudflare: { compatibilityFlags: { global_fetch_strictly_public: true } },
});
