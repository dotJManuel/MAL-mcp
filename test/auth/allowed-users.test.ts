import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reconfigure, recordNames } from '../helpers.js';
import {
  approve,
  authorizeUrl,
  Browser,
  location,
  ping,
  register,
  returnUrl,
  signIn,
  stubMal,
  webSignIn,
} from './flow.js';

const onlyAlice = { allowedUsers: new Set(['7']) };

beforeEach(() => {
  stubMal({ alice: { id: 7 }, bob: { id: 8 } });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('a private server', () => {
  it('lets in the accounts on its list', async () => {
    reconfigure(onlyAlice);
    expect((await ping((await signIn('alice')).access_token)).status).toBe(200);
    expect((await (await webSignIn('alice')).open('/account')).status).toBe(200);
  });

  it('turns others away, and keeps nothing of them', async () => {
    reconfigure(onlyAlice);
    const browser = new Browser();
    const state = await approve(browser, await authorizeUrl(await register()));
    const back = location(await browser.open(`/callback?code=bob&state=${state}`));
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.has('code')).toBe(false);

    const web = new Browser();
    const refused = await web.open(await returnUrl(web.post('/login'), 'bob'));
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain('private server');
    expect((await web.open('/account')).status).toBe(303);
    expect(await recordNames('vault')).toEqual([]);
    expect(await recordNames('account')).toEqual([]);
  });

  it('stops serving those who are taken off the list, keys included', async () => {
    const alice = await signIn('alice');
    const bob = await signIn('bob');
    const browser = await webSignIn('bob');
    const sent = browser.change({ action: 'create-key', name: 'k', days: '30' });
    const page = await (await browser.open(await returnUrl(sent, 'bob'))).text();
    const key = /<code class="secret">([^<]+)</.exec(page)?.[1] ?? '';
    expect((await ping(key)).status).toBe(200);

    reconfigure(onlyAlice);
    expect((await ping(alice.access_token)).status).toBe(200);
    expect((await ping(bob.access_token)).status).toBe(401);
    expect((await ping(key)).status).toBe(401);
  });

  it('says so on its home page', async () => {
    const home = async () => (await new Browser().open('/')).text();
    expect(await home()).not.toContain('This server is private');
    reconfigure(onlyAlice);
    expect(await home()).toContain('This server is private');
  });
});
