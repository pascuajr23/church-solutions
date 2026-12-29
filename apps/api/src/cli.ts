import { z } from 'zod';
import { audit } from './lib/audit.js';
import { hashToken, newToken } from './lib/crypto.js';
import { Db, uuidv7 } from './lib/db.js';
import { SYSTEM_ADMIN } from './seed.js';

const [command, email, ...name] = process.argv.slice(2);
const address = z.email().safeParse(email?.toLowerCase());
if (command !== 'create-admin' || !address.success || !name.length) {
  console.error(
    'Usage: create-admin <email> <full name>\nRun it again for an existing administrator to get a new password link.',
  );
  process.exit(1);
}

const db = new Db(process.env.DATABASE_URL ?? '');
const token = newToken();
await db.tx(async (q) => {
  const [user] = await q<{ id: string }>(
    `INSERT INTO users (id, email, full_name) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET status = 'active', mfa_enabled = false, mfa_secret = NULL, failed_login_count = 0, locked_until = NULL RETURNING id`,
    [uuidv7(), address.data, name.join(' ')],
  );
  await q('INSERT INTO user_roles SELECT $1, id FROM roles WHERE name = $2 ON CONFLICT DO NOTHING', [
    user!.id,
    SYSTEM_ADMIN,
  ]);
  await q('DELETE FROM password_links WHERE user_id = $1', [user!.id]);
  await q(
    `INSERT INTO password_links (token_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '3 days')`,
    [hashToken(token), user!.id],
  );
  await audit(q, {}, 'user.admin_created_from_cli', 'user', user!.id);
});
await db.onModuleDestroy();
console.log(
  `Open this one-time link within 3 days to choose a password:\n${process.env.APP_ORIGIN ?? ''}/set-password#${token}`,
);
