import {
  OAuthAuthorizationServer,
  OAuthError,
  GrantType,
  type GrantSummary,
  type OAuthHelpers,
} from '../platform/oauth-library.js';
import * as z from 'zod/v4';

import type { Config } from '../config.js';
import type { Logger } from '../infra/logger.js';
import { AUTHORIZE_PATH, REGISTER_PATH, TOKEN_PATH } from '../routes.js';
import { isAllowedRedirect } from './redirects.js';
import { OFFLINE_SCOPE, READ_SCOPE, WRITE_SCOPE } from './scopes.js';
import { grantMetadataSchema, sessionSchema, type Session } from './session.js';
import type { TokenVault } from './token-vault.js';

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

/** The binding the OAuth library reads its storage from. */
export interface AuthEnv {
  readonly OAUTH_KV: KVNamespace;
}

export function createAuthorizationServer(
  config: Config,
  vault: TokenVault,
  logger: Logger,
): OAuthAuthorizationServer<AuthEnv> {
  return new OAuthAuthorizationServer<AuthEnv>({
    issuer: config.publicUrl,
    resources: [config.mcpUrl],
    authorizeEndpoint: AUTHORIZE_PATH,
    tokenEndpoint: TOKEN_PATH,
    // CIMD is what the MCP spec prefers; DCR covers clients without it.
    clientIdMetadataDocumentEnabled: true,
    clientRegistrationEndpoint: REGISTER_PATH,
    // Opens the door to app callbacks; redirects.ts decides which ones pass,
    // here and again on every authorization.
    allowPrivateUseRedirectUris: true,
    clientRegistrationCallback: ({ clientMetadata }) => {
      const uris = z.array(z.string()).safeParse(clientMetadata['redirect_uris']);
      if (uris.success && uris.data.some(isAllowedRedirect)) return;
      return {
        code: 'invalid_redirect_uri',
        description: 'Redirect URI must use https, or http on a loopback host',
      };
    },
    scopesSupported: [READ_SCOPE, WRITE_SCOPE, OFFLINE_SCOPE],
    accessTokenTTL: HOUR,
    // A connection lasts while it is used, and dies after 30 idle days.
    refreshTokenIdleTTL: 30 * DAY,
    tokenExchangeCallback: async ({ grantType, props }) => {
      if (grantType !== GrantType.REFRESH_TOKEN) return;
      const session = sessionSchema.safeParse(props);
      if (!session.success || !(await vault.has(session.data))) {
        // Ends the grant, so the client sends the user to sign in again.
        throw new OAuthError('invalid_grant', {
          description: 'The MyAnimeList sign-in has expired',
        });
      }
    },
    onError: ({ code, description, status }) => {
      logger.info('oauth_error', { code, description, status });
    },
  });
}

/** Every app the user has connected through OAuth. */
export async function listConnections(
  oauth: OAuthHelpers,
  userId: string,
): Promise<GrantSummary[]> {
  const grants: GrantSummary[] = [];
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(userId, cursor === undefined ? {} : { cursor });
    grants.push(...page.items);
    cursor = page.cursor;
  } while (cursor !== undefined);
  return grants;
}

/** Revokes the one connection a session belongs to, leaving the user's others. */
export async function revokeConnection(oauth: OAuthHelpers, session: Session): Promise<void> {
  for (const grant of await listConnections(oauth, session.userId)) {
    const metadata = grantMetadataSchema.safeParse(grant.metadata);
    if (metadata.success && metadata.data.connectionId === session.connectionId) {
      await oauth.revokeGrant(grant.id, session.userId);
      return;
    }
  }
}
