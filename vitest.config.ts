import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The build replaces it with the version in package.json.
  define: { SERVER_VERSION: JSON.stringify('0.1.0') },
  test: { include: ['test/**/*.test.ts'], exclude: ['test/live/**'] },
});
