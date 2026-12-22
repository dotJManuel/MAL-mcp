import * as z from 'zod/v4';

import { MalError } from '../infra/errors.js';
import { errorMessage, type Logger } from '../infra/logger.js';
import { createKeyValue, type KeyValue, type Store } from '../platform/store.js';
import { refreshTokens, type MalApp, type MalTokens } from './mal-oauth.js';
import { createKey, seal, unseal } from './sealing.js';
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

/** Locates the tokens of a connection, without the means to read them. */
export type VaultEntry = Pick<Session, 'userId' | 'connectionId'>;

export interface TokenVault {
  /** Keeps the tokens of a new connection. Returns the only key to them. */
  create(userId: string, tokens: MalTokens): Promise<Session>;
  /**
   * An access token that should work, renewed if needed. `rejected` is one that
   * MyAnimeList has just refused, so it is not given back.
   */
  getAccessToken(session: Session, rejected?: string): Promise<string>;
  has(entry: VaultEntry): Promise<boolean>;
  remove(entry: VaultEntry): Promise<void>;
  /** Everything of a user, even what no connection refers to any more. */
  removeAll(userId: string): Promise<void>;
}

const now = () => Math.floor(Date.now() / 1000);
const recordName = ({ userId, connectionId }: VaultEntry) => `${userId}:${connectionId}`;
const lockKey = (connectionId: string) => `mal-tokens-lock:${connectionId}`;

/** Where the vault keeps its records. */
export const createVaultRecords = (store: Store): KeyValue => createKeyValue(store, 'vault');

/**
 * MyAnimeList's tokens, encrypted. Renewing them cancels the previous ones, so
 * one request does it at a time and every other one waits for the result,
 * whichever instance it runs on.
 */
export function createTokenVault(store: Store, app: MalApp, logger: Logger): TokenVault {
  const records = createVaultRecords(store);
  const has = async (entry: VaultEntry) => (await records.get(recordName(entry))) !== null;

  async function save(session: Session, tokens: MalTokens): Promise<Tokens> {
    const issuedAt = now();
    const record: Tokens = {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      renewAt: issuedAt + Math.min(Math.floor(tokens.expiresIn * 0.8), MAX_AGE_SECONDS),
      expiresAt: issuedAt + tokens.expiresIn,
    };
    const name = recordName(session);
    await records.put(name, await seal(JSON.stringify(record), session.vaultKey, name), {
      expirationTtl: RECORD_TTL_SECONDS,
    });
    return record;
  }

  async function load(session: Session): Promise<Tokens> {
    const name = recordName(session);
    const sealed = await records.get(name);
    const text = sealed === null ? undefined : await unseal(sealed, session.vaultKey, name);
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

  async function getAccessToken(session: Session, rejected?: string): Promise<string> {
    const works = (tokens: Tokens) => tokens.accessToken !== rejected && tokens.expiresAt > now();
    const isFresh = (tokens: Tokens) => works(tokens) && tokens.renewAt > now();
    const deadline = Date.now() + MAX_WAIT_MS;

    for (;;) {
      const tokens = await load(session);
      if (isFresh(tokens)) return tokens.accessToken;
      try {
        const renewed = await withLock(session.connectionId, async () => {
          // Someone may have renewed it between reading it and getting the lock.
          const latest = await load(session);
          if (isFresh(latest)) return latest;
          const renewed = await refreshTokens(app, latest.refreshToken);
          // The user may have disconnected meanwhile: that must not undo it.
          if (!(await has(session))) {
            throw new MalError('unauthorized', 'The connection was removed');
          }
          return save(session, renewed);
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
    async create(userId, tokens) {
      const session = { userId, connectionId: crypto.randomUUID(), vaultKey: createKey() };
      await save(session, tokens);
      return session;
    },
    getAccessToken,
    has,
    remove: (entry) => records.delete(recordName(entry)),
    async removeAll(userId) {
      let cursor: string | null = null;
      do {
        const page = await records.list({ prefix: `${userId}:`, cursor });
        for (const { name } of page.keys) await records.delete(name);
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor !== null);
    },
  };
}
