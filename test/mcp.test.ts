import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';

import { SERVER_INSTRUCTIONS, SERVER_NAME } from '../src/server.js';
import { appFetch, MCP_URL } from './helpers.js';

describe('MCP endpoint', () => {
  let client: Client | undefined;

  afterEach(async () => {
    await client?.close();
    client = undefined;
  });

  it.each([
    {
      label: 'modern (2026-07-28)',
      options: { versionNegotiation: { mode: { pin: '2026-07-28' } } },
      expected: '2026-07-28',
    },
    { label: 'client default (2025 handshake)', options: {}, expected: '2025-11-25' },
  ] as const)('handshakes with the official client: $label', async ({ options, expected }) => {
    client = new Client({ name: 'test-client', version: '0.0.0' }, options);
    await client.connect(new StreamableHTTPClientTransport(MCP_URL, { fetch: appFetch }));

    expect(client.getNegotiatedProtocolVersion()).toBe(expected);
    expect(client.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: '0.1.0' });
    expect(client.getInstructions()).toBe(SERVER_INSTRUCTIONS);

    const { tools } = await client.listTools();
    expect(tools).toHaveLength(5);
  });

  it('serves older 2025-06-18 clients through the stateless legacy path', async () => {
    const res = await call({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'legacy-client', version: '0.0.0' },
      },
    });
    expect(res.status).toBe(200);
    const message = await readJsonRpc(res);
    expect(message).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: '2025-06-18', serverInfo: { name: SERVER_NAME } },
    });
  });
});

function call(body: unknown): Promise<Response> {
  return appFetch(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
}

/** Reads a JSON-RPC message from either a JSON body or a single-event SSE body. */
async function readJsonRpc(res: Response): Promise<unknown> {
  const text = await res.text();
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    const data = text
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .join('');
    return JSON.parse(data) as unknown;
  }
  return JSON.parse(text) as unknown;
}
