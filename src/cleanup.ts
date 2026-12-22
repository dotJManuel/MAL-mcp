import type { Store } from './platform/store.js';

interface PurgeResult {
  readonly done: boolean;
  readonly cursor?: string;
}

interface CleanUpOptions {
  readonly store: Store;
  /** One batch of the OAuth library's sweep, from where the last one stopped. */
  readonly purge: (cursor: string | undefined) => Promise<PurgeResult>;
  /** Epoch milliseconds after which no new batch starts. */
  readonly deadline: number;
}

/**
 * Deletes what has expired, which until then is only ignored, and grants and
 * tokens without an owner. Returns false if it ran out of time.
 */
export async function cleanUp({ store, purge, deadline }: CleanUpOptions): Promise<boolean> {
  await store.removeExpired();
  let cursor: string | undefined;
  do {
    if (Date.now() >= deadline) return false;
    const result = await purge(cursor);
    cursor = result.done ? undefined : result.cursor;
  } while (cursor !== undefined);
  return true;
}
