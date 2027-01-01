import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { wrap } from '../src/lib/db.js';
import { createTestAccounts, removeTestAccounts } from '../src/test-accounts.js';
import { createWorld, expectError, ok, PASSWORD, type World } from './harness.js';

let w: World;
let dir: string;
const name = 'church-20270103-0400.dump';
const content = 'PGDMP' + 'x'.repeat(200_000);

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'church-backups-'));
  await writeFile(join(dir, name), content);
  await writeFile(join(dir, 'daily-20270102.dump'), 'PGDMP');
  await utimes(join(dir, 'daily-20270102.dump'), 1, 1);
  for (const other of ['church-20270103-0500.dump.part', 'before-restore-20270103.dump', 'secret.txt'])
    await writeFile(join(dir, other), 'no');
  await mkdir(join(dir, 'church-1.dump'));
  await symlink('/nowhere', join(dir, 'church-2.dump'));
  w = await createWorld({ backupDir: dir });
});
after(async () => {
  await w.close();
  await rm(dir, { recursive: true });
});

test('system administrators list backups, newest first, and download one with their password', async () => {
  const list = ok(await w.admin.get('/backups'));
  assert.deepEqual(
    list.map((b: { name: string }) => b.name),
    [name, 'daily-20270102.dump'],
  );
  assert.equal(list[0].bytes, content.length);

  expectError(await w.admin.post('/backups/download', { name, password: 'wrong' }), 'INVALID_LOGIN');
  const res = await w.admin.post('/backups/download', { name, password: PASSWORD });
  assert.equal(res.status, 200);
  assert.equal(res.text, content);
  assert.equal(res.headers.get('content-disposition'), `attachment; filename="${name}"`);
  assert.equal(res.headers.get('content-length'), String(content.length));
  const { rows } = await w.owner.query(
    `SELECT entity_id, branch_id FROM audit_logs WHERE action = 'backup.downloaded'`,
  );
  assert.deepEqual(rows, [{ entity_id: name, branch_id: null }]);
});

test('only listed files can be downloaded', async () => {
  for (const bad of [
    'secret.txt',
    `../${dir.split('/').at(-1)}/${name}`,
    `./${name}`,
    'before-restore-20270103.dump',
    'church-2.dump',
  ])
    expectError(await w.admin.post('/backups/download', { name: bad, password: PASSWORD }), 'NOT_FOUND');
});

test('satellite administrators cannot see backups', async () => {
  const { client } = await w.staff('Satellite Administrator');
  expectError(await client.get('/backups'), 'FORBIDDEN');
  expectError(await client.post('/backups/download', { name, password: PASSWORD }), 'FORBIDDEN');
});

test('without a backup folder the list is empty', async () => {
  const other = await createWorld();
  try {
    assert.deepEqual(ok(await other.admin.get('/backups')), []);
  } finally {
    await other.close();
  }
});

test('test accounts get their own kind of access, a new password each time, and can all be closed', async () => {
  const hub = await w.place('CCF South', 'HS', 'hub');
  await w.place('CCF Naic', 'NC', 'satellite', hub);
  const q = wrap(w.appDb); // the same rights as the running app
  const first = await createTestAccounts(q, { hub: 'HS', satellites: ['ch', 'NC'] });
  assert.equal(first.accounts.length, 21); // 17 people who serve, and a parent and older sibling in each satellite
  assert.ok(first.accounts.some((a) => a.name === 'Test Satellite Admin – CCF Naic'));
  const again = await createTestAccounts(q, { hub: 'HS', satellites: ['CH', 'NC'] });
  assert.notEqual(again.password, first.password);

  const signIn = async (email: string, password = again.password) => {
    const client = w.anon();
    const res = await client.post('/auth/login', { email, password });
    return { res, me: res.status === 200 ? ok(await client.get('/auth/me')) : null };
  };
  expectError((await signIn('glc-head.nc@test.invalid', first.password)).res, 'INVALID_LOGIN');
  const permissions = async (title: string) => (await signIn(`${title}@test.invalid`)).me.permissions;
  assert.ok((await permissions('hub-admin.hs')).includes('branch.manage'));
  assert.ok((await permissions('satellite-admin.nc')).includes('user.manage'));
  assert.ok(!(await permissions('satellite-admin.nc')).includes('role.manage'));
  assert.ok((await permissions('ministry-head.nc')).includes('event.manage'));
  assert.deepEqual((await permissions('glc-head.nc')).sort(), ['attendee.search_limited', 'glc.manage']);
  assert.deepEqual(await permissions('volunteer.nc'), []);
  assert.deepEqual(await permissions('d-group-leader.nc'), []);
  const { me } = await signIn('satellite-admin.nc@test.invalid');
  assert.deepEqual(
    me.places.map((p: { name: string }) => p.name),
    ['CCF Naic'],
  );

  await assert.rejects(createTestAccounts(q, { satellites: ['CCF'] }), /no active satellite/);
  // Each sample child is linked to the parent and may be taken home by the sibling.
  const [kid] = await q<{ guardian: string; pickups: number }>(
    `SELECT p.email AS guardian, (SELECT count(*)::int FROM pickup_people WHERE child_id = k.id) AS pickups
     FROM attendees k JOIN attendees p ON p.id = k.guardian_attendee_id WHERE k.email = 'kid-one.nc@test.invalid'`,
  );
  assert.deepEqual(kid, { guardian: 'parent.nc@test.invalid', pickups: 1 });
  assert.equal(await removeTestAccounts(q), 21);
  assert.equal(
    (await q(`SELECT 1 FROM attendees WHERE email LIKE '%@test.invalid' AND status = 'active'`)).length,
    0,
  );
  expectError((await signIn('satellite-admin.nc@test.invalid')).res, 'INVALID_LOGIN');
  const left = await q(
    `SELECT 1 FROM user_roles r JOIN users u ON u.id = r.user_id WHERE u.email LIKE '%@test.invalid'
     UNION ALL SELECT 1 FROM ministry_members m JOIN users u USING (attendee_id) WHERE u.email LIKE '%@test.invalid'
     UNION ALL SELECT 1 FROM attendees WHERE email LIKE '%@test.invalid' AND status = 'active'`,
  );
  assert.equal(left.length, 0);
});

test("the weekly restore check's result is shown", async () => {
  await writeFile(
    join(dir, 'drill.json'),
    JSON.stringify({ checkedAt: '2027-01-02T00:00:00Z', file: name, ok: true, people: 12 }),
  );
  const drill = ok(await w.admin.get('/backups/drill'));
  assert.equal(drill.ok, true);
  assert.equal(drill.people, 12);
  // The drill file is not a backup to download.
  assert.ok(!(ok(await w.admin.get('/backups')) as { name: string }[]).some((f) => f.name === 'drill.json'));
});
