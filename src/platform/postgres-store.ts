import { neon, NeonDbError } from '@neondatabase/serverless';

import type { Store } from './store.js';

type Row = Record<string, unknown>;

/** Runs one statement, which Postgres applies whole or not at all. */
export type Query = (
  text: string,
  params: readonly unknown[],
  options?: { readonly repeatable: boolean },
) => Promise<Row[]>;

const TIMEOUT_MS = 10_000;
const RETRY_DELAYS_MS = [100, 300];

/** Neon over HTTP, which suits functions that start and stop at any moment. */
export function createNeonQuery(connectionString: string): Query {
  const sql = neon(connectionString);
  return async (text, params, { repeatable } = { repeatable: true }) => {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await sql.query(text, [...params], {
          fetchOptions: { signal: AbortSignal.timeout(TIMEOUT_MS) },
        });
      } catch (error) {
        const delay = RETRY_DELAYS_MS[attempt];
        // With a code, Postgres itself refused. Without one, the answer was
        // lost and the statement may have run.
        const refused = error instanceof NeonDbError && error.code !== undefined;
        if (!repeatable || refused || delay === undefined) throw error;
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  };
}

const once = { repeatable: false };
const inSeconds = (param: string) => `now() + ${param}::float8 * interval '1 second'`;

/**
 * Every operation is a single statement, so it is atomic without transactions.
 * The database's clock decides what has expired, as instances may disagree.
 * The tables are in schema.sql.
 */
export function createPostgresStore(query: Query): Store {
  return {
    async read(key) {
      const [row] = await query('select value from entries where key = $1 and expires_at > now()', [
        key,
      ]);
      return (row?.['value'] as string | undefined) ?? null;
    },
    async write(key, value, ttlSeconds) {
      await query(
        `insert into entries (key, value, expires_at) values ($1, $2, ${inSeconds('$3')})
         on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at`,
        [key, value, ttlSeconds],
      );
    },
    async compareAndSet(key, expected, value, ttlSeconds) {
      const rows =
        expected === null
          ? await query(
              `insert into entries (key, value, expires_at) values ($1, $2, ${inSeconds('$3')})
               on conflict (key) do update set value = excluded.value, expires_at = excluded.expires_at
               where entries.expires_at <= now()
               returning key`,
              [key, value, ttlSeconds],
              once,
            )
          : await query(
              `update entries set value = $2, expires_at = ${inSeconds('$3')}
               where key = $1 and value = $4 and expires_at > now()
               returning key`,
              [key, value, ttlSeconds, expected],
              once,
            );
      return rows.length === 1;
    },
    async remove(key) {
      await query('delete from entries where key = $1', [key]);
    },
    async increment(key, ttlSeconds) {
      const [row] = await query(
        `insert into entries (key, value, expires_at) values ($1, '1', ${inSeconds('$2')})
         on conflict (key) do update set
           value = case when entries.expires_at > now()
             then (entries.value::bigint + 1)::text else '1' end,
           expires_at = case when entries.expires_at > now()
             then entries.expires_at else excluded.expires_at end
         returning value`,
        [key, ttlSeconds],
        once,
      );
      return Number(row?.['value']);
    },

    async getRecord(space, name) {
      const [row] = await query(
        `select value from records
         where space = $1 and name = $2 and (expires_at is null or expires_at > now())`,
        [space, name],
      );
      return (row?.['value'] as string | undefined) ?? null;
    },
    async putRecord(space, name, value, expiresAt) {
      await query(
        `insert into records (space, name, value, expires_at)
         values ($1, $2, $3, to_timestamp($4::float8))
         on conflict (space, name)
         do update set value = excluded.value, expires_at = excluded.expires_at`,
        [space, name, value, expiresAt ?? null],
      );
    },
    async deleteRecord(space, name) {
      await query('delete from records where space = $1 and name = $2', [space, name]);
    },
    async listRecords(space, prefix, after, limit) {
      const rows = await query(
        `select name, value from records
         where space = $1 and name >= $2 and starts_with(name, $2) and name > $3
           and (expires_at is null or expires_at > now())
         order by name limit $4`,
        [space, prefix, after, limit],
      );
      return rows as { name: string; value: string }[];
    },
    async removeExpired() {
      await query('delete from entries where expires_at <= now()', []);
      await query('delete from records where expires_at <= now()', []);
    },
  };
}
