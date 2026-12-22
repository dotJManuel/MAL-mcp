import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import { fetch } from 'undici';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createPublicAgent, isPublicAddress } from '../../src/platform/public-network.js';

describe('public addresses', () => {
  it.each(['1.1.1.1', '8.8.8.8', '2606:4700:4700::1111'])('accepts %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '169.254.169.254',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a00:1',
    'not-an-address',
  ])('rejects %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe('fetch on the public network', () => {
  let internal: Server;
  let port = '';
  let reached = 0;
  beforeAll(async () => {
    internal = createServer((_request, response) => {
      reached += 1;
      response.end('internal');
    });
    await new Promise<void>((resolve) => internal.listen(0, resolve));
    port = (internal.address() as AddressInfo).port.toString();
  });
  afterAll(() => {
    internal.close();
  });

  it.each(['localhost', '127.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '2130706433', '0x7f.1'])(
    'never connects to %s',
    async (host) => {
      const dispatcher = createPublicAgent();
      const attempt = fetch(`http://${host}:${port}/`, { dispatcher });
      await expect(attempt).rejects.toMatchObject({ cause: { name: 'PrivateAddressError' } });
      expect(reached).toBe(0);
      await dispatcher.close();
    },
  );
});
