import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  authorizeUrl,
  Browser,
  location,
  ping,
  register,
  returnUrl,
  signIn,
  stubMal,
  webSignIn,
} from '../auth/flow.js';
import { mcpFetch, MCP_URL, recordNames, server } from '../helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;
let mal: ReturnType<typeof stubMal>;

beforeEach(() => {
  mal = stubMal({ alice: { id: 7 }, bob: { id: 8 } });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const page = async (browser: Browser) => (await browser.open('/account')).text();

/** IDs in the forms of one action, in page order. */
const ids = (html: string, action: string) =>
  [
    ...html.matchAll(
      new RegExp(`value="${action}"><input type="hidden" name="id" value="([^"]+)"`, 'g'),
    ),
  ].map(([, id]) => id ?? '');

const newKeyIn = (html: string) => /<code class="secret">([^<]+)<\/code>/.exec(html)?.[1] ?? '';

/** Creates a key, going through MyAnimeList as `code`. */
async function createKey(browser: Browser, name = 'My key', code = 'alice'): Promise<string> {
  const sent = browser.change({ action: 'create-key', name, days: '90' });
  return newKeyIn(await (await browser.open(await returnUrl(sent, code))).text());
}

async function getProfile(token: string) {
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(MCP_URL, { fetch: mcpFetch(token) }));
  return client.callTool({ name: 'get_my_profile', arguments: {} });
}

describe('website sign-in', () => {
  it('shows the privacy policy first, then goes through MyAnimeList', async () => {
    const browser = new Browser();
    expect((await browser.open('/account')).headers.get('location')).toBe('/login');
    const login = await browser.open('/login');
    expect(login.headers.has('location')).toBe(false);
    expect(await login.text()).toContain('you accept the <a href="/privacy">');
    expect(location(await browser.post('/login')).origin).toBe('https://myanimelist.net');

    const html = await page(await webSignIn('alice'));
    expect(html).toContain('Signed in as <strong>alice</strong>');
    expect(html).toContain('No connected apps.');
  });

  it('keeps neither the username nor any MyAnimeList token on the server', async () => {
    await webSignIn('alice');
    expect(await recordNames('account')).toHaveLength(1);
    expect(await recordNames('vault')).toEqual([]);
    const stored = JSON.stringify([...server.written]);
    expect(stored).not.toContain('alice');
    expect(stored).not.toMatch(/mal-(access|refresh)/);
  });

  it('protects its cookies', async () => {
    const browser = new Browser();
    const back = await browser.open(await returnUrl(browser.post('/login'), 'alice'));
    const cookies = back.headers.getSetCookie();
    expect(cookies.map((line) => line.split('=', 1)[0])).toEqual([
      '__Host-login',
      '__Host-session',
      '__Host-name',
    ]);
    for (const attribute of ['; Path=/', '; Secure', '; HttpOnly', '; SameSite=Lax']) {
      for (const cookie of cookies) expect(cookie).toContain(attribute);
    }
  });

  it('refuses a callback from another browser or used twice', async () => {
    const browser = new Browser();
    const url = await returnUrl(browser.post('/login'), 'alice');
    expect((await new Browser().open(url)).status).toBe(400);
    expect(mal.requests).toHaveLength(0);
    expect((await browser.open(url)).status).toBe(303);
    expect((await browser.open(url)).status).toBe(400);
  });

  it('refuses a sign-in started by another site', async () => {
    const response = await new Browser().post('/login', {}, 'https://evil.example');
    expect(response.status).toBe(403);
    expect(response.headers.has('set-cookie')).toBe(false);
  });

  it('handles cancelling and MyAnimeList failures', async () => {
    const browser = new Browser();
    const denied = (await returnUrl(browser.post('/login'), 'x')).replace('code=x', 'error=x');
    expect((await browser.open(denied)).headers.get('location')).toBe('/');
    const failed = await browser.open(await returnUrl(browser.post('/login'), 'nobody'));
    expect(failed.status).toBe(502);
    expect(failed.headers.getSetCookie().join()).not.toContain('__Host-session');
  });

  it('signs out for good', async () => {
    const browser = await webSignIn('alice');
    await browser.change({ action: 'sign-out' });
    expect((await browser.open('/account')).status).toBe(303);
    expect(await recordNames('account')).toEqual([]);
  });
});

describe('connected apps', () => {
  it('lists them, escaped, and disconnects just the chosen one', async () => {
    const evil = await register({ client_name: '<img src=x onerror=alert(1)>' });
    const first = await signIn('alice', evil);
    const second = await signIn('alice');
    const browser = await webSignIn('alice');

    const html = await page(browser);
    expect(html).not.toContain('<img');
    expect(html).toContain('client.example');
    const [newest = '', oldest = ''] = ids(html, 'disconnect');
    const target = html.indexOf('&#60;img') < html.indexOf('Test client') ? newest : oldest;

    const after = await (await browser.change({ action: 'disconnect', id: target })).text();
    expect(after).toContain('App disconnected');
    expect(ids(after, 'disconnect')).toHaveLength(1);
    expect((await ping(first.access_token)).status).toBe(401);
    expect((await ping(second.access_token)).status).toBe(200);
    // Its MyAnimeList tokens go with it.
    expect(await recordNames('vault')).toHaveLength(1);
  });

  it('never touches the apps or keys of another user', async () => {
    const tokens = await signIn('alice');
    const alice = await webSignIn('alice');
    const key = await createKey(alice);
    const html = await page(alice);
    const bob = await webSignIn('bob');
    expect(ids(await page(bob), 'disconnect')).toHaveLength(0);

    await bob.change({ action: 'disconnect', id: ids(html, 'disconnect')[0] ?? '' });
    await bob.change({ action: 'revoke-key', id: ids(html, 'revoke-key')[0] ?? '' });
    await bob.change({ action: 'disconnect', id: '../7:x' });
    expect((await getProfile(tokens.access_token)).isError).toBeFalsy();
    expect((await getProfile(key)).isError).toBeFalsy();
  });

  it.each(['https://evil.example', 'null', ''])(
    'refuses a form sent from origin %j',
    async (origin) => {
      const tokens = await signIn('alice');
      const browser = await webSignIn('alice');
      const response = await browser.change({ action: 'delete', confirm: 'yes' }, origin);
      expect(response.status).toBe(403);
      expect((await ping(tokens.access_token)).status).toBe(200);
    },
  );
});

describe('API keys', () => {
  it('give access to MCP as their owner, and are shown once', async () => {
    const browser = await webSignIn('alice');
    const key = await createKey(browser, '<b>Laptop</b>');
    expect(key).toMatch(/^atmcp_7_/);
    expect((await getProfile(key)).structuredContent).toMatchObject({ id: 7, name: 'alice' });

    const html = await page(browser);
    expect(html).toContain('&#60;b&#62;Laptop');
    expect(html).not.toContain(key);
    const stored = JSON.stringify([...server.written]);
    expect(stored).not.toMatch(/mal-(access|refresh)/);
    expect(stored).not.toContain(key.split('_')[3]);
  });

  it('are not created for another MyAnimeList account', async () => {
    const browser = await webSignIn('alice');
    expect(await createKey(browser, 'Mixed', 'bob')).toBe('');
    expect(await recordNames('vault')).toEqual([]);
    expect(await page(browser)).toContain('No API keys.');
  });

  it('are not created after cancelling, or once the session has ended', async () => {
    const browser = await webSignIn('alice');
    const start = () => browser.change({ action: 'create-key', name: 'x', days: '30' });
    const denied = (await returnUrl(start(), 'x')).replace('code=x', 'error=x');
    expect(await (await browser.open(denied)).text()).toContain('was not created');

    const late = await returnUrl(start(), 'alice');
    await browser.change({ action: 'sign-out' });
    expect((await browser.open(late)).headers.get('location')).toBe('/login');
    expect(await recordNames('vault')).toEqual([]);
  });

  it('stop working when revoked, leaving the rest', async () => {
    const browser = await webSignIn('alice');
    const [first, second] = [await createKey(browser), await createKey(browser)];
    const id = first.split('_')[2] ?? '';
    const html = await (await browser.change({ action: 'revoke-key', id })).text();
    expect(html).toContain('Key revoked');
    expect((await ping(first)).status).toBe(401);
    expect((await getProfile(second)).isError).toBeFalsy();
    expect(await recordNames('vault')).toHaveLength(1);
  });

  it('end on their own when the user withdraws the access', async () => {
    const key = await createKey(await webSignIn('alice'));
    mal.revoke('alice');
    expect((await getProfile(key)).isError).toBe(true);
    expect((await ping(key)).status).toBe(401);
    expect(await recordNames('vault')).toEqual([]);
  });

  it('keep working while they are used, and say so when they lapse', async () => {
    const key = await createKey(await webSignIn('alice'));
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    for (const days of [20, 40, 60]) {
      clock.mockReturnValue(start + days * DAY_MS);
      expect((await getProfile(key)).isError).toBeFalsy();
    }
    expect(mal.renewals()).toBe(3);

    const idle = await createKey(await webSignIn('alice'), 'Idle');
    expect(idle).not.toBe('');
    clock.mockReturnValue(start + 95 * DAY_MS);
    expect(await page(await webSignIn('alice'))).toContain('Lapsed after 30 days');
    // The first one was only valid for 90 days.
    expect((await ping(key)).status).toBe(401);
  });

  it('are limited in number, and need a name and a listed lifetime', async () => {
    const browser = await webSignIn('alice');
    const reply = async (name: string, days: string) =>
      (await browser.change({ action: 'create-key', name, days })).text();
    for (const [name, days] of [
      ['   ', '30'],
      ['x'.repeat(51), '30'],
      ['Forever', '99999'],
      ['Never', ''],
    ] as const) {
      expect(await reply(name, days)).toContain('Give the key a name');
    }
    // Moves the clock on, instead of waiting for the pace of MyAnimeList.
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now');
    for (let i = 1; i <= 10; i += 1) {
      clock.mockReturnValue(start + i * 3000);
      expect(await createKey(browser)).not.toBe('');
    }
    expect(await reply('One more', '30')).toContain('maximum number of keys');
  });

  it('are not interchangeable with website sessions', async () => {
    const browser = new Browser();
    const back = await browser.open(await returnUrl(browser.post('/login'), 'alice'));
    const session = /__Host-session=(web_[^;]+)/.exec(back.headers.getSetCookie().join())?.[1];
    expect(session).toBeDefined();
    expect((await ping(session ?? '')).status).toBe(401);

    const key = await createKey(browser);
    const response = await new Browser().open('/account', {
      headers: { cookie: `__Host-session=${key}` },
    });
    expect(response.status).toBe(303);
  });
});

describe('deleting the account', () => {
  it('asks for confirmation', async () => {
    const tokens = await signIn('alice');
    const browser = await webSignIn('alice');
    expect(await (await browser.change({ action: 'delete' })).text()).toContain('Tick the box');
    expect((await ping(tokens.access_token)).status).toBe(200);
  });

  it('leaves nothing of the user, and everything of the others', async () => {
    const alice = await signIn('alice');
    const bob = await signIn('bob');
    const browser = await webSignIn('alice');
    const elsewhere = await webSignIn('alice');
    const key = await createKey(browser);

    const response = await browser.change({ action: 'delete', confirm: 'yes' });
    expect(await response.text()).toContain('Your data has been deleted');

    expect((await ping(alice.access_token)).status).toBe(401);
    expect((await ping(key)).status).toBe(401);
    expect((await browser.open('/account')).status).toBe(303);
    expect((await elsewhere.open('/account')).status).toBe(303);
    expect((await getProfile(bob.access_token)).isError).toBeFalsy();

    for (const space of ['oauth', 'account', 'vault'] as const) {
      const names = await recordNames(space);
      expect(names.filter((name) => /(^|:)7:/.test(name))).toEqual([]);
    }
  });
});

describe('public pages', () => {
  it.each(['/', '/privacy', '/login'])('serves %s without cookies', async (path) => {
    const response = await new Browser().open(path);
    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    const spanish = await new Browser().open(path, { headers: { 'accept-language': 'es' } });
    expect(await spanish.text()).toContain('lang="es"');
  });

  it('still asks MCP clients for consent when the browser is signed in', async () => {
    const browser = await webSignIn('alice');
    const response = await browser.open(await authorizeUrl(await register()));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('name="decision"');
    expect(html).toContain('href="/privacy"');
  });
});
