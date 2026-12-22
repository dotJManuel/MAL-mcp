import { loadEnvFile } from 'node:process';

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createLogger } from '../../src/infra/logger.js';
import { createMemoryStore } from '../../src/platform/store.js';
import { createServer } from '../../src/server.js';
import { createGateway } from '../../src/services.js';
import { createConfirmations } from '../../src/tools/confirmation.js';
import { MCP_URL, testConfig } from '../helpers.js';

loadEnvFile('.env');

// One real call per tool, through the MCP server. The SDK validates each result
// against the output schema.
describe('tools against the real MyAnimeList API', () => {
  const logger = createLogger();
  const clientId = process.env['MAL_CLIENT_ID'] ?? '';
  const config = { ...testConfig, malApp: { ...testConfig.malApp, clientId } };
  const platform = { store: createMemoryStore(), waitUntil: () => undefined };
  // Public tools never use the user's token.
  const mal = createGateway(platform, config, logger).forUser({
    id: '7',
    getAccessToken: () => Promise.resolve('unused'),
  });
  const services = {
    mal,
    logger,
    confirmations: createConfirmations('unused'),
    offersChanges: false,
    disconnect: () => Promise.resolve(),
  };
  const handler = createMcpHandler(() => createServer(config, services));
  const client = new Client({ name: 'live-test', version: '0.0.0' });
  beforeAll(() =>
    client.connect(
      new StreamableHTTPClientTransport(MCP_URL, {
        fetch: (input, init) => handler.fetch(new Request(input, init)),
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
