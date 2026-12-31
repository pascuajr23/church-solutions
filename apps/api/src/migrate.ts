import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { linkAccounts } from './lib/account-record.js';
import { seed } from './seed.js';

/** Runs as the database owner. The app itself signs in as church_app, which cannot change the schema. */
export async function migrate(ownerUrl: string, appPassword: string) {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query('SELECT pg_advisory_lock(7201)');
    const exists = await client.query(`SELECT 1 FROM pg_roles WHERE rolname = 'church_app'`);
    await client.query(
      `${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE church_app LOGIN PASSWORD ${client.escapeLiteral(appPassword)}`,
    );
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const applied = new Set(
      (await client.query('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
    );
    // Compiled to dist/src, so the SQL files are two levels up.
    const dir = join(fileURLToPath(import.meta.url), '../../../migrations');
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      if (applied.has(name)) continue;
      const sql = await readFile(join(dir, name), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
      console.log(`Applied ${name}`);
    }
    await seed(client);
    await linkAccounts(client);
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { MIGRATE_DATABASE_URL, APP_DB_PASSWORD } = process.env;
  if (!MIGRATE_DATABASE_URL || !APP_DB_PASSWORD)
    throw new Error('Set MIGRATE_DATABASE_URL and APP_DB_PASSWORD');
  await migrate(MIGRATE_DATABASE_URL, APP_DB_PASSWORD);
}
