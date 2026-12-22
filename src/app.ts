import {
  createMcpHandler,
  hostHeaderValidationResponse,
  originValidationResponse,
} from '@modelcontextprotocol/server';

import type { Config } from './config.js';
import { insecureRequestResponse } from './infra/https.js';
import { errorMessage, type Logger } from './infra/logger.js';
import { HEALTH_PATH, MCP_PATH } from './routes.js';
import { createServer } from './server.js';
import { createGateway, type Platform, type Services } from './services.js';

export interface App {
  fetch(request: Request): Promise<Response>;
}

/** The whole server, whatever host it runs on. */
export function createApp(config: Config, platform: Platform, logger: Logger): App {
  // Nobody signs in yet, so everyone shares one place in the queue. Tools can
  // only read public data, which never uses the token.
  const mal = createGateway(platform, config, logger).forUser({ id: 'public', accessToken: '' });
  const services: Services = { mal, logger };
  const mcp = createMcpHandler(() => createServer(config, services), {
    // Serve both 2026-07-28 clients and 2025-era clients (stateless).
    legacy: 'stateless',
    onerror: (error) => {
      logger.error('mcp_error', { message: error.message });
    },
  });

  async function route(request: Request): Promise<Response> {
    // DNS-rebinding protection applies to every route.
    const badHost = hostHeaderValidationResponse(request, [...config.allowedHosts]);
    if (badHost) return badHost;
    const insecure = insecureRequestResponse(request, config.publicUrl);
    if (insecure) return insecure;

    const { pathname } = new URL(request.url);

    if (pathname === HEALTH_PATH) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD' });
      }
      return json({ status: 'ok', version: config.serverVersion });
    }

    if (pathname === MCP_PATH) {
      const badOrigin = originValidationResponse(request, [...config.allowedOrigins]);
      if (badOrigin) return badOrigin;
      return mcp.fetch(request);
    }

    return json({ error: 'not_found' }, 404);
  }

  return {
    async fetch(request) {
      try {
        return await route(request);
      } catch (error) {
        logger.error('request_failed', { message: errorMessage(error) });
        return json({ error: 'server_error' }, 500);
      }
    },
  };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}
