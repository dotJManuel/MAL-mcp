import * as z from 'zod/v4';

import { MalError } from '../infra/errors.js';

const AUTHORIZE_URL = 'https://myanimelist.net/v1/oauth2/authorize';
const TOKEN_URL = 'https://myanimelist.net/v1/oauth2/token';
const TIMEOUT_MS = 10_000;

/** This server's app, as registered in MyAnimeList's settings. */
export interface MalApp {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
}

export interface MalTokens {
  readonly accessToken: string;
  readonly refreshToken: string;
  /** Seconds the access token lasts from now. */
  readonly expiresIn: number;
}

const tokensSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
});
const errorSchema = z.object({ error: z.string() });

/** Fresh for every sign-in. 64 characters; MyAnimeList takes 43 to 128. */
export function createVerifier(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(48))).toString('base64url');
}

export function buildAuthorizeUrl(app: MalApp, state: string, verifier: string): string {
  const url = new URL(AUTHORIZE_URL);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    state,
    // The only method MyAnimeList supports. As this shows the verifier to the
    // browser, what protects the code is the client secret.
    code_challenge: verifier,
    code_challenge_method: 'plain',
  }).toString();
  return url.href;
}

export function exchangeCode(app: MalApp, code: string, verifier: string): Promise<MalTokens> {
  return requestTokens(app, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: app.redirectUri,
    code_verifier: verifier,
  });
}

/** Ends the life of the access token that came with this refresh token. */
export function refreshTokens(app: MalApp, refreshToken: string): Promise<MalTokens> {
  return requestTokens(app, { grant_type: 'refresh_token', refresh_token: refreshToken });
}

/**
 * Sent only once: codes and refresh tokens may stop working after one use.
 * Errors never carry MyAnimeList's answer, which could echo a secret.
 */
async function requestTokens(app: MalApp, params: Record<string, string>): Promise<MalTokens> {
  let response: Response;
  let body: unknown;
  try {
    response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        client_id: app.clientId,
        client_secret: app.clientSecret,
        ...params,
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.json();
  } catch {
    throw new MalError('unavailable', 'MyAnimeList sign-in is unreachable or unreadable');
  }
  const tokens = tokensSchema.safeParse(body);
  if (response.ok && tokens.success) {
    return {
      accessToken: tokens.data.access_token,
      refreshToken: tokens.data.refresh_token,
      expiresIn: tokens.data.expires_in,
    };
  }
  const { error } = errorSchema.safeParse(body).data ?? {};
  // Anything else, such as invalid_client, is not about this user.
  if (error === 'invalid_grant' || error === 'invalid_request') {
    throw new MalError('unauthorized', 'MyAnimeList rejected the sign-in');
  }
  throw new MalError(
    'unavailable',
    `MyAnimeList sign-in is unavailable (HTTP ${response.status.toString()})`,
  );
}
