import { readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';

import type { Query } from '../../src/platform/postgres-store.js';

/** A real Postgres, in this process and empty, with the server's tables. */
export async function startPostgres(): Promise<Query> {
  const db = await PGlite.create();
  await db.exec(await readFile('src/platform/schema.sql', 'utf8'));
  return async (text, params) => (await db.query<Record<string, unknown>>(text, [...params])).rows;
}
