import { describe, expect, it, vi } from 'vitest';
import * as z from 'zod/v4';

import { createLogger } from '../../src/infra/logger.js';
import {
  createMalGateway,
  type MalClientDeps,
  type PublicQuery,
} from '../../src/infra/mal-client.js';
import type { Permit } from '../../src/infra/request-pace.js';

type FetchFn = NonNullable<MalClientDeps['fetch']>;

const TITLE = { id: 1, title: 'Cowboy Bebop' };
const query: PublicQuery<typeof TITLE> = {
  name: 'GetAnime',
  path: ['anime', 1],
  params: { nsfw: true, fields: 'id,title', offset: undefined },
  schema: z.object({ id: z.number(), title: z.string() }),
  ttlSeconds: 60,
};

const ok = (): Response => Response.json(TITLE);
const refuse =
  (status: number, message = '', headers = {}) =>
  (): Response =>
    Response.json({ error: 'some_error', message }, { status, headers });

function setup(responses: (() => Response)[], overrides: Partial<MalClientDeps> = {}) {
  const store = new Map<string, unknown>();
  const blocks: number[] = [];
  const logs: string[] = [];
  const pending: Promise<unknown>[] = [];
  const fetchMock = vi.fn<FetchFn>(() => {
    const next = responses.shift();
    return next ? Promise.resolve(next()) : Promise.reject(new Error('unexpected request'));
  });
  const gateway = createMalGateway({
    clientId: 'client-id',
    fetch: fetchMock,
    limiter: {
      acquire: () => Promise.resolve<Permit>({ ok: true, delayMs: 0 }),
      block: (seconds) => {
        blocks.push(seconds);
        return Promise.resolve();
      },
    },
    cache: {
      get: (key) => Promise.resolve(store.get(key)),
      put: (key, value) => {
        store.set(key, value);
        return Promise.resolve();
      },
    },
    logger: createLogger((_level, line) => logs.push(line)),
    userAgent: 'test',
    waitUntil: (promise) => pending.push(promise),
    backoffBaseMs: 0,
    ...overrides,
  });
  const getAccessToken = vi.fn((rejected?: string) =>
    Promise.resolve(rejected === undefined ? 'token-7' : 'token-7-renewed'),
  );
  const client = gateway.forUser({ id: '7', getAccessToken });
  const headers = () => new Headers(fetchMock.mock.calls[0]?.[1].headers);
  return { client, getAccessToken, fetchMock, headers, store, blocks, logs, pending };
}

const hang: FetchFn = (_url, init) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => {
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

describe('MalClient', () => {
  it('reads public data as the app, never as the user, and caches it', async () => {
    const t = setup([ok]);
    expect(await t.client.getPublic(query)).toEqual(TITLE);
    await Promise.all(t.pending);
    const reordered = { ...query, params: { fields: 'id,title', nsfw: true } };
    expect(await t.client.getPublic(reordered)).toEqual(TITLE);

    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    expect(t.fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.myanimelist.net/v2/anime/1?fields=id%2Ctitle&nsfw=true',
    );
    expect(t.headers().get('x-mal-client-id')).toBe('client-id');
    expect(t.headers().has('authorization')).toBe(false);
  });

  it('reads private data as the user, without the cache in either direction', async () => {
    const mine = { id: 1, title: 'Mine' };
    const t = setup([ok, () => Response.json(mine)]);
    await t.client.getPublic(query);
    await Promise.all(t.pending);
    const cached = structuredClone([...t.store]);
    expect(await t.client.getAsUser(query)).toEqual(mine);
    await Promise.all(t.pending);

    expect([...t.store]).toEqual(cached);
    const sent = new Headers(t.fetchMock.mock.calls[1]?.[1].headers);
    expect(sent.get('authorization')).toBe('Bearer token-7');
    expect(sent.has('x-mal-client-id')).toBe(false);
  });

  it.each([
    ['404', refuse(404), 'not_found'],
    ['400', refuse(400, 'invalid q'), 'invalid_request'],
    ['400 about this app', refuse(400, 'Invalid client id'), 'unavailable'],
    ['401 without a user', refuse(401), 'unavailable'],
    ['404 page of a proxy', () => new Response('<html>', { status: 404 }), 'unavailable'],
    ['redirect', () => new Response(null, { status: 302 }), 'unavailable'],
    ['HTML with 200', () => new Response('<html>'), 'invalid_response'],
    ['unexpected data', () => Response.json({ id: 'x' }), 'invalid_response'],
  ])('maps %s without retrying or caching', async (_label, response, kind) => {
    const t = setup([response]);
    await expect(t.client.getPublic(query)).rejects.toMatchObject({ kind });
    await Promise.all(t.pending);
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    expect(t.store.size).toBe(0);
    expect(t.blocks).toEqual([]);
  });

  it('asks for another token when one is refused', async () => {
    const t = setup([refuse(401), ok]);
    expect(await t.client.getAsUser(query)).toEqual(TITLE);
    expect(t.getAccessToken.mock.calls).toEqual([[], ['token-7']]);
    const sent = new Headers(t.fetchMock.mock.calls[1]?.[1].headers);
    expect(sent.get('authorization')).toBe('Bearer token-7-renewed');
  });

  it('recognises a rejected sign-in, without logging the token', async () => {
    const t = setup([refuse(401, 'token is invalid'), refuse(401)]);
    await expect(t.client.getAsUser(query)).rejects.toMatchObject({ kind: 'unauthorized' });
    expect(t.logs.join()).not.toContain('token-7');
  });

  it.each([
    ['429 with a time', refuse(429, '', { 'retry-after': '37' }), 37],
    ['403, its answer to too many requests', refuse(403), 60],
    ['403 page of its firewall', () => new Response('<html>', { status: 403 }), 60],
  ])('stops everyone after a %s', async (_label, response, seconds) => {
    const t = setup([response]);
    await expect(t.client.getPublic(query)).rejects.toMatchObject({
      kind: 'rate_limited',
      retryAfterSeconds: seconds,
    });
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
    expect(t.blocks).toEqual([seconds]);
  });

  it('sends nothing when there is no turn left', async () => {
    const t = setup([ok], {
      limiter: {
        acquire: () => Promise.resolve<Permit>({ ok: false, retryAfterSeconds: 9 }),
        block: () => Promise.resolve(),
      },
    });
    await expect(t.client.getPublic(query)).rejects.toMatchObject({ retryAfterSeconds: 9 });
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('waits for its turn, and leaves the queue when cancelled', async () => {
    const limiter = {
      acquire: () => Promise.resolve<Permit>({ ok: true, delayMs: 60 }),
      block: () => Promise.resolve(),
    };
    const t = setup([ok], { limiter });
    const start = performance.now();
    await t.client.getPublic(query);
    expect(performance.now() - start).toBeGreaterThan(50);

    const cancelled = setup([ok], { limiter });
    const signal = AbortSignal.timeout(10);
    await expect(cancelled.client.getPublic(query, { signal })).rejects.toMatchObject({
      kind: 'cancelled',
    });
    expect(cancelled.fetchMock).not.toHaveBeenCalled();
  });

  it('recovers from passing failures, and gives up after three attempts', async () => {
    const failure = () => {
      throw new TypeError('network');
    };
    const down = () => new Response('bad gateway', { status: 502 });
    const t = setup([down, failure, ok]);
    expect(await t.client.getPublic(query)).toEqual(TITLE);

    const dead = setup([down, down, down, ok]);
    await expect(dead.client.getPublic(query)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(dead.fetchMock).toHaveBeenCalledTimes(3);
  });

  it('times out, and stops when the call is cancelled', async () => {
    const slow = setup([], { fetch: hang, timeoutMs: 20 });
    await expect(slow.client.getPublic(query)).rejects.toMatchObject({ kind: 'timeout' });

    const t = setup([], { fetch: hang });
    const signal = AbortSignal.timeout(10);
    await expect(t.client.getPublic(query, { signal })).rejects.toMatchObject({
      kind: 'cancelled',
    });
  });

  it('keeps identifiers inside their part of the address', async () => {
    const t = setup([ok]);
    await t.client.getPublic({ ...query, path: ['anime', '1/../../x?y'], params: {} });
    expect(t.fetchMock.mock.calls[0]?.[0]).toBe(
      'https://api.myanimelist.net/v2/anime/1%2F..%2F..%2Fx%3Fy',
    );
    for (const segment of ['', '.', '..']) {
      await expect(
        t.client.getPublic({ ...query, path: ['anime', segment] }),
      ).rejects.toMatchObject({ kind: 'invalid_request' });
    }
    expect(t.fetchMock).toHaveBeenCalledTimes(1);
  });

  it('makes a change as the user, once, whatever happens', async () => {
    const change = {
      name: 'Save',
      method: 'PATCH',
      path: ['anime', 1, 'my_list_status'],
      form: { score: '8', comments: 'a & b' },
      schema: query.schema,
    } as const;
    const t = setup([ok]);
    expect(await t.client.changeAsUser(change)).toEqual(TITLE);
    const [url, init] = t.fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.myanimelist.net/v2/anime/1/my_list_status');
    expect(init?.method).toBe('PATCH');
    expect((init?.body as URLSearchParams).toString()).toBe('score=8&comments=a+%26+b');
    expect(t.headers().get('authorization')).toBe('Bearer token-7');
    expect(t.store.size).toBe(0);

    const down = setup([() => new Response('bad gateway', { status: 502 }), ok]);
    await expect(down.client.changeAsUser(change)).rejects.toMatchObject({ kind: 'unavailable' });
    expect(down.fetchMock).toHaveBeenCalledTimes(1);

    // A refused token means that nothing was changed.
    const renewed = setup([refuse(401), ok]);
    expect(await renewed.client.changeAsUser(change)).toEqual(TITLE);
    expect(renewed.fetchMock.mock.calls[1]?.[1].method).toBe('PATCH');

    const gone = setup([() => new Response(null, { status: 200 })]);
    await expect(
      gone.client.changeAsUser({ ...change, method: 'DELETE', schema: z.unknown() }),
    ).resolves.toBeNull();
  });

  it('does not log what people look for', async () => {
    const t = setup([refuse(404)]);
    await expect(
      t.client.getPublic({ ...query, params: { q: 'private-search' } }),
    ).rejects.toThrow();
    expect(t.logs).toHaveLength(1);
    expect(t.logs[0]).not.toContain('private-search');
  });
});
