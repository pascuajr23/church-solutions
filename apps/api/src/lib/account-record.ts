import type pg from 'pg';
import { audit } from './audit.js';
import { newIdBody } from './church-id.js';
import { type Query, uuidv7, wrap } from './db.js';

/** A church record for an account that has none yet. Uses their existing one only when both name and email match. */
export async function recordFor(q: Query, email: string, fullName: string) {
  const found = await q<{ id: string }>(
    `SELECT id FROM attendees a WHERE status = 'active' AND lower(email) = $1 AND lower(first_name || ' ' || last_name) = lower($2)
       AND NOT EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id)`,
    [email, fullName],
  );
  if (found.length === 1) return found[0]!.id;
  const id = uuidv7();
  const words = fullName.trim().split(/\s+/);
  const lastName = words.length > 1 ? words.pop()! : '';
  await q(
    `INSERT INTO attendees (id, id_prefix, id_body, first_name, last_name, email, branch_id)
     SELECT $1, code, $2, $3, $4, $5, id FROM branches WHERE kind = 'satellite' ORDER BY is_active DESC, created_at LIMIT 1`,
    [id, newIdBody(), words.join(' '), lastName, email],
  );
  await audit(q, {}, 'attendee.created_for_account', 'attendee', id);
  return id;
}

/** Runs on every deploy, and changes nothing once every account has its record. */
export async function linkAccounts(client: pg.Client) {
  const q = wrap(client);
  await client.query('BEGIN');
  try {
    for (const user of await q<{ id: string; email: string; fullName: string }>(
      'SELECT id, email, full_name FROM users WHERE attendee_id IS NULL',
    ))
      await q('UPDATE users SET attendee_id = $2 WHERE id = $1', [
        user.id,
        await recordFor(q, user.email, user.fullName),
      ]);
    await q('ALTER TABLE users ALTER COLUMN attendee_id SET NOT NULL');
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }
}
