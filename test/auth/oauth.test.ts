import {
  Client,
  StreamableHTTPClientTransport,
  type OAuthClientProvider,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appFetch, BASE, CLIENT_ID, CLIENT_SECRET, mcpFetch, MCP_URL, server } from '../helpers.js';
import {
  approve,
  authorizeUrl,
  Browser,
  location,
  ping,
  REDIRECT_URI,
  register,
  signIn,
  stubMal,
  token,
  VERIFIER,
} from './flow.js';

let mal: ReturnType<typeof stubMal>;

beforeEach(() => {
  mal = stubMal({
    alice: { id: 7 },
    bob: { id: 8 },
    brief: { id: 9, expiresIn: 1 },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function connect(accessToken: string): Promise<Client> {
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(MCP_URL, { fetch: mcpFetch(accessToken) }),
  );
  return client;
}

const myProfile = (client: Client) => client.callTool({ name: 'get_my_profile', arguments: {} });

describe('discovery', () => {
  it('points an anonymous client from the 401 to the metadata', async () => {
    const response = await appFetch(MCP_URL, { method: 'POST' });
    expect(response.status).toBe(401);
    const challenge = response.headers.get('www-authenticate') ?? '';
    expect(challenge).toContain('scope="list:read"');

    const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? '';
    expect(await (await appFetch(metadataUrl)).json()).toMatchObject({
      resource: MCP_URL.href,
      authorization_servers: [BASE],
      scopes_supported: ['list:read'],
    });
    const server = await appFetch(`${BASE}/.well-known/oauth-authorization-server`);
    expect(await server.json()).toMatchObject({
      issuer: BASE,
      code_challenge_methods_supported: ['S256'],
      client_id_metadata_document_supported: true,
      registration_endpoint: `${BASE}/oauth/register`,
      authorization_response_iss_parameter_supported: true,
    });
  });

  it('rejects an invented token', async () => {
    expect((await ping('7:abc:def')).status).toBe(401);
  });
});

describe('sign-in', () => {
  it('works end to end with the official MCP client', async () => {
    let clientInformation: StoredOAuthClientInformation | undefined;
    let tokens: StoredOAuthTokens | undefined;
    let verifier = '';
    let target: URL | undefined;
    const authProvider: OAuthClientProvider = {
      redirectUrl: REDIRECT_URI,
      clientMetadata: { client_name: 'Official client', redirect_uris: [REDIRECT_URI] },
      clientInformation: () => clientInformation,
      saveClientInformation: (value) => {
        clientInformation = value;
      },
      tokens: () => tokens,
      saveTokens: (value) => {
        tokens = value;
      },
      redirectToAuthorization: (url) => {
        target = url;
      },
      saveCodeVerifier: (value) => {
        verifier = value;
      },
      codeVerifier: () => verifier,
    };
    const transport = () =>
      new StreamableHTTPClientTransport(MCP_URL, { fetch: appFetch, authProvider });

    const first = transport();
    await expect(new Client({ name: 'a', version: '0' }).connect(first)).rejects.toThrow();
    if (!target) throw new Error('the client never started the sign-in');

    const browser = new Browser();
    const state = await approve(browser, target);
    const back = await browser.open(`/callback?code=alice&state=${state}`);
    await first.finishAuth(location(back).searchParams);

    const client = new Client({ name: 'a', version: '0' });
    await client.connect(transport());
    const profile = await myProfile(client);
    expect(profile.structuredContent).toMatchObject({ id: 7, name: 'alice' });
  });

  it('accepts a client identified by a metadata document', async () => {
    const id = 'https://app.example/client.json';
    mal.pages.set(id, () =>
      Response.json({
        client_id: id,
        client_name: 'Document client',
        redirect_uris: [REDIRECT_URI],
        token_endpoint_auth_method: 'none',
      }),
    );
    const page = await (await new Browser().open(await authorizeUrl(id))).text();
    expect(page).toContain('Published by <strong>app.example</strong>');
    expect((await signIn('alice', id)).scope).toBe('list:read');
  });

  it('asks for consent before going to AniList, on a page that cannot be framed', async () => {
    const clientId = await register({ client_name: '<script>alert(1)</script>"' });
    const browser = new Browser();
    const response = await browser.open(await authorizeUrl(clientId));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).not.toContain('<script');
    expect(html).toContain('<strong>client.example</strong>');
    expect(html).toContain('not verified');
    expect(response.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(response.headers.get('cache-control')).toBe('no-store');
    for (const attribute of [/^__Host-/, /; HttpOnly/i, /; Secure/i, /; SameSite=Lax/i]) {
      expect(response.headers.get('set-cookie')).toMatch(attribute);
    }

    const redirect = location(await browser.submit(html, 'approve'));
    expect(redirect.origin + redirect.pathname).toBe('https://myanimelist.net/v1/oauth2/authorize');
    expect(Object.fromEntries(redirect.searchParams)).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: `${BASE}/callback`,
      response_type: 'code',
      state: expect.stringMatching(/.{32,}/) as unknown,
      code_challenge: expect.stringMatching(/^[\w-]{64}$/) as unknown,
      code_challenge_method: 'plain',
    });
  });

  it('shows the page in Spanish and warns about local apps', async () => {
    const redirectUri = 'http://127.0.0.1:3000/cb';
    const clientId = await register({ redirect_uris: [redirectUri] });
    const response = await new Browser().open(
      await authorizeUrl(clientId, { redirect_uri: redirectUri }),
      { headers: { 'accept-language': 'es-MX,es;q=0.9,en;q=0.8' } },
    );
    expect(await response.text()).toContain('aplicación de tu equipo');
  });

  it('tells the client when the user cancels, here or on MyAnimeList', async () => {
    const clientId = await register();
    const browser = new Browser();
    const page = await browser.open(await authorizeUrl(clientId));
    const here = location(await browser.submit(await page.text(), 'deny'));

    const state = await approve(browser, await authorizeUrl(clientId));
    const there = location(await browser.open(`/callback?error=access_denied&state=${state}`));

    for (const url of [here, there]) {
      expect(url.origin + url.pathname).toBe(REDIRECT_URI);
      expect(Object.fromEntries(url.searchParams)).toMatchObject({
        error: 'access_denied',
        state: 'client-state',
        iss: BASE,
      });
    }
  });

  it('reports a failed MyAnimeList exchange without details', async () => {
    const browser = new Browser();
    const state = await approve(browser, await authorizeUrl(await register()));
    const url = location(await browser.open(`/callback?code=nobody&state=${state}`));
    expect(url.searchParams.get('error')).toBe('temporarily_unavailable');
    expect(url.searchParams.has('code')).toBe(false);
  });
});

describe('app callbacks', () => {
  const CLAUDE = 'claude://claude.ai/mcp-auth-callback/sdk';
  const metadata = (...uris: string[]) => ({ redirect_uris: uris });

  it('signs in the Claude desktop app, warning that access goes to a local app', async () => {
    const clientId = await register(metadata(CLAUDE));
    const page = await new Browser().open(await authorizeUrl(clientId, { redirect_uri: CLAUDE }));
    const html = await page.text();
    expect(html).toContain('<strong>claude://</strong>');
    expect(html).toContain('class="warning"');
    expect(html).not.toContain('<strong>claude.ai</strong>');

    const tokens = await signIn('alice', clientId, 'list:read', CLAUDE);
    expect((await ping(tokens.access_token)).status).toBe(200);
  });

  it.each([
    'evil://claude.ai/mcp-auth-callback/sdk',
    'claude://claude.ai/other',
    'claude://claude.ai/mcp-auth-callback/sdk/..',
    'claude://claude.ai/mcp-auth-callback/sdk?next=x',
    'CLAUDE://claude.ai/mcp-auth-callback/sdk',
    'com.example.app:/callback',
    'http://evil.example/cb',
    'javascript:alert(1)',
  ])('does not register %s', async (uri) => {
    await expect(register(metadata(uri))).rejects.toThrow(/redirect/i);
  });

  it('never sends anything to an app address listed next to a valid one', async () => {
    const other = 'evil://claude.ai/callback';
    const clientId = await register(metadata(REDIRECT_URI, other));
    // The second request is also invalid, which normally redirects an error.
    for (const overrides of [{}, { code_challenge_method: 'plain' }]) {
      const url = await authorizeUrl(clientId, { redirect_uri: other, ...overrides });
      const response = await new Browser().open(url);
      expect(response.status).toBe(400);
      expect(response.headers.has('location')).toBe(false);
    }
  });
});

describe('attacks on the sign-in', () => {
  it('refuses a consent form submitted from another browser', async () => {
    const page = await new Browser().open(await authorizeUrl(await register()));
    const response = await new Browser().submit(await page.text(), 'approve');
    expect(response.status).toBe(400);
    expect(response.headers.has('location')).toBe(false);
  });

  it('refuses a callback without state, from another browser, or repeated', async () => {
    const browser = new Browser();
    const state = await approve(browser, await authorizeUrl(await register()));
    const url = `/callback?code=alice&state=${state}`;

    expect((await browser.open('/callback?code=alice')).status).toBe(400);
    expect((await new Browser().open(url)).status).toBe(400);
    expect(mal.requests).toHaveLength(0);

    expect((await browser.open(url)).status).toBe(302);
    expect((await browser.open(url)).status).toBe(400);
  });

  it('never redirects to an unregistered address', async () => {
    const response = await new Browser().open(
      await authorizeUrl(await register(), { redirect_uri: 'https://evil.example/cb' }),
    );
    expect(response.status).toBe(400);
    expect(response.headers.has('location')).toBe(false);
  });

  it.each([
    ['no PKCE', { code_challenge: undefined, code_challenge_method: undefined }],
    ['plain PKCE', { code_challenge_method: 'plain' }],
    ['a token for another server', { resource: 'https://other.example/mcp' }],
  ])('refuses %s', async (_label, overrides) => {
    const response = await new Browser().open(await authorizeUrl(await register(), overrides));
    expect(location(response).searchParams.get('error')).toBeTruthy();
  });

  it('refuses a code with the wrong verifier, and a code used twice', async () => {
    const clientId = await register();
    const getCode = async () => {
      const browser = new Browser();
      const state = await approve(browser, await authorizeUrl(clientId));
      const back = await browser.open(`/callback?code=alice&state=${state}`);
      return location(back).searchParams.get('code') ?? '';
    };
    const exchange = (code: string, verifier: string) =>
      token({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: REDIRECT_URI,
        code_verifier: verifier,
      });

    expect((await exchange(await getCode(), 'x'.repeat(64))).status).toBe(400);
    const code = await getCode();
    expect((await exchange(code, VERIFIER)).status).toBe(200);
    expect((await exchange(code, VERIFIER)).status).toBe(400);
  });
});

describe('sessions', () => {
  it('uses a new PKCE verifier for each sign-in', async () => {
    await signIn('alice');
    await signIn('alice');
    expect(new Set(mal.verifiers).size).toBe(2);
    for (const verifier of mal.verifiers) expect(verifier).toMatch(/^[\w-]{64}$/);
  });

  it('never lets one user see another, even at the same time', async () => {
    const [alice, bob] = [await signIn('alice'), await signIn('bob')];
    const [a, b] = await Promise.all([connect(alice.access_token), connect(bob.access_token)]);
    const results = await Promise.all([a, b, a, b].map(myProfile));
    expect(results.map(({ structuredContent }) => structuredContent)).toMatchObject([
      { id: 7, name: 'alice' },
      { id: 8, name: 'bob' },
      { id: 7, name: 'alice' },
      { id: 8, name: 'bob' },
    ]);
  });

  it('lets several people sign in at once', async () => {
    const names = ['alice', 'bob', 'alice', 'bob', 'alice'];
    const started = Date.now();
    await Promise.all(names.map((name) => signIn(name)));
    // They share only the overall pace, whose burst fits them all.
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('keeps every MyAnimeList token out of storage, responses and logs', async () => {
    const logs: string[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => logs.push(args.join(' ')));
    }
    const tokens = await signIn('alice');
    const result = await myProfile(await connect(tokens.access_token));

    const stored = [...server.written];
    for (const space of ['oauth/', 'vault/7:']) {
      expect(stored.some(([key]) => key.startsWith(space))).toBe(true);
    }
    const everything = JSON.stringify([tokens, result, stored, logs]);
    expect(everything).not.toMatch(/mal-(access|refresh|secret)/);
    expect(everything).not.toContain(CLIENT_SECRET);
    expect(JSON.stringify([stored, logs])).not.toContain(tokens.access_token);
    // Nor anything about the person besides their number.
    expect(JSON.stringify(stored)).not.toContain('alice');
  });

  it('renews an expired sign-in once, however many requests need it', async () => {
    const clients = await Promise.all(
      [await signIn('brief')].flatMap(({ access_token: token }) => [
        connect(token),
        connect(token),
        connect(token),
      ]),
    );
    await new Promise((resolve) => setTimeout(resolve, 1000));
    // Long-lived from now on, so that a single renewal is enough.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    const results = await Promise.all(clients.map(myProfile));
    for (const result of results) expect(result.structuredContent).toMatchObject({ id: 9 });
    expect(mal.renewals()).toBe(1);
  });

  it('ends only the affected connection when the user withdraws the access', async () => {
    const alice = await signIn('alice');
    const bob = await signIn('bob');
    const client = await connect(alice.access_token);
    mal.revoke('alice');

    const result = await myProfile(client);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain('connected again');
    expect((await ping(alice.access_token)).status).toBe(401);
    expect((await ping(bob.access_token)).status).toBe(200);
  });

  it('keeps the connection when MyAnimeList is down', async () => {
    const { access_token } = await signIn('brief');
    const client = await connect(access_token);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    mal.setOutage(true);
    const down = await myProfile(client);
    expect(JSON.stringify(down.content)).toContain('usually temporary');
    mal.setOutage(false);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1100);
    expect((await myProfile(client)).structuredContent).toMatchObject({ id: 9 });
  });

  it('refreshes the connection, unless its MyAnimeList sign-in is gone', async () => {
    const clientId = await register();
    const refresh = (refreshToken: string) =>
      token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken });

    const response = await refresh((await signIn('alice', clientId)).refresh_token);
    expect(response.status).toBe(200);
    const next = (await response.json()) as { access_token: string; refresh_token: string };
    expect((await ping(next.access_token)).status).toBe(200);

    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 29 * 24 * 60 * 60 * 1000);
    const renewed = await refresh(next.refresh_token);
    expect(renewed.status).toBe(200);
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const last = ((await renewed.json()) as { refresh_token: string }).refresh_token;
    const expired = await refresh(last);
    expect(expired.status).toBe(400);
    expect(await expired.json()).toMatchObject({ error: 'invalid_grant' });
  });

  it('asks for the read scope when a token lacks it', async () => {
    const clientId = await register();
    const { refresh_token } = await signIn('alice', clientId, 'list:read offline_access');
    const response = await token({
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token,
      scope: 'offline_access',
    });
    const narrowed = (await response.json()) as { access_token: string };
    const refused = await ping(narrowed.access_token);
    expect(refused.status).toBe(403);
    expect(refused.headers.get('www-authenticate')).toContain('insufficient_scope');
  });

  it('stops when the client signs out', async () => {
    const clientId = await register();
    const tokens = await signIn('alice', clientId);
    await token({ client_id: clientId, token: tokens.refresh_token });
    expect((await ping(tokens.access_token)).status).toBe(401);
  });
});
