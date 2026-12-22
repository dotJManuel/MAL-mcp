import { defineConfig } from 'vitest/config';

// Calls the real MyAnimeList API. Run by hand (`npm run test:live`), never in CI.
export default defineConfig({
  test: { include: ['test/live/**/*.test.ts'], testTimeout: 20_000 },
});
