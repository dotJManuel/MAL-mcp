import { loadEnvFile } from 'node:process';

import { describe, expect, it } from 'vitest';
import * as z from 'zod/v4';

import { loadConfig } from '../../src/config.js';
import { createLogger } from '../../src/infra/logger.js';
import { createMemoryStore } from '../../src/platform/store.js';
import { createGateway } from '../../src/services.js';

loadEnvFile('.env');
const config = loadConfig({
  PUBLIC_URL: 'http://localhost:8788',
  SERVER_VERSION: '0.0.0',
  MAL_CLIENT_ID: process.env['MAL_CLIENT_ID'],
  // These calls never use it.
  MAL_CLIENT_SECRET: '0'.repeat(64),
});
const platform = {
  store: createMemoryStore(),
  waitUntil: (promise: Promise<unknown>) => void promise,
};
const user = { id: 'live-test', getAccessToken: () => Promise.resolve('not-a-token') };
const mal = createGateway(platform, config, createLogger()).forUser(user);
const title = z.object({ id: z.number(), title: z.string() });

describe('MyAnimeList API', () => {
  it('returns a title to a registered app', async () => {
    const query = { name: 'live', path: ['anime', 1], schema: title, ttlSeconds: 60 };
    expect(await mal.getPublic(query)).toMatchObject({ id: 1, title: 'Cowboy Bebop' });
  });

  it('returns pages of results', async () => {
    const schema = z.object({
      data: z.array(z.object({ node: title })),
      paging: z.object({ next: z.url().optional() }),
    });
    const params = { q: 'one piece', limit: 3 };
    const page = await mal.getPublic({
      name: 'live',
      path: ['manga'],
      params,
      schema,
      ttlSeconds: 60,
    });
    expect(page.data).toHaveLength(3);
    expect(page.paging.next).toBeDefined();
  });

  it.each([
    [['anime', 999_999_999], {}, 'not_found'],
    [['anime'], { q: 'a' }, 'invalid_request'],
  ])('reports %j %j as %s', async (path, params, kind) => {
    const query = { name: 'live', path, params, schema: title, ttlSeconds: 60 };
    await expect(mal.getPublic(query)).rejects.toMatchObject({ kind });
  });

  it('recognises a rejected sign-in', async () => {
    const query = { name: 'live', path: ['users', '@me'], schema: title };
    await expect(mal.getAsUser(query)).rejects.toMatchObject({ kind: 'unauthorized' });
  });
});
