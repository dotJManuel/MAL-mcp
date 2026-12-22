import { waitUntil } from '@vercel/functions';

import { createApp, type App } from './app.js';
import { loadConfig } from './config.js';
import { createLogger, errorMessage } from './infra/logger.js';
import { createNeonQuery, createPostgresStore } from './platform/postgres-store.js';
import { createMemoryStore } from './platform/store.js';

declare const SERVER_VERSION: string;

const logger = createLogger();

// One per instance. No user data lives in it, so requests can share it.
let app: App | undefined;

function getApp(): App {
  if (app === undefined) {
    const config = loadConfig({ ...process.env, SERVER_VERSION });
    const store =
      config.databaseUrl === undefined
        ? createMemoryStore()
        : createPostgresStore(createNeonQuery(config.databaseUrl));
    app = createApp(config, { store, waitUntil }, logger);
  }
  return app;
}

/** Vercel's entry point. */
export default {
  async fetch(request: Request): Promise<Response> {
    let ready: App;
    try {
      ready = getApp();
    } catch (error) {
      logger.error('config_error', { message: errorMessage(error) });
      return Response.json({ error: 'server_misconfigured' }, { status: 500 });
    }
    return ready.fetch(request);
  },
};
