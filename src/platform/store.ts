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
}

/** For development and tests: nothing survives a restart. */
export function createMemoryStore(): Store {
  const entries = new Map<string, { value: string; expiresAt: number }>();

  const live = (key: string): string | null => {
    const entry = entries.get(key);
    if (!entry) return null;
    if (entry.expiresAt > Date.now()) return entry.value;
    entries.delete(key);
    return null;
  };
  const set = (key: string, value: string, ttlSeconds: number) => {
    entries.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  };

  return {
    read: (key) => Promise.resolve(live(key)),
    write(key, value, ttlSeconds) {
      set(key, value, ttlSeconds);
      return Promise.resolve();
    },
    compareAndSet(key, expected, value, ttlSeconds) {
      if (live(key) !== expected) return Promise.resolve(false);
      set(key, value, ttlSeconds);
      return Promise.resolve(true);
    },
  };
}
