import { hash } from '@node-rs/argon2';
import { audit } from './lib/audit.js';
import { newIdBody } from './lib/church-id.js';
import { newToken } from './lib/crypto.js';
import { type Query, uuidv7 } from './lib/db.js';

/** Nothing can receive mail there, so these can never be someone's real account. */
const DOMAIN = '@test.invalid';
interface Place {
  id: string;
  code: string;
  name: string;
}
export interface TestAccount {
  name: string;
  email: string;
}

async function find(q: Query, code: string, kind: 'hub' | 'satellite') {
  const [place] = await q<Place>(
    'SELECT id, code, name FROM branches WHERE code = $1 AND kind = $2 AND is_active',
    [code.trim().toUpperCase(), kind],
  );
  if (!place) throw new Error(`There is no active ${kind} with the code ${code}`);
  return place;
}

/** One account for each type of access. Run again, it gives them a new password and puts their roles back. */
export async function createTestAccounts(q: Query, codes: { hub?: string; satellites: string[] }) {
  const satellites: Place[] = [];
  for (const code of codes.satellites) satellites.push(await find(q, code, 'satellite'));
  if (!satellites.length) throw new Error('Name at least one satellite');
  const password = newToken();
  const passwordHash = await hash(password);
  const accounts: TestAccount[] = [];

  const add = async (title: string, at: Place, home: Place, roleName?: string) => {
    const email = `${title.toLowerCase().replace(/ /g, '-')}.${at.code.toLowerCase()}${DOMAIN}`;
    const name = `${title} – ${at.name}`;
    const [known] = await q<{ id: string; attendeeId: string }>(
      'SELECT id, attendee_id FROM users WHERE email = $1',
      [email],
    );
    const attendeeId = known?.attendeeId ?? uuidv7();
    const userId = known?.id ?? uuidv7();
    await q(
      `INSERT INTO attendees (id, id_prefix, id_body, first_name, last_name, email, branch_id) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET status = 'active', first_name = $4, last_name = $5, branch_id = $7, updated_at = now()`,
      [attendeeId, home.code, newIdBody(), `Test ${title}`, `– ${at.name}`, email, home.id],
    );
    await q(
      `INSERT INTO users (id, email, full_name, attendee_id, password_hash) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET full_name = $3, password_hash = $5, status = 'active', mfa_enabled = false, mfa_secret = NULL,
         failed_login_count = 0, locked_until = NULL`,
      [userId, email, `Test ${name}`, attendeeId, passwordHash],
    );
    await q('DELETE FROM sessions WHERE user_id = $1', [userId]);
    await q('DELETE FROM password_links WHERE user_id = $1', [userId]);
    await q('DELETE FROM user_roles WHERE user_id = $1', [userId]);
    if (roleName) {
      const roles = await q(
        'INSERT INTO user_roles (user_id, role_id, branch_id) SELECT $1, id, $3 FROM roles WHERE name = $2 AND NOT is_system RETURNING role_id',
        [userId, roleName, at.id],
      );
      if (!roles.length) throw new Error(`There is no role named "${roleName}". Nothing was changed.`);
    }
    await audit(q, {}, 'user.test_account_saved', 'user', userId);
    accounts.push({ name: `Test ${name}`, email });
    return attendeeId;
  };
  const joinMinistry = async (attendeeId: string, satellite: Place, isHead: boolean) => {
    const rows = await q(
      `INSERT INTO ministry_members (ministry_id, attendee_id, roles, is_head)
       SELECT m.id, $1, ARRAY(SELECT name FROM ministry_roles WHERE ministry_id = m.id ORDER BY position), $3 FROM ministries m
       WHERE m.branch_id = $2 ORDER BY m.name <> 'Ushers', lower(m.name) LIMIT 1
       ON CONFLICT (ministry_id, attendee_id) DO UPDATE SET is_head = $3 RETURNING ministry_id`,
      [attendeeId, satellite.id, isHead],
    );
    if (!rows.length) throw new Error(`${satellite.name} has no ministry yet. Nothing was changed.`);
  };

  if (codes.hub) {
    const hub = await find(q, codes.hub, 'hub');
    // Every person belongs to a satellite, so theirs is one under the hub when there is one.
    const [home] = await q<Place>(
      `SELECT b.id, b.code, b.name FROM branches b LEFT JOIN branch_tree t ON t.descendant_id = b.id AND t.ancestor_id = $1
       WHERE b.kind = 'satellite' AND b.is_active AND (t.ancestor_id IS NOT NULL OR b.id = $2) ORDER BY t.ancestor_id IS NULL, b.created_at LIMIT 1`,
      [hub.id, satellites[0]!.id],
    );
    await add('Hub Admin', hub, home!, 'Hub Administrator');
  }
  for (const s of satellites) {
    await add('Satellite Admin', s, s, 'Satellite Administrator');
    // Leading the ministry is what gives a ministry head their rights, so there is no role to give.
    await joinMinistry(await add('Ministry Head', s, s), s, true);
    await add('GLC Head', s, s, 'GLC Head');
    await add('D-group Coordinator', s, s, 'D-group Coordinator');
    await add('Registration', s, s, 'Registration Personnel');
    await add('Check-in', s, s, 'Check-in Personnel');
    const volunteer = await add('Volunteer', s, s, 'Volunteer');
    await joinMinistry(volunteer, s, false);
    const leader = await add('D-group Leader', s, s);
    const [led] = await q<{ id: string }>('SELECT id FROM dgroups WHERE leader_attendee_id = $1 LIMIT 1', [
      leader,
    ]);
    const dgroupId = led?.id ?? uuidv7();
    if (!led)
      await q('INSERT INTO dgroups (id, name, leader_attendee_id, branch_id) VALUES ($1, $2, $3, $4)', [
        dgroupId,
        `Test D-group – ${s.name}`,
        leader,
        s.id,
      ]);
    await q('INSERT INTO dgroup_members (attendee_id, dgroup_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      volunteer,
      dgroupId,
    ]);
    // A sample family for NxtGen: a parent who signs in, two children, and an older sibling who may take them home.
    const parent = await add('Parent', s, s);
    const sibling = await add('Older Sibling', s, s);
    await q(`UPDATE attendees SET birth_date = '1988-05-10' WHERE id = $1`, [parent]);
    await q(`UPDATE attendees SET birth_date = '2006-03-02', guardian_attendee_id = $2 WHERE id = $1`, [
      sibling,
      parent,
    ]);
    for (const [first, born] of [
      ['Kid One', '2018-08-15'],
      ['Kid Two', '2021-01-20'],
    ] as const) {
      const email = `${first.toLowerCase().replace(/ /g, '-')}.${s.code.toLowerCase()}${DOMAIN}`;
      const [known] = await q<{ id: string }>('SELECT id FROM attendees WHERE email = $1', [email]);
      const child = known?.id ?? uuidv7();
      await q(
        `INSERT INTO attendees (id, id_prefix, id_body, first_name, last_name, email, branch_id, birth_date,
           guardian_attendee_id, guardian_name, guardian_consent_at, guardian_consent_by)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, p.id, p.first_name || ' ' || p.last_name, now(), 'staff' FROM attendees p WHERE p.id = $9
         ON CONFLICT (id) DO UPDATE SET status = 'active', branch_id = $7, guardian_attendee_id = $9, updated_at = now()`,
        [child, s.code, newIdBody(), `Test ${first}`, `– ${s.name}`, email, s.id, born, parent],
      );
      await q(
        `INSERT INTO pickup_people (child_id, attendee_id, relation) VALUES ($1, $2, 'Older sibling') ON CONFLICT DO NOTHING`,
        [child, sibling],
      );
    }
  }
  return { password, accounts };
}

/** Closes every test account and takes them out of ministries and D-groups. Their records stay, as inactive. */
export async function removeTestAccounts(q: Query) {
  const users = await q<{ id: string; attendeeId: string }>(
    `UPDATE users SET status = 'inactive', password_hash = NULL WHERE email LIKE '%' || $1 RETURNING id, attendee_id`,
    [DOMAIN],
  );
  const ids = users.map((u) => u.id);
  const people = users.map((u) => u.attendeeId);
  for (const table of ['sessions', 'password_links', 'user_roles'])
    await q(`DELETE FROM ${table} WHERE user_id = ANY($1)`, [ids]);
  for (const table of ['ministry_members', 'dgroup_members'])
    await q(`DELETE FROM ${table} WHERE attendee_id = ANY($1)`, [people]);
  await q('DELETE FROM dgroups WHERE leader_attendee_id = ANY($1)', [people]);
  // The sample children have no sign-in; their test email marks them.
  const kids = await q<{ id: string }>(
    `SELECT id FROM attendees WHERE email LIKE '%' || $1 AND status = 'active'`,
    [DOMAIN],
  );
  const all = [...people, ...kids.map((k) => k.id)];
  await q('DELETE FROM pickup_people WHERE child_id = ANY($1) OR attendee_id = ANY($1)', [all]);
  await q(`UPDATE attendees SET status = 'inactive', updated_at = now() WHERE id = ANY($1)`, [all]);
  for (const id of ids) await audit(q, {}, 'user.test_account_removed', 'user', id);
  return ids.length;
}
