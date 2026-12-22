import { timingSafeEqual } from 'node:crypto';

import { insufficientScope, OAuthResourceServer } from './platform/oauth-library.js';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  originValidationResponse,
} from '@modelcontextprotocol/server';

import { createApiKeyStore } from './auth/api-keys.js';
import { handleAuthorize, handleCallback, type LoginDeps } from './auth/login.js';
import { createAuthorizationServer, revokeConnection, type AuthEnv } from './auth/oauth.js';
import { READ_SCOPE, WRITE_SCOPE } from './auth/scopes.js';
import { sessionSchema, type Session } from './auth/session.js';
import { createTokenVault } from './auth/token-vault.js';
import { cleanUp } from './cleanup.js';
import type { Config } from './config.js';
import { insecureRequestResponse } from './infra/https.js';
import { errorMessage, type Logger } from './infra/logger.js';
import { createKeyValue } from './platform/store.js';
import {
  ACCOUNT_PATH,
  AUTHORIZE_PATH,
  CALLBACK_PATH,
  CLEANUP_PATH,
  HEALTH_PATH,
  HOME_PATH,
  LOGIN_PATH,
  MCP_PATH,
  PRIVACY_PATH,
  REGISTER_PATH,
  RESOURCE_METADATA_PREFIX,
} from './routes.js';
import { createServer, SERVER_TITLE } from './server.js';
import { createGateway, type Platform, type Services } from './services.js';
import { createConfirmations } from './tools/confirmation.js';
import {
  createWebSessionStore,
  finishWebLogin,
  handleAccount,
  handleLogin,
  isWebLogin,
  revokeApiKey,
  type AccountDeps,
} from './web/account.js';
import { pickLanguage } from './web/layout.js';
import { homePage, privacyPage } from './web/public-pages.js';

/** Open to anyone and costly: each one writes to storage or calls MyAnimeList. */
const RATE_LIMITED_PATHS = new Set([
  ACCOUNT_PATH,
  AUTHORIZE_PATH,
  CALLBACK_PATH,
  LOGIN_PATH,
  REGISTER_PATH,
]);

const MAX_REQUESTS_PER_MINUTE = 60;
/** Leaves room to finish within the function's 60 seconds. */
const CLEANUP_MS = 40_000;

export interface App {
  fetch(request: Request): Promise<Response>;
}

/** The whole server, on whichever store and host it is given. */
export function createApp(config: Config, platform: Platform, logger: Logger): App {
  const { store, waitUntil } = platform;
  const oauthData = createKeyValue(store, 'oauth');
  const env: AuthEnv = { OAUTH_KV: oauthData as unknown as KVNamespace };
  const accountData = createKeyValue(store, 'account');
  const apiKeys = createApiKeyStore(accountData);
  const gateway = createGateway(platform, config, logger);
  const vault = createTokenVault(store, config.malApp, logger);
  const authorizationServer = createAuthorizationServer(config, vault, logger);

  const accepts = (userId: string) => config.allowedUsers?.has(userId) ?? true;

  const mcp = new OAuthResourceServer<AuthEnv, Session>({
    resourceMetadata: {
      resource: config.mcpUrl,
      authorization_servers: [config.publicUrl],
      resource_name: SERVER_TITLE,
    },
    requiredScopes: [READ_SCOPE],
    validateToken: (requestEnv) => async (resource, token) => {
      if (apiKeys.recognizes(token)) {
        const key = await apiKeys.open(token);
        if (!key || !accepts(key.userId)) return null;
        return {
          props: sessionSchema.parse(key.data),
          audience: resource,
          expiresAt: key.expiresAt,
          scope: key.data.allowChanges ? [READ_SCOPE, WRITE_SCOPE] : [READ_SCOPE],
          userId: key.userId,
          clientId: 'api-key',
        };
      }
      const valid = await authorizationServer.validateToken(resource, token, requestEnv);
      // A session this version cannot read gets a 401, so the user signs in again.
      const session = sessionSchema.safeParse(valid?.props);
      return valid && session.success && accepts(session.data.userId)
        ? { ...valid, props: session.data }
        : null;
    },
    handler: {
      fetch(request, requestEnv, ctx) {
        const { auth } = ctx;
        if (!auth.scope.includes(READ_SCOPE)) return insufficientScope(auth, [READ_SCOPE]);

        const session = ctx.props;
        const services: Services = {
          logger,
          mal: gateway.forUser({
            id: session.userId,
            getAccessToken: (rejected) => vault.getAccessToken(session, rejected),
          }),
          confirmations: createConfirmations(session.vaultKey),
          // An app can ask for more permissions; a key is what it is.
          offersChanges: !apiKeys.recognizes(auth.token) || auth.scope.includes(WRITE_SCOPE),
          disconnect: async () => {
            const key = await apiKeys.open(auth.token);
            if (key) return revokeApiKey({ apiKeys, vault }, session, key.id);
            await vault.remove(session);
            await revokeConnection(authorizationServer.getOAuthApi(requestEnv), session);
          },
        };
        // Built per request so one user's session can never reach another's.
        const handler = createMcpHandler(() => createServer(config, services), {
          // Serve both 2026-07-28 clients and 2025-era clients (stateless).
          legacy: 'stateless',
          onerror: (error) => {
            logger.error('mcp_error', { message: error.message });
          },
        });
        return handler.fetch(request, {
          authInfo: {
            token: auth.token,
            clientId: auth.clientId ?? '',
            scopes: auth.scope,
            resource: new URL(config.mcpUrl),
            ...(auth.expiresAt !== undefined && { expiresAt: auth.expiresAt }),
          },
        });
      },
    },
  });

  const deps: LoginDeps & AccountDeps = {
    logger,
    oauth: authorizationServer.getOAuthApi(env),
    app: config.malApp,
    mal: gateway,
    vault,
    accepts,
    sessions: createWebSessionStore(accountData),
    apiKeys,
    publicUrl: config.publicUrl,
    mcpUrl: config.mcpUrl,
  };

  /** Slows down floods, counting each address and path separately. */
  async function isFlooding(request: Request, pathname: string): Promise<boolean> {
    // Vercel sets this header itself, so callers cannot choose it.
    const ip = request.headers.get('x-real-ip') ?? 'unknown';
    const count = await store.increment(`flood:${pathname}:${ip}`, 60);
    return count > MAX_REQUESTS_PER_MINUTE;
  }

  async function handleCleanUp(request: Request): Promise<Response> {
    const { cronSecret } = config;
    const given = request.headers.get('authorization') ?? '';
    if (cronSecret === undefined || !(await isSame(given, `Bearer ${cronSecret}`))) {
      return json({ error: 'unauthorized' }, 401);
    }
    const done = await cleanUp({
      store,
      purge: (cursor) =>
        authorizationServer.purgeExpiredData(env, cursor === undefined ? {} : { cursor }),
      deadline: Date.now() + CLEANUP_MS,
    });
    if (!done) logger.warn('cleanup_incomplete');
    return json({ done });
  }

  async function route(request: Request): Promise<Response> {
    // DNS-rebinding protection applies to every route.
    const badHost = hostHeaderValidationResponse(request, [...config.allowedHosts]);
    if (badHost) return badHost;
    const insecure = insecureRequestResponse(request, config.publicUrl);
    if (insecure) return insecure;

    const { pathname } = new URL(request.url);
    const ctx = createContext(waitUntil);

    if (pathname === HEALTH_PATH) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, HEAD' });
      }
      return json({ status: 'ok', version: config.serverVersion });
    }
    if (pathname === CLEANUP_PATH) return handleCleanUp(request);

    if (pathname === MCP_PATH) {
      const badOrigin = originValidationResponse(request, [...config.allowedOrigins]);
      if (badOrigin) return badOrigin;
      return mcp.fetch(request, env, ctx);
    }
    if (pathname.startsWith(RESOURCE_METADATA_PREFIX)) return mcp.fetch(request, env, ctx);

    if (RATE_LIMITED_PATHS.has(pathname) && (await isFlooding(request, pathname))) {
      return json({ error: 'too_many_requests' }, 429, { 'Retry-After': '60' });
    }

    switch (pathname) {
      case HOME_PATH:
        return homePage(config, pickLanguage(request));
      case PRIVACY_PATH:
        return privacyPage(config, pickLanguage(request));
      case LOGIN_PATH:
        return handleLogin(request, deps);
      case ACCOUNT_PATH:
        return handleAccount(request, deps);
      case AUTHORIZE_PATH:
        return handleAuthorize(request, deps);
      case CALLBACK_PATH:
        return isWebLogin(request) ? finishWebLogin(request, deps) : handleCallback(request, deps);
    }

    // Discovery, token, revocation and registration; 404 for anything else.
    return authorizationServer.fetch(request, env, ctx);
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

function createContext(waitUntil: Platform['waitUntil']): ExecutionContext {
  return { waitUntil, passThroughOnException: () => undefined, props: {} };
}

/** Compares digests, so the time taken says nothing about the secret. */
async function isSame(a: string, b: string): Promise<boolean> {
  const digest = (text: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return timingSafeEqual(Buffer.from(await digest(a)), Buffer.from(await digest(b)));
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}
