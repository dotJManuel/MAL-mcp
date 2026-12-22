import {
  AuthorizationError,
  authorizationErrorRedirect,
  CimdFetchError,
  type OAuthHelpers,
} from '../platform/oauth-library.js';
import type { MalGateway } from '../infra/mal-client.js';
import { errorMessage, type Logger } from '../infra/logger.js';
import { errorPage, pickLanguage } from '../web/layout.js';
import { identify } from './identity.js';
import { buildAuthorizeUrl, createVerifier, exchangeCode, type MalApp } from './mal-oauth.js';
import { consentPage } from './pages.js';
import { isAllowedRedirect, isAppRedirect } from './redirects.js';
import { OFFLINE_SCOPE, READ_SCOPE, WRITE_SCOPE } from './scopes.js';
import type { GrantMetadata, Session } from './session.js';
import type { TokenVault } from './token-vault.js';

export interface LoginDeps {
  readonly oauth: OAuthHelpers;
  readonly app: MalApp;
  readonly mal: MalGateway;
  readonly vault: TokenVault;
  /** Whether this server is open to a MyAnimeList user. */
  readonly accepts: (userId: string) => boolean;
  readonly logger: Logger;
}

/** To recognise the connection later. Kept short: grant metadata is limited. */
type ClientLabel = Required<Pick<GrantMetadata, 'clientName' | 'destination'>>;

/** Kept on this server while the user is at MyAnimeList. */
interface PendingLogin {
  readonly label: ClientLabel;
  readonly verifier: string;
  readonly allowChanges: boolean;
}

/**
 * `/authorize`: this server's own consent page, shown for every client before
 * anyone is sent to MyAnimeList. Without it, an attacker's client could ride on
 * the approval a user once gave to this server's MyAnimeList app.
 */
export function handleAuthorize(request: Request, deps: LoginDeps): Promise<Response> {
  return withErrorPages(request, deps.logger, async () => {
    if (request.method === 'GET') return showConsent(request, deps);
    if (request.method === 'POST') return decideConsent(request, deps);
    return new Response(null, { status: 405, headers: { Allow: 'GET, POST' } });
  });
}

/** `/callback`: MyAnimeList sends the user back here. */
export function handleCallback(request: Request, deps: LoginDeps): Promise<Response> {
  return withErrorPages(request, deps.logger, async () => {
    if (request.method !== 'GET') {
      return new Response(null, { status: 405, headers: { Allow: 'GET' } });
    }
    return finishLogin(request, deps);
  });
}

async function showConsent(request: Request, { oauth }: LoginDeps): Promise<Response> {
  const authRequest = await oauth.parseAuthRequest(request);
  if (!isAllowedRedirect(authRequest.redirectUri)) {
    throw new AuthorizationError('invalid_request', { description: 'Invalid redirect URI' });
  }
  const client = await oauth.describeConsent(authRequest);
  const consent = await oauth.beginConsent(authRequest);
  return consentPage(
    client,
    { handle: consent.handle, asksForChanges: authRequest.scope.includes(WRITE_SCOPE) },
    pickLanguage(request),
    consent.headers,
  );
}

async function decideConsent(request: Request, { oauth, app }: LoginDeps): Promise<Response> {
  const form = new URLSearchParams(await request.text());
  const handle = form.get('handle');
  if (handle === null) {
    throw new AuthorizationError('invalid_request', { description: 'Missing consent handle' });
  }
  if (form.get('decision') !== 'approve') {
    const denied = await oauth.denyConsent(request, handle);
    return new Response(null, { status: 302, headers: denied.headers });
  }
  const approved = await oauth.approveConsent(request, handle);
  const client = await oauth.describeConsent(approved.request);
  const label: ClientLabel = {
    clientName: client.clientName.slice(0, 80),
    destination: (isAppRedirect(client.redirectUri)
      ? `${new URL(client.redirectUri).protocol}//`
      : client.redirectHost
    ).slice(0, 80),
  };
  const verifier = createVerifier();
  const upstream = await oauth.beginUpstream(approved.request, {
    data: {
      label,
      verifier,
      allowChanges: form.get('allow_changes') === 'yes',
    } satisfies PendingLogin,
    headers: approved.headers,
  });
  upstream.headers.set('Location', buildAuthorizeUrl(app, upstream.state, verifier));
  return new Response(null, { status: 302, headers: upstream.headers });
}

async function finishLogin(request: Request, deps: LoginDeps): Promise<Response> {
  const { oauth, app, mal, vault, logger } = deps;
  const params = new URL(request.url).searchParams;
  const { request: authRequest, headers, data } = await oauth.finishUpstream<PendingLogin>(request);

  const code = params.get('code');
  if (params.has('error') || code === null) {
    headers.set('Location', authorizationErrorRedirect(authRequest, 'access_denied'));
    return new Response(null, { status: 302, headers });
  }

  let session: Session;
  try {
    const tokens = await exchangeCode(app, code, data.verifier);
    const { userId } = await identify(mal, tokens);
    if (!deps.accepts(userId)) {
      logger.info('user_not_allowed');
      headers.set('Location', authorizationErrorRedirect(authRequest, 'access_denied'));
      return new Response(null, { status: 302, headers });
    }
    session = await vault.create(userId, tokens);
  } catch (error) {
    logger.error('mal_login_failed', { message: errorMessage(error) });
    headers.set('Location', authorizationErrorRedirect(authRequest, 'temporarily_unavailable'));
    return new Response(null, { status: 302, headers });
  }

  const { redirectTo } = await oauth.completeAuthorization({
    request: authRequest,
    userId: session.userId,
    metadata: { ...data.label, connectionId: session.connectionId } satisfies GrantMetadata,
    // Read is the baseline, whatever the client asked for. Changes depend only
    // on the user: many clients never ask for more than they were first offered.
    scope: [
      READ_SCOPE,
      ...(data.allowChanges ? [WRITE_SCOPE] : []),
      ...(authRequest.scope.includes(OFFLINE_SCOPE) ? [OFFLINE_SCOPE] : []),
    ],
    props: session,
  });
  headers.set('Location', redirectTo);
  return new Response(null, { status: 302, headers });
}

/**
 * Redirects an error to the client only when the library has verified its
 * redirect URI; anything else is shown here. Unknown errors become a 500.
 */
async function withErrorPages(
  request: Request,
  logger: Logger,
  run: () => Promise<Response>,
): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    const language = pickLanguage(request);
    if (error instanceof AuthorizationError) {
      logger.info('authorization_rejected', { code: error.code, reason: error.description });
      if (
        error.redirectTo !== undefined &&
        isAllowedRedirect(error.redirectUri ?? error.redirectTo)
      ) {
        return new Response(null, { status: 302, headers: { Location: error.redirectTo } });
      }
      return errorPage({ detail: error.description, language });
    }
    if (error instanceof CimdFetchError) {
      logger.warn('client_metadata_failed', { reason: error.reason, detail: error.detail });
      return errorPage({ detail: 'This app could not be verified.', language });
    }
    logger.error('login_failed', { message: errorMessage(error) });
    return errorPage({ detail: 'Unexpected server error.', language, status: 500 });
  }
}
