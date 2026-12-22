import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createLogger } from '../src/infra/logger.js';

export const BASE = 'http://localhost:8788';
export const MCP_URL = new URL('/mcp', BASE);

const app = createApp(
  loadConfig({ PUBLIC_URL: BASE, SERVER_VERSION: '0.1.0', MAL_CLIENT_ID: '0'.repeat(32) }),
  createLogger(),
);

/**
 * Sends a request to the server under test. Requests built in a test carry no
 * Host header, so it is derived from the URL unless the caller sets one.
 */
export function appFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const request = new Request(input, init);
  if (!request.headers.has('host')) request.headers.set('host', new URL(request.url).host);
  return app.fetch(request);
}
