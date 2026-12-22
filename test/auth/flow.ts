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
 * `mal-access-<name>-<sign-in>-<n>`: as in the real one, renewing cancels the
 * last access token of that sign-in, and leaves the others alone.
 */
export function stubMal(accounts: Partial<Record<string, FakeAccount>>) {
  resetServer();
  /** The current generation of each sign-in. They are independent. */
  const signIns: { name: string; generation: number }[] = [];
  const revoked = new Set<string>();
  const verifiers: (string | null)[] = [];
  const pages = new Map<string, () => Response>();
  const requests: Request[] = [];
  /** Whose list each change was made on. */
  const changes: string[] = [];
  let renewals = 0;
  let outage = false;

  function issue(index: number): Response {
    const signIn = signIns[index];
    if (!signIn) throw new Error('unknown sign-in');
    signIn.generation += 1;
    const id = `${signIn.name}-${index.toString()}-${signIn.generation.toString()}`;
    return Response.json({
      token_type: 'Bearer',
      expires_in: accounts[signIn.name]?.expiresIn ?? 2_678_400,
      access_token: `mal-access-${id}`,
      refresh_token: `mal-refresh-${id}`,
    });
  }
  /** The sign-in a token belongs to, if it is its current one. */
  function owner(token: string | null | undefined): number | undefined {
    const [, name = '', index = '', generation] =
      /^mal-(?:access|refresh)-(.+)-(\d+)-(\d+)$/.exec(token ?? '') ?? [];
    const current = signIns[Number(index)]?.generation.toString() === generation;
    return index !== '' && current && !revoked.has(name) ? Number(index) : undefined;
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
          const signIn = owner(form.get('refresh_token'));
          // Long enough for simultaneous requests to overlap.
          await new Promise((resolve) => setTimeout(resolve, 20));
          return signIn === undefined ? refuse('invalid_request', 401) : issue(signIn);
        }
        verifiers.push(form.get('code_verifier'));
        const code = form.get('code') ?? '';
        return code in accounts
          ? issue(signIns.push({ name: code, generation: 0 }) - 1)
          : refuse('invalid_request', 400);
      }

      if (request.url.startsWith('https://api.myanimelist.net/v2/')) {
        const signIn = owner(request.headers.get('authorization')?.replace('Bearer ', ''));
        const name = signIns[signIn ?? -1]?.name;
        if (name !== undefined && request.url.includes('/v2/anime/1')) {
          if (request.method === 'GET') {
            return Response.json({ id: 1, title: 'Bebop', my_list_status: { status: 'watching' } });
          }
          changes.push(name);
          return Response.json([]);
        }
        const id = accounts[name ?? '']?.id;
        return id === undefined ? refuse('invalid_token', 401) : Response.json({ id, name });
      }

      const page = pages.get(request.url);
      if (page) return page();
      throw new TypeError(`Unexpected request to ${request.url}`);
    });

  return {
    requests,
    changes,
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

  /** Submits a form on the account page. */
  change(fields: Record<string, string>, origin = BASE): Promise<Response> {
    return this.post('/account', fields, origin);
  }

  post(path: string, fields: Record<string, string> = {}, origin = BASE): Promise<Response> {
    return this.open(path, {
      method: 'POST',
      headers: { origin },
      body: new URLSearchParams(fields),
    });
  }

  submit(html: string, decision: 'approve' | 'deny', allowChanges = false): Promise<Response> {
    const handle = /name="handle" value="([^"]+)"/.exec(html)?.[1] ?? '';
    return this.open('/authorize', {
      method: 'POST',
      body: new URLSearchParams({
        handle,
        decision,
        ...(allowChanges && { allow_changes: 'yes' }),
      }),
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
export async function approve(browser: Browser, url: URL, allowChanges = false): Promise<string> {
  const page = await browser.open(url);
  const redirect = await browser.submit(await page.text(), 'approve', allowChanges);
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
  allowChanges = false,
): Promise<Tokens> {
  const id = clientId ?? (await register());
  const browser = new Browser();
  const state = await approve(
    browser,
    await authorizeUrl(id, { scope, redirect_uri: redirectUri }),
    allowChanges,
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

/** Signs in on the website. */
export async function webSignIn(name: string): Promise<Browser> {
  const browser = new Browser();
  const back = await browser.open(await returnUrl(browser.post('/login'), name));
  if (back.headers.get('location') !== '/account') throw new Error(await back.text());
  return browser;
}

/** Where MyAnimeList sends the browser back, after a redirect to it. */
export async function returnUrl(redirect: Promise<Response>, code: string): Promise<string> {
  const state = location(await redirect).searchParams.get('state') ?? '';
  return `/callback?code=${code}&state=${state}`;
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
