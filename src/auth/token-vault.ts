import * as z from 'zod/v4';

import { MalError } from '../infra/errors.js';
import { errorMessage, type Logger } from '../infra/logger.js';
import type { Store } from '../platform/store.js';
import { refreshTokens, type MalApp, type MalTokens } from './mal-oauth.js';
import type { Session } from './session.js';

const DAY = 24 * 60 * 60;
/** MyAnimeList's refresh tokens last a month. */
const RECORD_TTL_SECONDS = 31 * DAY;
/** Renewing weekly keeps a connection alive while it is used now and then. */
const MAX_AGE_SECONDS = 7 * DAY;
/** Outlives a renewal, whose request times out after 10 seconds. */
const LOCK_TTL_SECONDS = 30;
const MAX_WAIT_MS = 15_000;
const POLL_MS = 150;

const recordSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  /** Epochs in seconds. */
  renewAt: z.number(),
  expiresAt: z.number(),
});
type Tokens = z.output<typeof recordSchema>;

export type VaultRef = Pick<Session, 'connectionId' | 'vaultKey'>;

export interface TokenVault {
  /** Keeps the tokens of a new connection. Returns the only key to them. */
  create(connectionId: string, tokens: MalTokens): Promise<VaultRef>;
  /**
   * An access token that should work, renewed if needed. `rejected` is one that
   * MyAnimeList has just refused, so it is not given back.
   */
  getAccessToken(ref: VaultRef, rejected?: string): Promise<string>;
  has(ref: VaultRef): Promise<boolean>;
  remove(connectionId: string): Promise<void>;
}

const now = () => Math.floor(Date.now() / 1000);
const recordKey = (connectionId: string) => `mal-tokens:${connectionId}`;
const lockKey = (connectionId: string) => `mal-tokens-lock:${connectionId}`;

/**
 * MyAnimeList's tokens, encrypted. Renewing them cancels the previous ones, so
 * one request does it at a time and every other one waits for the result,
 * whichever instance it runs on.
 */
export function createTokenVault(store: Store, app: MalApp, logger: Logger): TokenVault {
  async function save({ connectionId, vaultKey }: VaultRef, tokens: MalTokens): Promise<Tokens> {
    const issuedAt = now();
    const record: Tokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      renewAt: issuedAt + Math.min(Math.floor(tokens.expiresIn * 0.8), MAX_AGE_SECONDS),
      expiresAt: issuedAt + tokens.expiresIn,
    };
    const sealed = await seal(JSON.stringify(record), vaultKey, connectionId);
    await store.write(recordKey(connectionId), sealed, RECORD_TTL_SECONDS);
    return record;
  }

  async function load({ connectionId, vaultKey }: VaultRef): Promise<Tokens> {
    const sealed = await store.read(recordKey(connectionId));
    const text = sealed === null ? undefined : await open(sealed, vaultKey, connectionId);
    if (text === undefined) {
      throw new MalError('unauthorized', 'The MyAnimeList sign-in has expired');
    }
    return recordSchema.parse(JSON.parse(text));
  }

  /** Runs with the lock held. Undefined if someone else has it. */
  async function withLock<T>(connectionId: string, run: () => Promise<T>): Promise<T | undefined> {
    const key = lockKey(connectionId);
    const owner = crypto.randomUUID();
    if (!(await store.compareAndSet(key, null, owner, LOCK_TTL_SECONDS))) return undefined;
    try {
      return await run();
    } finally {
      // Lets it expire at once, unless it is already someone else's.
      await store.compareAndSet(key, owner, 'released', 1).catch((error: unknown) => {
        logger.warn('token_lock_not_released', { message: errorMessage(error) });
      });
    }
  }

  async function getAccessToken(ref: VaultRef, rejected?: string): Promise<string> {
    const works = (tokens: Tokens) => tokens.accessToken !== rejected && tokens.expiresAt > now();
    const isFresh = (tokens: Tokens) => works(tokens) && tokens.renewAt > now();
    const deadline = Date.now() + MAX_WAIT_MS;

    for (;;) {
      const tokens = await load(ref);
      if (isFresh(tokens)) return tokens.accessToken;
      try {
        const renewed = await withLock(ref.connectionId, async () => {
          // Someone may have renewed it between reading it and getting the lock.
          const latest = await load(ref);
          if (isFresh(latest)) return latest;
          return save(ref, await refreshTokens(app, latest.refreshToken));
        });
        if (renewed) return renewed.accessToken;
      } catch (error) {
        logger.warn('token_renewal_failed', { message: errorMessage(error) });
        if (!works(tokens)) throw error;
      }
      // It was only due for renewal: it still works for this request.
      if (works(tokens)) return tokens.accessToken;
      if (Date.now() > deadline) {
        throw new MalError('unavailable', 'MyAnimeList sign-in could not be renewed in time');
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  return {
    async create(connectionId, tokens) {
      const key = crypto.getRandomValues(new Uint8Array(32));
      const ref = { connectionId, vaultKey: Buffer.from(key).toString('base64') };
      await save(ref, tokens);
      return ref;
    },
    getAccessToken,
    has: async ({ connectionId }) => (await store.read(recordKey(connectionId))) !== null,
    remove: (connectionId) => store.remove(recordKey(connectionId)),
  };
}

const IV_BYTES = 12;

function importKey(vaultKey: string, usage: 'encrypt' | 'decrypt') {
  return crypto.subtle.importKey('raw', Buffer.from(vaultKey, 'base64'), 'AES-GCM', false, [usage]);
}

/** Bound to the connection, so one record cannot take the place of another. */
async function seal(text: string, vaultKey: string, connectionId: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const additionalData = Buffer.from(connectionId);
  const key = await importKey(vaultKey, 'encrypt');
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    Buffer.from(text),
  );
  return Buffer.concat([iv, Buffer.from(sealed)]).toString('base64');
}

/** Undefined if the key is not the one, or the record was changed. */
async function open(
  sealed: string,
  vaultKey: string,
  connectionId: string,
): Promise<string | undefined> {
  const bytes = Buffer.from(sealed, 'base64');
  const iv = bytes.subarray(0, IV_BYTES);
  const additionalData = Buffer.from(connectionId);
  try {
    const key = await importKey(vaultKey, 'decrypt');
    const text = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      bytes.subarray(IV_BYTES),
    );
    return Buffer.from(text).toString();
  } catch {
    return undefined;
  }
}
