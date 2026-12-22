import { vi, type MockInstance } from 'vitest';

import {
  appFetch,
  BASE,
  CLIENT_ID,
  CLIENT_SECRET,
  mcpFetch,
  MCP_URL,
  resetServer,
} from '../helpers.js';

export const REDIRECT_URI = 'https://client.example/callback';

interface FakeAccount {
  readonly id: number;
  /** Lifetime of its access tokens, in seconds. */
  readonly expiresIn?: number;
}

/**
 * Starts the server over and replaces its network with a small MyAnimeList.
 * The code `<name>` signs in as that account. Its tokens are
 * `mal-access-<name>-<n>`: as in the real one, each renewal cancels the last.
 */
export function stubMal(accounts: Partial<Record<string, FakeAccount>>) {
  resetServer();
  const generations = new Map<string, number>();
  const revoked = new Set<string>();
  const verifiers: (string | null)[] = [];
  const pages = new Map<string, () => Response>();
  const requests: Request[] = [];
  let renewals = 0;
  let outage = false;

  function issue(name: string): Response {
    const generation = (generations.get(name) ?? 0) + 1;
    generations.set(name, generation);
    return Response.json({
      token_type: 'Bearer',
      expires_in: accounts[name]?.expiresIn ?? 2_415_600,
      access_token: `mal-access-${name}-${generation.toString()}`,
      refresh_token: `mal-refresh-${name}-${generation.toString()}`,
    });
  }
  /** The account a token belongs to, if it is the current one. */
  function owner(token: string | undefined): string | undefined {
    const [, name = '', generation] = /^mal-(?:access|refresh)-(.+)-(\d+)$/.exec(token ?? '') ?? [];
    const current = generations.get(name)?.toString() === generation && !revoked.has(name);
    return current && name in accounts ? name : undefined;
  }
  const refuse = (error: string, status: number) =>
    Response.json({ error, message: 'mal-secret-detail' }, { status });

  const spy: MockInstance<typeof fetch> = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      requests.push(request.clone());

      if (request.url === 'https://myanimelist.net/v1/oauth2/token') {
        const form = new URLSearchParams(await request.text());
        if (outage) return new Response('<html>', { status: 503 });
        if (form.get('client_id') !== CLIENT_ID || form.get('client_secret') !== CLIENT_SECRET) {
          return refuse('invalid_client', 401);
        }
        if (form.get('grant_type') === 'refresh_token') {
          renewals += 1;
          const name = owner(form.get('refresh_token') ?? undefined);
          // Long enough for simultaneous requests to overlap.
          await new Promise((resolve) => setTimeout(resolve, 20));
          return name === undefined ? refuse('invalid_request', 401) : issue(name);
        }
        verifiers.push(form.get('code_verifier'));
        const code = form.get('code') ?? '';
        return code in accounts ? issue(code) : refuse('invalid_grant', 400);
      }

      if (request.url.startsWith('https://api.myanimelist.net/v2/users/@me')) {
        const name = owner(request.headers.get('authorization')?.replace('Bearer ', ''));
        const id = name === undefined ? undefined : accounts[name]?.id;
        return id === undefined ? refuse('invalid_token', 401) : Response.json({ id, name });
      }

      const page = pages.get(request.url);
      if (page) return page();
      throw new TypeError(`Unexpected request to ${request.url}`);
    });

  return {
    requests,
    pages,
    verifiers,
    renewals: () => renewals,
    setOutage: (value: boolean) => {
      outage = value;
    },
    /** The user removes this server's app from their account. */
    revoke: (name: string) => revoked.add(name),
    restore: () => {
      spy.mockRestore();
    },
  };
}

/** A browser: keeps cookies, does not follow redirects. */
export class Browser {
  private readonly cookies = new Map<string, string>();

  async open(url: string | URL, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    if (cookie) headers.set('cookie', cookie);
    const response = await appFetch(new URL(url, BASE), {
      ...init,
      headers,
      redirect: 'manual',
    });
    for (const line of response.headers.getSetCookie()) {
      const pair = line.split(';', 1).join();
      const at = pair.indexOf('=');
      if (/max-age=0/i.test(line)) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  submit(html: string, decision: 'approve' | 'deny'): Promise<Response> {
    const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1] ?? '';
    return this.open('/authorize', {
      method: 'POST',
      body: new URLSearchParams({ handle, decision }),
    });
  }
}

export async function register(metadata: Record<string, unknown> = {}): Promise<string> {
  const response = await appFetch(`${BASE}/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Test client',
      redirect_uris: [REDIRECT_URI],
      token_endpoint_auth_method: 'none',
      ...metadata,
    }),
  });
  if (response.status !== 201) throw new Error(await response.text());
  return ((await response.json()) as { client_id: string }).client_id;
}

export const VERIFIER = 'v'.repeat(64);

export async function authorizeUrl(
  clientId: string,
  overrides: Record<string, string | undefined> = {},
): Promise<URL> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(VERIFIER));
  const url = new URL('/authorize', BASE);
  const params: Record<string, string | undefined> = {
    response_type: 'code',
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope: 'list:read',
    state: 'client-state',
    code_challenge: btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', ''),
    code_challenge_method: 'S256',
    resource: MCP_URL.href,
    ...overrides,
  };
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url;
}

export const location = (response: Response): URL =>
  new URL(response.headers.get('location') ?? 'missing:');

/** Goes through consent. Returns the `state` this server gave MyAnimeList. */
export async function approve(browser: Browser, url: URL): Promise<string> {
  const page = await browser.open(url);
  const redirect = await browser.submit(await page.text(), 'approve');
  return location(redirect).searchParams.get('state') ?? '';
}

export function token(params: Record<string, string>): Promise<Response> {
  return appFetch(`${BASE}/oauth/token`, {
    method: 'POST',
    body: new URLSearchParams(params),
  });
}

export interface Tokens {
  readonly access_token: string;
  readonly refresh_token: string;
  readonly scope: string;
}

/** The whole sign-in, from registration to tokens. */
export async function signIn(
  name: string,
  clientId?: string,
  scope = 'list:read',
  redirectUri = REDIRECT_URI,
): Promise<Tokens> {
  const id = clientId ?? (await register());
  const browser = new Browser();
  const state = await approve(
    browser,
    await authorizeUrl(id, { scope, redirect_uri: redirectUri }),
  );
  const back = await browser.open(`/callback?code=${name}&state=${state}`);
  const response = await token({
    grant_type: 'authorization_code',
    client_id: id,
    code: location(back).searchParams.get('code') ?? '',
    redirect_uri: redirectUri,
    code_verifier: VERIFIER,
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json() as Promise<Tokens>;
}

export const ping = (token: string): Promise<Response> =>
  mcpFetch(token)(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  });
