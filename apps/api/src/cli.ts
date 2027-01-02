import { parseArgs } from 'node:util';
import { z } from 'zod';
import { recordFor } from './lib/account-record.js';
import { audit } from './lib/audit.js';
import { hashToken, newToken } from './lib/crypto.js';
import { sendLink } from './lib/email.js';
import { Db, uuidv7 } from './lib/db.js';
import { logEmailsWith } from './lib/message-log.js';
import { SYSTEM_ADMIN } from './seed.js';
import { createTestAccounts, removeTestAccounts } from './test-accounts.js';

const [command, ...args] = process.argv.slice(2);
const db = new Db(process.env.DATABASE_URL ?? '');
logEmailsWith(db.query);

function usage(): never {
  console.error(`Usage:
  create-admin <email> <full name>
      Run it again for an existing administrator to get a new password link.
  create-test-accounts --satellites CODE,CODE [--hub CODE]
      One account for each type of access. Run it again for a new password.
  remove-test-accounts
      Closes all of them.`);
  process.exit(1);
}

async function createAdmin(email: string, fullName: string) {
  const token = newToken();
  await db.tx(async (q) => {
    const [known] = await q<{ attendeeId: string }>('SELECT attendee_id FROM users WHERE email = $1', [
      email,
    ]);
    const attendeeId = known?.attendeeId ?? (await recordFor(q, email, fullName));
    const [user] = await q<{ id: string }>(
      `INSERT INTO users (id, email, full_name, attendee_id) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO UPDATE SET status = 'active', mfa_enabled = false, mfa_secret = NULL, failed_login_count = 0, locked_until = NULL RETURNING id`,
      [uuidv7(), email, fullName, attendeeId],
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
  if (await sendLink(email, fullName, token)) console.log(`Emailed the link to ${email}.`);
  console.log(
    `Open this one-time link within 3 days to choose a password:\n${process.env.APP_ORIGIN ?? ''}/set-password#${token}`,
  );
}

async function testAccounts() {
  const { values } = parseArgs({
    args,
    options: { satellites: { type: 'string' }, hub: { type: 'string' } },
  });
  if (!values.satellites) usage();
  const satellites = values.satellites.split(',').filter(Boolean);
  const made = await db.tx((q) => createTestAccounts(q, { hub: values.hub, satellites }));
  console.table(made.accounts);
  console.log(
    `Password for all of these: ${made.password}\nIt is not shown again. Test accounts from an earlier run that are not in this list keep their old password.\nClose them all with remove-test-accounts when you are done.`,
  );
}

const address = z.email().safeParse(args[0]?.toLowerCase());
try {
  if (command === 'create-admin' && address.success && args.length > 1)
    await createAdmin(address.data, args.slice(1).join(' '));
  else if (command === 'create-test-accounts') await testAccounts();
  else if (command === 'remove-test-accounts')
    console.log(`Closed ${await db.tx(removeTestAccounts)} test accounts.`);
  else usage();
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
}
await db.onModuleDestroy();
