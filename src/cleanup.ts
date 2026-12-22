import type { KeyValue } from './platform/store.js';

interface PurgeResult {
  readonly done: boolean;
  readonly cursor?: string;
}

interface CleanUpOptions {
  readonly spaces: readonly KeyValue[];
  /** One batch of the OAuth library's sweep, from where the last one stopped. */
  readonly purge: (cursor: string | undefined) => Promise<PurgeResult>;
  /** Epoch milliseconds after which no new batch starts. */
  readonly deadline: number;
}

/**
 * Removes what expiry alone leaves behind: names of expired records, and grants
 * and tokens without an owner. Returns false if it ran out of time.
 */
export async function cleanUp({ spaces, purge, deadline }: CleanUpOptions): Promise<boolean> {
  const hasTime = () => Date.now() < deadline;

  for (const space of spaces) {
    let cursor: string | undefined;
    do {
      if (!hasTime()) return false;
      // Listing drops the names it finds expired.
      const page = await space.list(cursor === undefined ? {} : { cursor });
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor !== undefined);
  }

  let cursor: string | undefined;
  do {
    if (!hasTime()) return false;
    const result = await purge(cursor);
    cursor = result.done ? undefined : result.cursor;
  } while (cursor !== undefined);
  return true;
}
