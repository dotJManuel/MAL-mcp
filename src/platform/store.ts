/**
 * What this server needs from a database. Postgres provides it in production and
 * plain memory in development and tests; test/platform/store.test.ts holds
 * both to the same behaviour.
 */
export interface Store {
  read(key: string): Promise<string | null>;
  write(key: string, value: string, ttlSeconds: number): Promise<void>;
  /** Writes only if the value is still `expected` (null: absent). Atomic. */
  compareAndSet(
    key: string,
    expected: string | null,
    value: string,
    ttlSeconds: number,
  ): Promise<boolean>;
  remove(key: string): Promise<void>;
  /** Counts up. The count starts over `ttlSeconds` after its first increment. */
  increment(key: string, ttlSeconds: number): Promise<number>;

  /** Records that can also be listed by name, in order. */
  getRecord(space: string, name: string): Promise<string | null>;
  putRecord(space: string, name: string, value: string, expiresAt?: number): Promise<void>;
  deleteRecord(space: string, name: string): Promise<void>;
  /** Those named after `after` that start with `prefix`. */
  listRecords(
    space: string,
    prefix: string,
    after: string,
    limit: number,
  ): Promise<{ name: string; value: string }[]>;
  /** Frees the room that expired values still take. */
  removeExpired(): Promise<void>;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** For development and tests: nothing survives a restart. */
export function createMemoryStore(): Store {
  const entries = new Map<string, { value: string; expiresAt: number }>();
  const spaces = new Map<string, typeof entries>();
  const done = Promise.resolve();

  const live = (from: typeof entries, key: string): string | null => {
    const entry = from.get(key);
    return entry && entry.expiresAt > Date.now() ? entry.value : null;
  };
  const inSeconds = (ttl: number) => Date.now() + ttl * 1000;
  const recordsOf = (space: string) => {
    const records = spaces.get(space) ?? new Map<string, { value: string; expiresAt: number }>();
    spaces.set(space, records);
    return records;
  };

  return {
    read: (key) => Promise.resolve(live(entries, key)),
    write(key, value, ttl) {
      entries.set(key, { value, expiresAt: inSeconds(ttl) });
      return done;
    },
    compareAndSet(key, expected, value, ttl) {
      if (live(entries, key) !== expected) return Promise.resolve(false);
      entries.set(key, { value, expiresAt: inSeconds(ttl) });
      return Promise.resolve(true);
    },
    remove(key) {
      entries.delete(key);
      return done;
    },
    increment(key, ttl) {
      const count = Number(live(entries, key) ?? 0) + 1;
      const expiresAt = count === 1 ? inSeconds(ttl) : (entries.get(key)?.expiresAt ?? 0);
      entries.set(key, { value: count.toString(), expiresAt });
      return Promise.resolve(count);
    },
    getRecord: (space, name) => Promise.resolve(live(recordsOf(space), name)),
    putRecord(space, name, value, expiresAt) {
      recordsOf(space).set(name, {
        value,
        expiresAt: expiresAt === undefined ? Infinity : expiresAt * 1000,
      });
      return done;
    },
    deleteRecord(space, name) {
      recordsOf(space).delete(name);
      return done;
    },
    listRecords: (space, prefix, after, limit) =>
      Promise.resolve(
        [...recordsOf(space)]
          .filter(([name]) => name.startsWith(prefix) && name > after)
          .filter(([, { expiresAt }]) => expiresAt > Date.now())
          .map(([name, { value }]) => ({ name, value }))
          .sort((a, b) => (a.name < b.name ? -1 : 1))
          .slice(0, limit),
      ),
    removeExpired() {
      for (const values of [entries, ...spaces.values()]) {
        for (const [key, { expiresAt }] of values) {
          if (expiresAt <= Date.now()) values.delete(key);
        }
      }
      return done;
    },
  };
}

export interface RecordKey {
  readonly name: string;
  readonly metadata?: unknown;
}

interface PutOptions {
  /** Epoch seconds. */
  readonly expiration?: number;
  readonly expirationTtl?: number;
  readonly metadata?: unknown;
}

export type ListPage =
  | { readonly keys: RecordKey[]; readonly list_complete: true }
  | { readonly keys: RecordKey[]; readonly list_complete: false; readonly cursor: string };

/** The part of Cloudflare's KV interface that the OAuth library relies on. */
export interface KeyValue {
  get(name: string): Promise<string | null>;
  get(name: string, type: 'json' | { type: 'json' }): Promise<unknown>;
  put(name: string, value: string, options?: PutOptions): Promise<void>;
  delete(name: string): Promise<void>;
  list(options?: {
    prefix?: string | null;
    limit?: number | null;
    cursor?: string | null;
  }): Promise<ListPage>;
}

interface Envelope {
  readonly value: string;
  readonly metadata?: unknown;
}

const MAX_PAGE = 1000;

/** A separate space of records, with KV's interface but no propagation delay. */
export function createKeyValue(store: Store, space: string): KeyValue {
  async function get(name: string, type?: 'json' | { type: 'json' }): Promise<unknown> {
    // Clients choose some names. Postgres refuses this character in them.
    const raw = name.includes('\0') ? null : await store.getRecord(space, name);
    if (raw === null) return null;
    const { value } = JSON.parse(raw) as Envelope;
    return type === undefined ? value : (JSON.parse(value) as unknown);
  }

  return {
    get: get as KeyValue['get'],
    async put(name, value, { expiration, expirationTtl, metadata } = {}) {
      const envelope: Envelope = { value, ...(metadata != null && { metadata }) };
      const expiresAt =
        expirationTtl === undefined ? expiration : nowSeconds() + Math.ceil(expirationTtl);
      await store.putRecord(space, name, JSON.stringify(envelope), expiresAt);
    },
    delete: (name) => store.deleteRecord(space, name),
    async list({ prefix, limit, cursor } = {}) {
      const size = Math.min(limit ?? MAX_PAGE, MAX_PAGE);
      const records = await store.listRecords(space, prefix ?? '', cursor ?? '', size);
      const keys = records.map(({ name, value }): RecordKey => {
        const { metadata } = JSON.parse(value) as Envelope;
        return { name, ...(metadata !== undefined && { metadata }) };
      });
      const last = records.at(-1);
      return last === undefined || records.length < size
        ? { keys, list_complete: true }
        : { keys, list_complete: false, cursor: last.name };
    },
  };
}
