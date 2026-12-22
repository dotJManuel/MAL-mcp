import {
  Client,
  StreamableHTTPClientTransport,
  type ElicitResult,
} from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { vi } from 'vitest';

import { READ_SCOPE, WRITE_SCOPE } from '../../src/auth/scopes.js';
import { createLogger } from '../../src/infra/logger.js';
import { createMemoryStore } from '../../src/platform/store.js';
import { createServer } from '../../src/server.js';
import { createGateway } from '../../src/services.js';
import { createConfirmations } from '../../src/tools/confirmation.js';
import { MCP_URL, testConfig } from '../helpers.js';

export interface Change {
  readonly method: string;
  readonly path: string;
  readonly form: Record<string, string>;
}

/**
 * Connects a real MCP client to the server as a signed-in user, with
 * MyAnimeList replaced: `respond` gets each request and returns the JSON.
 */
export async function connect(
  respond: (url: URL, change?: Change) => unknown,
  /** Makes the client one that shows questions to the user, answered in order. */
  user?: {
    readonly answers: readonly ElicitResult[];
    readonly onQuestion?: (count: number) => void;
  },
) {
  const questions: string[] = [];
  const changes: Change[] = [];
  const requests: URL[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation((address, init) => {
    const url = new URL(address);
    requests.push(url);
    const method = init?.method ?? 'GET';
    const form = Object.fromEntries(new URLSearchParams(init?.body as URLSearchParams | undefined));
    const change = method === 'GET' ? undefined : { method, path: url.pathname, form };
    if (change) changes.push(change);
    const answer = respond(url, change);
    return Promise.resolve(answer instanceof Response ? answer : Response.json(answer));
  });
  const logger = createLogger(() => undefined);
  const store = createMemoryStore();
  const read = store.read.bind(store);
  // Forgets the pace of MyAnimeList, so that tests do not wait for it.
  store.read = (key) => (key === 'limiter:mal' ? Promise.resolve(null) : read(key));
  store.compareAndSet = () => Promise.resolve(true);
  const platform = {
    store,
    waitUntil: (promise: Promise<unknown>) => void promise,
  };
  const mal = createGateway(platform, testConfig, logger).forUser({
    id: '7',
    getAccessToken: () => Promise.resolve('token-7'),
  });
  const services = {
    mal,
    logger,
    confirmations: createConfirmations('key-of-7'),
    offersChanges: true,
    disconnect: () => Promise.resolve(),
  };
  const authInfo = { token: 't', clientId: 'c', scopes: [READ_SCOPE, WRITE_SCOPE] };
  const handler = createMcpHandler(() => createServer(testConfig, services));
  const client = new Client(
    { name: 'test', version: '0.0.0' },
    user && {
      capabilities: { elicitation: { form: {} } },
      versionNegotiation: { mode: { pin: '2026-07-28' } },
    },
  );
  if (user) {
    client.setRequestHandler('elicitation/create', ({ params }) => {
      questions.push(params.message);
      user.onQuestion?.(questions.length);
      return user.answers[questions.length - 1] ?? { action: 'cancel' };
    });
  }
  await client.connect(
    new StreamableHTTPClientTransport(MCP_URL, {
      fetch: (input, init) => handler.fetch(new Request(input, init), { authInfo }),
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
  return { client, call, requests, changes, questions };
}
