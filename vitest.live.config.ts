import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Calls the real MyAnimeList API. Run by hand (`npm run test:live`), never in CI.
export default defineConfig({
  resolve: {
    alias: {
      'cloudflare:workers': fileURLToPath(
        new URL('src/platform/cloudflare-workers.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['test/live/**/*.test.ts'],
    testTimeout: 20_000,
    // Lets the alias above reach inside the OAuth library.
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
  },
});
