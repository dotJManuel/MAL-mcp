import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/infra/logger.js';
import { createMemoryStore } from '../../src/platform/store.js';
import { MCP_URL, testConfig } from '../helpers.js';

/**
 * Connects a real MCP client to the whole server, with only MyAnimeList
 * replaced: `respond` gets each address and returns the answer's JSON.
 */
export async function connect(respond: (url: URL) => unknown) {
  const requests: URL[] = [];
  const logs: string[] = [];
  const platform = {
    store: createMemoryStore(),
    waitUntil: (promise: Promise<unknown>) => void promise,
    fetch: (address: string) => {
      const url = new URL(address);
      requests.push(url);
      const answer = respond(url);
      return Promise.resolve(answer instanceof Response ? answer : Response.json(answer));
    },
  };
  const app = createApp(
    testConfig,
    platform,
    createLogger((_level, line) => logs.push(line)),
  );
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(MCP_URL, {
      fetch: (input, init) => {
        const request = new Request(input, init);
        request.headers.set('host', MCP_URL.host);
        return app.fetch(request);
      },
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
  return { client, call, requests, logs };
}
