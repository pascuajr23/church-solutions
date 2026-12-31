import { z } from 'zod';
import { recordFor } from './lib/account-record.js';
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
  const [known] = await q<{ attendeeId: string }>('SELECT attendee_id FROM users WHERE email = $1', [
    address.data,
  ]);
  const attendeeId = known?.attendeeId ?? (await recordFor(q, address.data, name.join(' ')));
  const [user] = await q<{ id: string }>(
    `INSERT INTO users (id, email, full_name, attendee_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (email) DO UPDATE SET status = 'active', mfa_enabled = false, mfa_secret = NULL, failed_login_count = 0, locked_until = NULL RETURNING id`,
    [uuidv7(), address.data, name.join(' '), attendeeId],
  );
  await q(
    `INSERT INTO user_roles SELECT $1, r.id, b.id FROM roles r, branches b WHERE r.name = $2 AND b.kind = 'church' ON CONFLICT DO NOTHING`,
    [user!.id, SYSTEM_ADMIN],
  );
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
