import { afterEach, describe, expect, it, vi } from 'vitest';

import { createTokenVault } from '../../src/auth/token-vault.js';
import { createLogger } from '../../src/infra/logger.js';
import { createNeonQuery, createPostgresStore } from '../../src/platform/postgres-store.js';
import { testConfig } from '../helpers.js';

const { NEON_DATABASE_URL: url } = process.env;

afterEach(() => {
  vi.restoreAllMocks();
});

// Renewing twice would cancel a token in use, so the lock is also tried
// against a real database, with one connection per instance.
describe.skipIf(!url)('token vault on Neon', () => {
  it('renews once for simultaneous requests on several instances', async () => {
    const network = globalThis.fetch;
    let renewals = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const address = input instanceof Request ? input.url : input.toString();
      if (!address.startsWith('https://myanimelist.net/')) return network(input, init);
      renewals += 1;
      const n = (renewals + 1).toString();
      await new Promise((resolve) => setTimeout(resolve, 300));
      return Response.json({
        access_token: `access-${n}`,
        refresh_token: `refresh-${n}`,
        expires_in: 2_678_400,
      });
    });
    const logger = createLogger(() => undefined);
    const open = () =>
      createTokenVault(createPostgresStore(createNeonQuery(url ?? '')), testConfig.malApp, logger);
    const user = `test-${crypto.randomUUID()}`;
    const session = await open().create(user, {
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresIn: 2_678_400,
    });
    try {
      for (const round of [1, 2, 3]) {
        const rejected = `access-${round.toString()}`;
        const results = await Promise.all(
          Array.from({ length: 10 }, () => open().getAccessToken(session, rejected)),
        );
        expect(new Set(results)).toEqual(new Set([`access-${(round + 1).toString()}`]));
        expect(renewals).toBe(round);
      }
    } finally {
      await open().removeAll(user);
    }
  }, 30_000);
});
