import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { mcpFetch, MCP_URL } from '../helpers.js';
import { authorizeUrl, Browser, register, returnUrl, signIn, stubMal, webSignIn } from './flow.js';

const CHANGES = ['delete_my_list_entry', 'save_my_list_entry'];

let mal: ReturnType<typeof stubMal>;

beforeEach(() => {
  mal = stubMal({ alice: { id: 7 }, bob: { id: 8 } });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const changesOffered = async (token: string) => {
  const client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(new StreamableHTTPClientTransport(MCP_URL, { fetch: mcpFetch(token) }));
  const { tools } = await client.listTools();
  return tools
    .map(({ name }) => name)
    .filter((name) => CHANGES.includes(name))
    .sort();
};

const deleteEntry = (token: string, confirmation?: string) =>
  mcpFetch(token)(MCP_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'delete_my_list_entry', arguments: { type: 'anime', id: 1, confirmation } },
    }),
  });

describe('changes by several users', () => {
  it('never mix: codes are personal and each change uses its own sign-in', async () => {
    const connect = (name: string) => signIn(name, undefined, undefined, undefined, true);
    const [alice, bob] = [await connect('alice'), await connect('bob')];
    const codeFor = async (token: string) =>
      /\d{10}-[0-9a-f]{32}/.exec(await (await deleteEntry(token)).text())?.[0] ?? '';
    const codes = {
      alice: await codeFor(alice.access_token),
      bob: await codeFor(bob.access_token),
    };
    expect(codes.alice).not.toBe('');

    const stolen = await (await deleteEntry(bob.access_token, codes.alice)).text();
    expect(stolen).toContain('needs_confirmation');
    expect(mal.changes).toEqual([]);

    const both = await Promise.all([
      deleteEntry(alice.access_token, codes.alice),
      deleteEntry(bob.access_token, codes.bob),
    ]);
    for (const response of both) expect(await response.text()).toContain('Deleted');
    expect(mal.changes.sort()).toEqual(['alice', 'bob']);
  });
});

describe('permission to make changes', () => {
  it('is not granted because an app asks for it', async () => {
    const tokens = await signIn('alice', undefined, 'list:read list:write');
    expect(tokens.scope).toBe('list:read');

    const refused = await deleteEntry(tokens.access_token);
    expect(refused.status).toBe(403);
    const challenge = refused.headers.get('www-authenticate') ?? '';
    expect(challenge).toContain('insufficient_scope');
    expect(challenge).toContain('list:read list:write');
    expect(challenge).toContain('resource_metadata=');
  });

  it('is granted when the user ticks the box, whatever the app asked for', async () => {
    const tokens = await signIn('alice', undefined, 'list:read', undefined, true);
    expect(tokens.scope.split(' ').sort()).toEqual(['list:read', 'list:write']);
    const allowed = await deleteEntry(tokens.access_token);
    expect(allowed.status).toBe(200);
    expect(await allowed.text()).toContain('needs_confirmation');
    expect(await (await (await webSignIn('alice')).open('/account')).text()).toContain(
      'Can make changes',
    );
  });

  it('is an unticked box on the consent page', async () => {
    const url = await authorizeUrl(await register(), { scope: 'list:read list:write' });
    const page = await (await new Browser().open(url)).text();
    const box = /<input[^>]*name="allow_changes"[^>]*>/.exec(page)?.[0];
    expect(box).toBeDefined();
    expect(box).not.toContain('checked');
    expect(page).toContain('This app asks for this permission');
  });

  it('is chosen per API key, and read-only keys do not offer changes', async () => {
    const browser = await webSignIn('alice');
    const create = async (extra: Record<string, string>) => {
      const sent = browser.change({ action: 'create-key', name: 'k', days: '30', ...extra });
      const page = await browser.open(await returnUrl(sent, 'alice'));
      return /<code class="secret">([^<]+)</.exec(await page.text())?.[1] ?? '';
    };
    const readOnly = await create({});
    expect(await changesOffered(readOnly)).toEqual([]);
    expect(await (await deleteEntry(readOnly)).text()).not.toContain('needs_confirmation');

    const full = await create({ allow_changes: 'yes' });
    expect(await changesOffered(full)).toEqual(CHANGES);
    expect(await (await deleteEntry(full)).text()).toContain('needs_confirmation');
  });
});
