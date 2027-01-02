import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { type RouteDef, routes } from '@church/api-contract';
import { totpCode } from '../src/lib/crypto.js';
import { createWorld, expectError, ok, PASSWORD, person, type Reply, type World } from './harness.js';

let w: World;
before(async () => void (w = await createWorld()));
after(() => w.close());
const count = (replies: Reply[], pick: (r: Reply) => boolean) => replies.filter(pick).length;

test('100 simultaneous registrations never exceed a capacity of 50', async () => {
  const { id, code } = await w.event(w.admin, { capacity: 50 });
  const replies = await Promise.all(
    Array.from({ length: 100 }, () => w.anon().post(`/public/events/${code}/registrations/new`, person())),
  );
  assert.equal(
    count(replies, (r) => r.status === 200),
    50,
  );
  assert.equal(
    count(replies, (r) => r.body.code === 'EVENT_FULL'),
    50,
  );
  assert.equal(ok(await w.admin.get(`/events/${id}/dashboard`)).registered, 50);
});

test('100 simultaneous check-ins of one person record exactly one', async () => {
  const { id } = await w.event(w.admin);
  const p = ok(await w.admin.post('/attendees', person()));
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }));
  const replies = await Promise.all(
    Array.from({ length: 100 }, () =>
      w.admin.post(`/events/${id}/check-ins`, { method: 'qr', credential: p.token }),
    ),
  );
  assert.equal(
    count(replies, (r) => r.status === 200),
    1,
  );
  assert.equal(
    count(replies, (r) => r.body.code === 'DUPLICATE_CHECKIN'),
    99,
  );
});

test('retrying a check-in after a lost reply reports success, not a duplicate', async () => {
  const { id } = await w.event(w.admin);
  const p = ok(await w.admin.post('/attendees', person()));
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }));
  const send = (key: string) =>
    w.admin.post(
      `/events/${id}/check-ins`,
      { method: 'qr', credential: p.token },
      { 'idempotency-key': key },
    );
  const first = ok(await send('scan-1'));
  assert.deepEqual(ok(await send('scan-1')), first);
  expectError(await send('scan-2'), 'DUPLICATE_CHECKIN');
});

test('the same new person submitted 10 times at once becomes one record', async () => {
  const { code } = await w.event(w.admin);
  const p = person();
  await Promise.all(
    Array.from({ length: 10 }, () => w.anon().post(`/public/events/${code}/registrations/new`, p)),
  );
  const saved = await w.owner.query('SELECT 1 FROM attendees WHERE first_name = $1', [p.firstName]);
  assert.equal(saved.rowCount, 1);
});

test('every protected endpoint refuses strangers and staff without the permission', async () => {
  const id = randomUUID();
  const nobody = await w.staff('Check-in Personnel');
  const roles = ok(await w.admin.get('/roles'));
  const { permissions } = roles.find((r: { name: string }) => r.name === 'Check-in Personnel');
  for (const [name, route] of Object.entries(routes) as [string, RouteDef][]) {
    if (route.access === 'public') continue;
    const path = route.path.replace(/:\w+/g, id);
    expectError(
      await w.anon().send(route.method, path, route.method === 'GET' ? undefined : {}),
      'UNAUTHENTICATED',
    );
    if (route.access === 'session') continue;
    const allowed = [route.access].flat().some((p) => permissions.includes(p));
    if (allowed && !route.eventScoped) continue;
    const res = await nobody.client.send(route.method, path, route.method === 'GET' ? undefined : {});
    // Someone who holds the permission somewhere learns nothing about records elsewhere.
    assert.equal(res.body?.code, allowed ? 'NOT_FOUND' : 'FORBIDDEN', `${name}: ${res.text}`);
  }
});

test('a minister cannot open an event that belongs to someone else', async () => {
  const a = await w.staff('Ministry Head');
  const b = await w.staff('Ministry Head');
  const { id } = await w.event(a.client);
  for (const path of [
    'dashboard',
    'registrations',
    'attendance',
    'reports/attendance.csv',
    'reports/volunteers.csv',
    'archives',
  ])
    expectError(await b.client.get(`/events/${id}/${path}`), 'FORBIDDEN');
  const draft = await w.event(a.client, {}, false);
  expectError(await b.client.get(`/events/${draft.id}`), 'NOT_FOUND');
  expectError(await w.anon().get(`/public/events/${draft.code}`), 'NOT_FOUND');
});

test('changes need the CSRF token and cookies are locked down', async () => {
  const c = w.anon();
  const res = await c.post('/auth/login', { email: 'admin@example.test', password: PASSWORD });
  assert.match(res.headers.get('set-cookie') ?? '', /HttpOnly; Secure; SameSite=Strict/);
  expectError(await c.post('/branches', { name: 'X', code: 'XX' }), 'CSRF_FAILED');
});

test('five wrong passwords lock the account', async () => {
  const s = await w.staff('Check-in Personnel');
  const bad = () => w.anon().post('/auth/login', { email: s.email, password: 'wrong' });
  for (let i = 0; i < 5; i++) expectError(await bad(), 'INVALID_LOGIN');
  // A wrong password still returns INVALID_LOGIN so lockout does not reveal whether an email exists.
  expectError(await bad(), 'INVALID_LOGIN');
  expectError(await w.anon().login(s.email), 'ACCOUNT_LOCKED');
});

test('nobody resets their own account from an open session', async () => {
  const { id } = ok(await w.admin.get('/auth/me'));
  expectError(await w.admin.post(`/users/${id}/reset`), 'FORBIDDEN');
});

test('two-step sign-in works, and a code cannot be reused', async () => {
  const s = await w.staff('Ministry Head');
  const { secret } = ok(await s.client.post('/auth/mfa/setup'));
  const step = Math.floor(Date.now() / 30_000);
  ok(await s.client.post('/auth/mfa/enable', { code: totpCode(secret, step - 1) }));
  expectError(await w.anon().login(s.email), 'MFA_REQUIRED');
  expectError(await w.anon().login(s.email, totpCode(secret, step - 1)), 'INVALID_LOGIN');
  ok(await w.anon().login(s.email, totpCode(secret, step + 1)));
  const { token } = ok(await w.admin.post(`/users/${s.id}/reset`));
  ok(await w.anon().post('/auth/password/set', { token, password: PASSWORD }));
  expectError(await s.client.get('/auth/me'), 'UNAUTHENTICATED');
  expectError(await w.anon().post('/auth/password/set', { token, password: PASSWORD }), 'LINK_EXPIRED');
  ok(await w.anon().login(s.email));
});

test('password links can be emailed, and forgetting a password replaces the old link', async () => {
  const s = await w.staff('Ministry Head');
  const { token } = ok(await w.admin.post(`/users/${s.id}/reset`));
  // Tests have no Gmail settings, so the server says the email did not go.
  expectError(await w.admin.post(`/users/${s.id}/email-link`, { token }), 'EMAIL_NOT_SENT');
  expectError(await w.admin.post(`/users/${s.id}/email-link`, { token: 'x'.repeat(43) }), 'LINK_EXPIRED');
  // The same reply whether or not the account exists.
  ok(await w.anon().post('/auth/password/forgot', { email: 'nobody@example.test' }));
  ok(await w.anon().post('/auth/password/forgot', { email: s.email }));
  expectError(await w.anon().post('/auth/password/set', { token, password: PASSWORD }), 'LINK_EXPIRED');
  // A link sent to an inbox on request lasts an hour, not the days an admin's does.
  const { rows } = await w.owner.query(
    `SELECT expires_at < now() + interval '61 minutes' AS short FROM password_links WHERE user_id = $1`,
    [s.id],
  );
  assert.deepEqual(rows, [{ short: true }]);
});

test('nobody can grant or take over more access than they have', async () => {
  const { id: roleId } = ok(
    await w.admin.post('/roles', { name: 'Account helper', permissions: ['user.manage', 'role.manage'] }),
  );
  const helperRecord = ok(await w.admin.post('/attendees', person()));
  const { token } = ok(
    await w.admin.post('/users', {
      email: 'helper@example.test',
      attendeeId: helperRecord.id,
      roles: [{ roleId, branchId: w.church.id }],
    }),
  );
  const helper = w.anon();
  ok(await helper.post('/auth/password/set', { token, password: PASSWORD }));
  ok(await helper.login('helper@example.test'));
  const roles = ok(await helper.get('/roles'));
  const system = roles.find((r: { isSystem: boolean }) => r.isSystem);
  const adminId = ok(await w.admin.get('/auth/me')).id;
  expectError(
    await helper.post('/users', {
      email: 'x@example.test',
      attendeeId: ok(await w.admin.post('/attendees', person())).id,
      roles: [{ roleId: system.id, branchId: w.church.id }],
    }),
    'FORBIDDEN',
  );
  expectError(await helper.post(`/users/${adminId}/reset`), 'FORBIDDEN');
  expectError(await helper.post('/roles', { name: 'Sneaky', permissions: ['attendee.read'] }), 'FORBIDDEN');
  expectError(
    await helper.send('PUT', `/roles/${system.id}`, { name: 'Broken', permissions: [] }),
    'FORBIDDEN',
  );
  expectError(await w.admin.send('PATCH', `/users/${adminId}`, { status: 'inactive' }), 'FORBIDDEN');
});

test('issuing a new QR code cancels the lost one and keeps the Church ID', async () => {
  const p = ok(await w.admin.post('/attendees', person()));
  const fresh = ok(await w.admin.post(`/attendees/${p.id}/qr/rotate`));
  assert.equal(fresh.churchId, p.churchId);
  expectError(await w.anon().post('/public/digital-id', { token: p.token }), 'ID_NOT_FOUND');
  ok(await w.anon().post('/public/digital-id', { token: fresh.token }));
});

test('the running app cannot rewrite history in the database', async () => {
  for (const sql of [
    'UPDATE audit_logs SET reason = NULL',
    'DELETE FROM audit_logs',
    "UPDATE event_archives SET content = ''",
    'DELETE FROM attendees',
    'DELETE FROM attendance_records',
    'DROP TABLE events',
  ])
    await assert.rejects(w.appDb.query(sql), /permission denied|must be owner/);
});

test('guessing QR codes is slowed down', async () => {
  const { code } = await w.event(w.admin);
  const guesser = w.anon();
  const guess = () =>
    guesser.post(`/public/events/${code}/registrations/returning`, {
      credential: 'CHV1:guessed-token',
      confirm: false,
    });
  const replies = await Promise.all(Array.from({ length: 130 }, guess));
  assert.equal(
    count(replies, (r) => r.body.code === 'RATE_LIMITED'),
    10,
  );
});

test('bad input gets a clear answer and never a stack trace', async () => {
  const { code } = await w.event(w.admin);
  const res = await w
    .anon()
    .post(`/public/events/${code}/registrations/new`, { firstName: '', birthDate: '2999-01-01' });
  expectError(res, 'VALIDATION_FAILED');
  assert.ok(res.body.fields.firstName && res.body.fields.birthDate && res.body.fields.consent);
  for (const path of ['/nope', "/public/events/'%20OR%201=1--"])
    expectError(await w.anon().get(path), 'NOT_FOUND');
  expectError(await w.admin.get('/attendees/not-a-uuid'), 'NOT_FOUND');
  expectError(await w.admin.get('/attendees?q=a&q=b'), 'VALIDATION_FAILED');
  assert.equal(ok(await w.admin.get('/attendees?q=%25')).items.length, 0);
  const broken = await fetch(`${w.origin}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{oops',
  });
  assert.equal(broken.status, 400);
  assert.doesNotMatch(await broken.text(), /at |node_modules/);
  assert.equal((await fetch(`${w.origin}/health/ready`)).status, 200);
});

test('only a system administrator can test as another role, and then holds only that role', async () => {
  const roles: { id: string; name: string }[] = ok(await w.admin.get('/roles'));
  const head = roles.find((r) => r.name === 'Ministry Head')!;
  const mine = new Set(ok(await w.admin.get('/auth/me')).permissions);
  ok(await w.admin.post('/auth/view-as', { roleId: head.id, branchId: w.main.id }));
  const testing = ok(await w.admin.get('/auth/me'));
  assert.deepEqual(testing.viewingAs, { role: 'Ministry Head', place: w.main.name, limit: null });
  assert.ok(testing.debug.roles.some((r: { id: string }) => r.id === head.id));
  assert.ok(testing.permissions.length < mine.size);
  // What the role cannot do is refused, though their own roles could.
  expectError(await w.admin.get('/roles'), 'FORBIDDEN');
  ok(await w.admin.post('/auth/view-as/stop'));
  assert.equal(new Set(ok(await w.admin.get('/auth/me')).permissions).size, mine.size);

  const s = await w.staff('Ministry Head');
  assert.equal(ok(await s.client.get('/auth/me')).debug, null);
  expectError(
    await s.client.post('/auth/view-as', { roleId: roles[0]!.id, branchId: w.main.id }),
    'FORBIDDEN',
  );
});
