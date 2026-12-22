import { serve } from '@hono/node-server';

import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './infra/logger.js';
import { createMemoryStore } from './platform/store.js';

declare const SERVER_VERSION: string;

// Local development only: `npm run dev`.
const logger = createLogger();
const config = loadConfig({ PUBLIC_URL: 'http://localhost:8788', ...process.env, SERVER_VERSION });
const app = createApp(
  config,
  { store: createMemoryStore(), waitUntil: (promise) => void promise },
  logger,
);

const port = Number(new URL(config.publicUrl).port || 80);
serve({ fetch: (request) => app.fetch(request), port, hostname: 'localhost' }, () => {
  logger.info('listening', { url: config.publicUrl });
});
