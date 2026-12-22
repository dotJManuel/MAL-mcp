import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The build replaces it with the version in package.json.
  define: { SERVER_VERSION: JSON.stringify('0.1.0') },
  resolve: {
    alias: {
      'cloudflare:workers': fileURLToPath(
        new URL('src/platform/cloudflare-workers.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/live/**'],
    // Lets the alias above reach inside the OAuth library.
    server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
  },
});
