import { createApp, type App } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { createLogger } from '../src/infra/logger.js';
import { createMemoryStore, type Store } from '../src/platform/store.js';

export const BASE = 'http://localhost:8788';
export const MCP_URL = new URL('/mcp', BASE);

export const CLIENT_ID = '0123456789abcdef'.repeat(2);
export const CLIENT_SECRET = '5ec7e7'.padEnd(64, '0');

export const testConfig = loadConfig({
  PUBLIC_URL: BASE,
  SERVER_VERSION: '0.1.0',
  MAL_CLIENT_ID: CLIENT_ID,
  MAL_CLIENT_SECRET: CLIENT_SECRET,
  CRON_SECRET: 'test-cron-secret',
});

interface TestServer {
  readonly app: App;
  readonly store: Store;
  /** Everything ever stored, by key. Deleted values stay. */
  readonly written: Map<string, string>;
}

function start(): TestServer {
  const store = createMemoryStore();
  const written = new Map<string, string>();
  const spied: Store = {
    ...store,
    write: (key: string, value: string, ttlSeconds: number) => {
      written.set(key, value);
      return store.write(key, value, ttlSeconds);
    },
    putRecord: (space, name, value, expiresAt) => {
      written.set(`${space}/${name}`, value);
      return store.putRecord(space, name, value, expiresAt);
    },
  };
  const waitUntil = (promise: Promise<unknown>) => void promise;
  return {
    app: createApp(testConfig, { store: spied, waitUntil }, createLogger()),
    store,
    written,
  };
}

export let server = start();

/** Names of the records kept now in a space. */
export async function recordNames(space: 'oauth' | 'account' | 'vault'): Promise<string[]> {
  return (await server.store.listRecords(space, '', '', 1000)).map(({ name }) => name);
}

/** Restarts with other settings, keeping the data. */
export function reconfigure(change: Partial<Config>): void {
  const { store, written } = server;
  const waitUntil = (promise: Promise<unknown>) => void promise;
  const app = createApp({ ...testConfig, ...change }, { store, waitUntil }, createLogger());
  server = { app, store, written };
}

/** Starts over with an empty store, pace included. */
export function resetServer(): void {
  server = start();
}

/**
 * Sends a request to the server under test. Requests built in a test carry no
 * Host header, so it is derived from the URL unless the caller sets one.
 */
export function appFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  if (!request.headers.has('host')) request.headers.set('host', new URL(request.url).host);
  return server.app.fetch(request);
}

/** `appFetch` for a signed-in MCP client. */
export function mcpFetch(token: string): typeof appFetch {
  return (input, init) => {
    const request = new Request(input, init);
    request.headers.set('authorization', `Bearer ${token}`);
    return appFetch(request);
  };
}
