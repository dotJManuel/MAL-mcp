import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { vi } from 'vitest';

import { createLogger } from '../../src/infra/logger.js';
import { createMemoryStore } from '../../src/platform/store.js';
import { createServer } from '../../src/server.js';
import { createGateway } from '../../src/services.js';
import { MCP_URL, testConfig } from '../helpers.js';

/**
 * Connects a real MCP client to the server as a signed-in user, with
 * MyAnimeList replaced: `respond` gets each address and returns the JSON.
 */
export async function connect(respond: (url: URL) => unknown) {
  const requests: URL[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((address) => {
    const url = new URL(address);
    requests.push(url);
    const answer = respond(url);
    return Promise.resolve(answer instanceof Response ? answer : Response.json(answer));
  });
  const logger = createLogger(() => undefined);
  const platform = {
    store: createMemoryStore(),
    waitUntil: (promise: Promise<unknown>) => void promise,
  };
  const mal = createGateway(platform, testConfig, logger).forUser({
    id: '7',
    getAccessToken: () => Promise.resolve('token-7'),
  });
  const services = { mal, logger, disconnect: () => Promise.resolve() };
  const handler = createMcpHandler(() => createServer(testConfig, services));
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(MCP_URL, {
      fetch: (input, init) => handler.fetch(new Request(input, init)),
    }),
  );

  async function call(name: string, args: Record<string, unknown>) {
    const result = await client.callTool({ name, arguments: args });
    const block = result.content[0];
    return {
      isError: result.isError === true,
      text: block?.type === 'text' ? block.text : '',
      data: result.structuredContent as Record<string, unknown> | undefined,
    };
  }
  return { client, call, requests };
}
