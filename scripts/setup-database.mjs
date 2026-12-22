// Creates the tables that are missing. Safe to repeat.
// Usage: npm run db:setup, with NEON_DATABASE_URL in .env
import { readFile } from 'node:fs/promises';

import { neon } from '@neondatabase/serverless';

const url = process.env.NEON_DATABASE_URL;
if (!url) {
  console.error('NEON_DATABASE_URL is missing: see docs/DEPLOY.md');
  process.exit(1);
}
const sql = neon(url);
const schema = await readFile(new URL('../src/platform/schema.sql', import.meta.url), 'utf8');
await sql.transaction(
  schema
    .split(/;\s*$/m)
    .filter((statement) => statement.trim() !== '')
    .map((statement) => sql.query(statement)),
);
console.log('The database is ready.');
