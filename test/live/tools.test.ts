import { loadEnvFile } from 'node:process';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/infra/logger.js';
import { createMemoryStore } from '../../src/platform/store.js';
import { MCP_URL, testConfig } from '../helpers.js';

loadEnvFile('.env');

// Real calls, end to end through the server. The SDK validates each result
// against the output schema.
describe('tools against the real MyAnimeList API', () => {
  const app = createApp(
    { ...testConfig, malClientId: process.env['MAL_CLIENT_ID'] ?? '' },
    { store: createMemoryStore(), waitUntil: () => undefined },
    createLogger(),
  );
  const client = new Client({ name: 'live-test', version: '0.0.0' });
  beforeAll(() =>
    client.connect(
      new StreamableHTTPClientTransport(MCP_URL, {
        fetch: (input, init) => {
          const request = new Request(input, init);
          request.headers.set('host', MCP_URL.host);
          return app.fetch(request);
        },
      }),
    ),
  );
  afterAll(() => client.close());

  const including = (item: object) =>
    ({ results: expect.arrayContaining([expect.objectContaining(item)]) as unknown }) as const;

  it.each([
    ['search_titles', { type: 'anime', query: 'cowboy bebop' }, including({ id: 1 })],
    ['search_titles', { type: 'manga', query: '進撃の' }, including({ id: 23390 })],
    [
      'get_title',
      { type: 'anime', id: 5114 },
      { title_english: 'Fullmetal Alchemist: Brotherhood' },
    ],
    ['get_title', { type: 'manga', id: 2 }, { title: 'Berserk', serialized_in: ['Young Animal'] }],
    ['get_anime_ranking', { ranking: 'popularity', per_page: 50 }, { has_next_page: true }],
    ['get_manga_ranking', { ranking: 'novels', per_page: 50 }, { has_next_page: true }],
    ['get_seasonal_anime', { year: 1998, season: 'spring' }, including({ id: 1 })],
    ['get_seasonal_anime', {}, { page: 1, has_next_page: true }],
  ])('%s %j', async (name, args, expected) => {
    const result = await client.callTool({ name, arguments: args });
    const block = result.content[0];
    expect(result.isError, block?.type === 'text' ? block.text : '').not.toBe(true);
    expect(result.structuredContent).toMatchObject(expected);
  });
});
