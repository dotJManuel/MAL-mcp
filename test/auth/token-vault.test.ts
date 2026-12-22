import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTokenVault } from '../../src/auth/token-vault.js';
import { createLogger } from '../../src/infra/logger.js';
import { createMemoryStore } from '../../src/platform/store.js';
import { testConfig } from '../helpers.js';

const DAY = 24 * 60 * 60;
const logger = createLogger(() => undefined);

const tokens = (n: number, expiresIn = 28 * DAY) => ({
  accessToken: `access-${n.toString()}`,
  refreshToken: `refresh-${n.toString()}`,
  expiresIn,
});

/** MyAnimeList's answer to each renewal, in order. */
let answers: (() => Response)[];
let sent: (string | null)[];
const renewed = (n: number) => () =>
  Response.json({
    access_token: `access-${n.toString()}`,
    refresh_token: `refresh-${n.toString()}`,
    expires_in: 28 * DAY,
  });
const down = () => new Response('<html>', { status: 503 });
const refused = () => Response.json({ error: 'invalid_request' }, { status: 401 });

beforeEach(() => {
  answers = [];
  sent = [];
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    sent.push((init?.body as URLSearchParams).get('refresh_token'));
    await new Promise((resolve) => setTimeout(resolve, 30));
    const answer = answers.shift();
    if (!answer) throw new Error('unexpected renewal');
    return answer();
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const store = createMemoryStore();
  const open = () => createTokenVault(store, testConfig.malApp, logger);
  return { store, open, vault: open() };
}
const pass = (seconds: number) => {
  vi.setSystemTime(Date.now() + seconds * 1000);
};

describe('token vault', () => {
  it('gives back the token while it is recent', async () => {
    const { vault } = setup();
    const ref = await vault.create('c1', tokens(1));
    pass(6 * DAY);
    expect(await vault.getAccessToken(ref)).toBe('access-1');
    expect(sent).toEqual([]);
  });

  it('renews every week, well before the refresh token runs out', async () => {
    const { vault } = setup();
    const ref = await vault.create('c1', tokens(1));
    for (let n = 2; n < 10; n += 1) {
      pass(8 * DAY);
      answers.push(renewed(n));
      expect(await vault.getAccessToken(ref)).toBe(`access-${n.toString()}`);
    }
    expect(sent.at(-1)).toBe('refresh-8');
  });

  it('renews once for simultaneous requests on several instances', async () => {
    const { vault, open } = setup();
    const ref = await vault.create('c1', tokens(1, 3600));
    pass(3601);
    answers.push(renewed(2));
    const results = await Promise.all(Array.from({ length: 10 }, () => open().getAccessToken(ref)));
    expect(new Set(results)).toEqual(new Set(['access-2']));
    expect(sent).toEqual(['refresh-1']);
  });

  it('renews a refused token, unless someone already did', async () => {
    const { vault, open } = setup();
    const ref = await vault.create('c1', tokens(1));
    answers.push(renewed(2));
    const results = await Promise.all(
      [vault, open()].map((one) => one.getAccessToken(ref, 'access-1')),
    );
    expect(results).toEqual(['access-2', 'access-2']);
    expect(await vault.getAccessToken(ref, 'access-1')).toBe('access-2');
    expect(sent).toHaveLength(1);
  });

  it('goes on with a token that still works when it cannot be renewed', async () => {
    const { vault } = setup();
    const ref = await vault.create('c1', tokens(1));
    pass(8 * DAY);
    answers.push(down);
    expect(await vault.getAccessToken(ref)).toBe('access-1');
  });

  it('tells an outage from a withdrawn access once the token has expired', async () => {
    const { vault } = setup();
    const ref = await vault.create('c1', tokens(1, 3600));
    pass(3601);
    answers.push(down);
    await expect(vault.getAccessToken(ref)).rejects.toMatchObject({ kind: 'unavailable' });
    pass(2);
    answers.push(refused);
    await expect(vault.getAccessToken(ref)).rejects.toMatchObject({ kind: 'unauthorized' });
  });

  it('does not blame the user when MyAnimeList refuses this app', async () => {
    const { vault } = setup();
    const ref = await vault.create('c1', tokens(1, 3600));
    pass(3601);
    answers.push(() => Response.json({ error: 'invalid_client' }, { status: 401 }));
    await expect(vault.getAccessToken(ref)).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('takes over from an instance that died while renewing', async () => {
    const { vault, store } = setup();
    const ref = await vault.create('c1', tokens(1, 3600));
    pass(3601);
    await store.compareAndSet('mal-tokens-lock:c1', null, 'dead', 1);
    answers.push(renewed(2));
    expect(await vault.getAccessToken(ref)).toBe('access-2');
  });

  it('opens only with the key of that connection, and only its own record', async () => {
    const { vault, store } = setup();
    const a = await vault.create('a', tokens(1));
    const b = await vault.create('b', tokens(2));
    expect(a.vaultKey).not.toBe(b.vaultKey);
    const expired = { kind: 'unauthorized' };
    await expect(
      vault.getAccessToken({ connectionId: 'a', vaultKey: b.vaultKey }),
    ).rejects.toMatchObject(expired);

    const moved = (await store.read('mal-tokens:a')) ?? '';
    await store.write('mal-tokens:b', moved, 60);
    await expect(
      vault.getAccessToken({ connectionId: 'b', vaultKey: a.vaultKey }),
    ).rejects.toMatchObject(expired);
  });

  it('forgets a removed or abandoned connection', async () => {
    const { vault } = setup();
    const a = await vault.create('a', tokens(1));
    const b = await vault.create('b', tokens(2));
    await vault.remove('a');
    expect(await vault.has(a)).toBe(false);
    expect(await vault.has(b)).toBe(true);
    pass(32 * DAY);
    expect(await vault.has(b)).toBe(false);
  });
});
