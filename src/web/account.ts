import * as z from 'zod/v4';

import { MAX_API_KEYS, type ApiKeyStore } from '../auth/api-keys.js';
import { CredentialStore, type OpenCredential } from '../auth/credentials.js';
import { identify } from '../auth/identity.js';
import {
  buildAuthorizeUrl,
  createVerifier,
  exchangeCode,
  type MalApp,
  type MalTokens,
} from '../auth/mal-oauth.js';
import { listConnections } from '../auth/oauth.js';
import { WRITE_SCOPE } from '../auth/scopes.js';
import { grantMetadataSchema } from '../auth/session.js';
import type { TokenVault, VaultEntry } from '../auth/token-vault.js';
import { errorMessage, type Logger } from '../infra/logger.js';
import type { MalGateway } from '../infra/mal-client.js';
import type { OAuthHelpers } from '../platform/oauth-library.js';
import type { KeyValue } from '../platform/store.js';
import { ACCOUNT_PATH, HOME_PATH, LOGIN_PATH } from '../routes.js';
import {
  accountPage,
  deletedPage,
  KEY_LIFETIMES_DAYS,
  KEY_NAME_MAX,
  loginPage,
  type AccountView,
} from './account-page.js';
import { errorPage, pickLanguage } from './layout.js';

const SESSION_SECONDS = 60 * 60;
const LOGIN_SECONDS = 10 * 60;
const DAY_SECONDS = 24 * 60 * 60;

// The __Host- prefix keeps other sites, subdomains included, from setting them.
const SESSION_COOKIE = '__Host-session';
/** Only the browser keeps the username: this server stores no profiles. */
const NAME_COOKIE = '__Host-name';
const LOGIN_COOKIE = '__Host-login';
/** Tells this site's own sign-ins from the ones of MCP clients at /callback. */
const LOGIN_STATE_PREFIX = 'web.';

/** A session only says who the user is: it has no access to MyAnimeList. */
type WebSession = Record<string, never>;
export type WebSessionStore = CredentialStore<WebSession, Record<string, never>>;

export function createWebSessionStore(records: KeyValue): WebSessionStore {
  return new CredentialStore(records, 'web', z.object({}), z.object({}));
}

const newKeySchema = z.object({
  name: z.string().trim().min(1).max(KEY_NAME_MAX),
  allow_changes: z.literal('yes').optional(),
  days: z.coerce.number().refine((days) => KEY_LIFETIMES_DAYS.some((allowed) => allowed === days)),
});
type NewKey = z.output<typeof newKeySchema>;

/** What the browser remembers while the user is at MyAnimeList. */
const ticketSchema = z.object({
  state: z.string(),
  verifier: z.string(),
  /** Set when the trip is to create a key, not to sign in. */
  newKey: newKeySchema.optional(),
});
type Ticket = z.output<typeof ticketSchema>;

export interface AccountDeps {
  readonly oauth: OAuthHelpers;
  readonly app: MalApp;
  readonly mal: MalGateway;
  readonly vault: TokenVault;
  readonly accepts: (userId: string) => boolean;
  readonly logger: Logger;
  readonly sessions: WebSessionStore;
  readonly apiKeys: ApiKeyStore;
  readonly publicUrl: string;
  readonly mcpUrl: string;
}

/** `/login`: shows the terms, and sends to MyAnimeList those who go on. */
export function handleLogin(request: Request, deps: AccountDeps): Response {
  if (request.method === 'GET') return loginPage(pickLanguage(request), new Headers());
  if (request.method !== 'POST') return methodNotAllowed('GET, POST');
  return refuseOtherSites(request, deps) ?? goToMyAnimeList(deps.app);
}

function goToMyAnimeList(app: MalApp, newKey?: NewKey): Response {
  const ticket: Ticket = {
    state: LOGIN_STATE_PREFIX + crypto.randomUUID() + crypto.randomUUID(),
    verifier: createVerifier(),
    newKey,
  };
  return redirect(
    buildAuthorizeUrl(app, ticket.state, ticket.verifier),
    cookie(LOGIN_COOKIE, Buffer.from(JSON.stringify(ticket)).toString('base64url'), LOGIN_SECONDS),
  );
}

export function isWebLogin(request: Request): boolean {
  const state = new URL(request.url).searchParams.get('state');
  return state?.startsWith(LOGIN_STATE_PREFIX) ?? false;
}

/** `/callback`, when the trip to MyAnimeList started on this website. */
export async function finishWebLogin(request: Request, deps: AccountDeps): Promise<Response> {
  if (request.method !== 'GET') return methodNotAllowed('GET');
  const params = new URL(request.url).searchParams;
  const ticket = readTicket(request);
  const forget = clearCookie(LOGIN_COOKIE);
  const fail = (detail: string, status: number) =>
    errorPage({
      detail,
      language: pickLanguage(request),
      status,
      from: 'account',
      headers: new Headers([['Set-Cookie', forget]]),
    });

  // Only this browser holds the cookie, so nobody can be signed in as another.
  if (ticket?.state !== params.get('state')) return fail('This sign-in has expired.', 400);
  const { newKey, verifier } = ticket;
  const session = newKey && (await openSession(request, deps));
  if (newKey && !session) return redirect(LOGIN_PATH, forget);

  const code = params.get('code');
  if (code === null) {
    return session
      ? show(request, session, deps, { notice: 'key_cancelled' }, [forget])
      : redirect(HOME_PATH, forget);
  }

  let tokens: MalTokens;
  let identity: Awaited<ReturnType<typeof identify>>;
  try {
    tokens = await exchangeCode(deps.app, code, verifier);
    identity = await identify(deps.mal, tokens);
  } catch (error) {
    deps.logger.error('web_login_failed', { message: errorMessage(error) });
    return fail('MyAnimeList did not complete the sign-in.', 502);
  }
  if (!deps.accepts(identity.userId)) {
    deps.logger.info('user_not_allowed');
    return fail('This is a private server, and this account is not on its list.', 403);
  }
  if (newKey && session) {
    // Otherwise the key would open an account that this page does not show.
    if (identity.userId !== session.userId) {
      return fail('MyAnimeList is signed in with a different account.', 403);
    }
    return createKey(request, session, deps, newKey, tokens, [forget]);
  }

  // MyAnimeList's tokens have served their purpose here, and are not kept.
  const { secret } = await deps.sessions.issue({
    userId: identity.userId,
    data: {},
    metadata: {},
    expiresAt: now() + SESSION_SECONDS,
  });
  return redirect(
    ACCOUNT_PATH,
    forget,
    cookie(SESSION_COOKIE, secret, SESSION_SECONDS),
    cookie(NAME_COOKIE, encodeURIComponent(identity.name), SESSION_SECONDS),
  );
}

type OpenSession = OpenCredential<WebSession>;

const openSession = (request: Request, { sessions }: AccountDeps): Promise<OpenSession | null> =>
  sessions.open(readCookie(request, SESSION_COOKIE) ?? '');

/** `/account`: shows the user's connections and keys, and changes them. */
export async function handleAccount(request: Request, deps: AccountDeps): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') return methodNotAllowed('GET, POST');
  const isPost = request.method === 'POST';
  const refusal = isPost ? refuseOtherSites(request, deps) : undefined;
  if (refusal) return refusal;

  const session = await openSession(request, deps);
  if (!session) return redirect(LOGIN_PATH, clearCookie(SESSION_COOKIE), clearCookie(NAME_COOKIE));
  return isPost ? change(request, session, deps) : show(request, session, deps);
}

const idSchema = z.string().regex(/^[\w-]{1,64}$/);

async function change(
  request: Request,
  session: OpenSession,
  deps: AccountDeps,
): Promise<Response> {
  const { userId } = session;
  const form = new URLSearchParams(await request.text());
  const id = idSchema.safeParse(form.get('id')).data;

  switch (form.get('action')) {
    case 'disconnect':
      if (id === undefined) break;
      await disconnect(deps, userId, id);
      return show(request, session, deps, { notice: 'disconnected' });
    case 'revoke-key':
      if (id === undefined) break;
      await revokeApiKey(deps, session, id);
      return show(request, session, deps, { notice: 'key_revoked' });
    case 'create-key': {
      const newKey = newKeySchema.safeParse(Object.fromEntries(form));
      if (!newKey.success) return show(request, session, deps, { notice: 'key_invalid' });
      if (await hasMaximumKeys(deps, userId)) {
        return show(request, session, deps, { notice: 'key_limit' });
      }
      return goToMyAnimeList(deps.app, newKey.data);
    }
    case 'sign-out':
      await deps.sessions.revoke(userId, session.id);
      return redirect(HOME_PATH, clearCookie(SESSION_COOKIE), clearCookie(NAME_COOKIE));
    case 'delete':
      if (form.get('confirm') !== 'yes') {
        return show(request, session, deps, { notice: 'confirm_delete' });
      }
      await deleteEverything(userId, deps);
      deps.logger.info('user_data_deleted');
      return deletedPage(
        pickLanguage(request),
        new Headers([
          ['Set-Cookie', clearCookie(SESSION_COOKIE)],
          ['Set-Cookie', clearCookie(NAME_COOKIE)],
        ]),
      );
  }
  return show(request, session, deps);
}

const hasMaximumKeys = async ({ apiKeys }: AccountDeps, userId: string) =>
  (await apiKeys.list(userId)).length >= MAX_API_KEYS;

async function createKey(
  request: Request,
  session: OpenSession,
  deps: AccountDeps,
  { name, days, allow_changes: choice }: NewKey,
  tokens: MalTokens,
  cookies: readonly string[],
): Promise<Response> {
  const { userId } = session;
  // Again: others may have been created since the form was sent.
  if (await hasMaximumKeys(deps, userId)) {
    return show(request, session, deps, { notice: 'key_limit' }, cookies);
  }
  const connection = await deps.vault.create(userId, tokens);
  const allowChanges = choice === 'yes';
  const createdAt = now();
  const expiresAt = createdAt + days * DAY_SECONDS;
  const { secret } = await deps.apiKeys.issue({
    userId,
    data: { ...connection, allowChanges },
    metadata: {
      name,
      createdAt,
      expiresAt,
      allowChanges,
      connectionId: connection.connectionId,
    },
    expiresAt,
  });
  deps.logger.info('api_key_created', { expiresAt });
  return show(request, session, deps, { newKey: secret }, cookies);
}

/** Ends a key together with the MyAnimeList sign-in it was made with. */
export async function revokeApiKey(
  { apiKeys, vault }: Pick<AccountDeps, 'apiKeys' | 'vault'>,
  { userId }: Pick<VaultEntry, 'userId'>,
  id: string,
): Promise<void> {
  const key = (await apiKeys.list(userId)).find((one) => one.id === id);
  if (!key) return;
  await vault.remove({ userId, connectionId: key.metadata.connectionId });
  await apiKeys.revoke(userId, id);
}

async function disconnect({ oauth, vault }: AccountDeps, userId: string, id: string) {
  const grant = (await listConnections(oauth, userId)).find((one) => one.id === id);
  if (!grant) return;
  const { connectionId } = grantMetadataSchema.safeParse(grant.metadata).data ?? {};
  if (connectionId !== undefined) await vault.remove({ userId, connectionId });
  await oauth.revokeGrant(id, userId);
}

/** The session goes last: if anything fails, the user can still try again. */
async function deleteEverything(userId: string, deps: AccountDeps): Promise<void> {
  for (const { id } of await listConnections(deps.oauth, userId)) {
    await deps.oauth.revokeGrant(id, userId);
  }
  for (const { id } of await deps.apiKeys.list(userId)) await deps.apiKeys.revoke(userId, id);
  await deps.vault.removeAll(userId);
  for (const { id } of await deps.sessions.list(userId)) await deps.sessions.revoke(userId, id);
}

async function show(
  request: Request,
  { userId }: OpenSession,
  { oauth, apiKeys, vault, mcpUrl }: AccountDeps,
  extra: Pick<AccountView, 'notice' | 'newKey'> = {},
  cookies: readonly string[] = [],
): Promise<Response> {
  const [grants, keys] = await Promise.all([listConnections(oauth, userId), apiKeys.list(userId)]);
  const view: AccountView = {
    ...extra,
    userName: readName(request),
    mcpUrl,
    connections: grants
      .map(({ id, metadata, createdAt, scope }) => {
        const label = grantMetadataSchema.safeParse(metadata).data;
        return {
          id,
          name: label?.clientName,
          destination: label?.destination,
          createdAt,
          allowChanges: scope.includes(WRITE_SCOPE),
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt),
    keys: await Promise.all(
      keys
        .sort((a, b) => b.metadata.createdAt - a.metadata.createdAt)
        .map(async ({ id, metadata: { name, expiresAt, allowChanges, connectionId } }) => ({
          id,
          name,
          expiresAt,
          allowChanges,
          works: await vault.has({ userId, connectionId }),
        })),
    ),
  };
  const headers = new Headers(cookies.map((value) => ['Set-Cookie', value]));
  return accountPage(view, pickLanguage(request), headers);
}

/** Against forged forms. Browsers always send Origin with a POST. */
function refuseOtherSites(request: Request, { publicUrl }: AccountDeps): Response | undefined {
  if (request.headers.get('origin') === publicUrl) return undefined;
  return errorPage({
    detail: 'Request from another site.',
    language: pickLanguage(request),
    status: 403,
    from: 'account',
  });
}

const now = () => Math.floor(Date.now() / 1000);

// Lax, not Strict: the user arrives at /callback from MyAnimeList's site.
const cookie = (name: string, value: string, maxAge: number) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${maxAge.toString()}`;

const clearCookie = (name: string) => cookie(name, '', 0);

function readCookie(request: Request, name: string): string | undefined {
  for (const pair of (request.headers.get('cookie') ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return undefined;
}

function readTicket(request: Request): Ticket | undefined {
  const text = Buffer.from(readCookie(request, LOGIN_COOKIE) ?? '', 'base64url').toString();
  try {
    return ticketSchema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

function readName(request: Request): string | undefined {
  try {
    const name = decodeURIComponent(readCookie(request, NAME_COOKIE) ?? '');
    return name === '' ? undefined : name;
  } catch {
    return undefined;
  }
}

function redirect(location: string, ...cookies: string[]): Response {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

function methodNotAllowed(allow: string): Response {
  return new Response(null, { status: 405, headers: { Allow: allow } });
}
