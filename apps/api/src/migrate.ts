import { createHash } from 'node:crypto';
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
    await client.query('ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text');
    const applied = new Map<string, string | null>(
      (await client.query('SELECT name, checksum FROM schema_migrations')).rows.map((r) => [
        r.name,
        r.checksum,
      ]),
    );
    // Compiled to dist/src, so the SQL files are two levels up.
    const dir = join(fileURLToPath(import.meta.url), '../../../migrations');
    for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
      const sql = await readFile(join(dir, name), 'utf8');
      const sum = createHash('sha256').update(sql).digest('hex');
      if (applied.has(name)) {
        const was = applied.get(name);
        // Rows from before checksums take the file as it is now.
        if (was == null)
          await client.query('UPDATE schema_migrations SET checksum = $2 WHERE name = $1', [name, sum]);
        else if (was !== sum)
          throw new Error(`${name} was changed after it was applied. Put the change in a new migration.`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)', [name, sum]);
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
