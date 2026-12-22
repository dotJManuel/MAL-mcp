import { isIP, type LookupFunction } from 'node:net';
import { lookup as resolve, type LookupAddress } from 'node:dns';

import ipaddr from 'ipaddr.js';
import { Agent, buildConnector, setGlobalDispatcher } from 'undici';

/** False for private, loopback, link-local (cloud metadata) and reserved ones. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  // Unwraps IPv4 addresses written as IPv6 before classifying them.
  return ipaddr.process(address).range() === 'unicast';
}

export class PrivateAddressError extends Error {
  override readonly name = 'PrivateAddressError';
  constructor() {
    super('Refusing to connect to an address outside the public internet');
  }
}

/** Resolves a name, failing if any of its addresses is not public. */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  resolve(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
    const [first] = addresses;
    if (error) callback(error, '', 0);
    else if (!first || !addresses.every(({ address }) => isPublicAddress(address))) {
      callback(new PrivateAddressError(), '', 0);
    } else if (options.all) callback(null, addresses);
    else callback(null, first.address, first.family);
  });
};

export function createPublicAgent(): Agent {
  const connect = buildConnector({ lookup: publicLookup });
  return new Agent({
    connect(options, callback) {
      // Names go through publicLookup; literal addresses are never looked up.
      const host = options.hostname.replace(/^\[|\]$/g, '');
      if (isIP(host) !== 0 && !isPublicAddress(host)) callback(new PrivateAddressError(), null);
      else connect(options, callback);
    },
  });
}

/**
 * Keeps every `fetch` of this process on the public internet. Clients choose
 * the URL of their metadata document, and could otherwise point it at internal
 * services. The check is made on the address being connected to, so a name
 * that changes its address after being checked gains nothing.
 */
export function restrictFetchToPublicNetwork(): void {
  setGlobalDispatcher(createPublicAgent());
}
