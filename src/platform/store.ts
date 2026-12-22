/**
 * What this server needs from a database. Redis provides it in production and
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
  getRecords(space: string, names: readonly string[]): Promise<(string | null)[]>;
  putRecord(space: string, name: string, value: string, expiresAt?: number): Promise<void>;
  deleteRecord(space: string, name: string): Promise<void>;
  /** Names after `after` that start with `prefix`. May include expired ones. */
  listNames(space: string, prefix: string, after: string, limit: number): Promise<string[]>;
  /** Drops from the listing those names whose record is gone. */
  forgetExpired(space: string, names: readonly string[]): Promise<void>;
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** For development and tests: nothing survives a restart. */
export function createMemoryStore(): Store {
  const entries = new Map<string, { value: string; expiresAt: number }>();
  const names = new Map<string, Set<string>>();

  const live = (key: string): string | null => {
    const entry = entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt > Date.now()) return entry.value;
    entries.delete(key);
    return null;
  };
  const set = (key: string, value: string, expiresAt: number) => {
    entries.set(key, { value, expiresAt });
  };
  const inSeconds = (ttl: number) => Date.now() + ttl * 1000;
  const recordKey = (space: string, name: string) => `${space}\n${name}`;
  const done = Promise.resolve();

  return {
    read: (key) => Promise.resolve(live(key)),
    write(key, value, ttl) {
      set(key, value, inSeconds(ttl));
      return done;
    },
    compareAndSet(key, expected, value, ttl) {
      if (live(key) !== expected) return Promise.resolve(false);
      set(key, value, inSeconds(ttl));
      return Promise.resolve(true);
    },
    remove(key) {
      entries.delete(key);
      return done;
    },
    increment(key, ttl) {
      const count = Number(live(key) ?? 0) + 1;
      set(key, count.toString(), count === 1 ? inSeconds(ttl) : (entries.get(key)?.expiresAt ?? 0));
      return Promise.resolve(count);
    },
    getRecords: (space, wanted) =>
      Promise.resolve(wanted.map((name) => live(recordKey(space, name)))),
    putRecord(space, name, value, expiresAt) {
      set(recordKey(space, name), value, expiresAt === undefined ? Infinity : expiresAt * 1000);
      names.set(space, (names.get(space) ?? new Set()).add(name));
      return done;
    },
    deleteRecord(space, name) {
      entries.delete(recordKey(space, name));
      names.get(space)?.delete(name);
      return done;
    },
    listNames: (space, prefix, after, limit) =>
      Promise.resolve(
        [...(names.get(space) ?? [])]
          .filter((name) => name.startsWith(prefix) && name > after)
          .sort()
          .slice(0, limit),
      ),
    forgetExpired(space, gone) {
      for (const name of gone) {
        if (live(recordKey(space, name)) === null) names.get(space)?.delete(name);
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
  const open = (raw: string | null) => (raw === null ? null : (JSON.parse(raw) as Envelope));

  async function get(name: string, type?: 'json' | { type: 'json' }): Promise<unknown> {
    const [raw = null] = await store.getRecords(space, [name]);
    const value = open(raw)?.value ?? null;
    return type === undefined || value === null ? value : (JSON.parse(value) as unknown);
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
      const names = await store.listNames(space, prefix ?? '', cursor ?? '', size);
      const records = names.length === 0 ? [] : await store.getRecords(space, names);
      const keys: RecordKey[] = [];
      const gone: string[] = [];
      for (const [index, name] of names.entries()) {
        const envelope = open(records[index] ?? null);
        if (envelope === null) gone.push(name);
        else
          keys.push({
            name,
            ...(envelope.metadata !== undefined && { metadata: envelope.metadata }),
          });
      }
      if (gone.length > 0) await store.forgetExpired(space, gone);
      const last = names.at(-1);
      return last === undefined || names.length < size
        ? { keys, list_complete: true }
        : { keys, list_complete: false, cursor: last };
    },
  };
}
