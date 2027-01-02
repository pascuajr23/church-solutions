import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, guardian, ok, PASSWORD, person, type World } from './harness.js';

let w: World;
before(async () => void (w = await createWorld()));
after(() => w.close());

const stage = async (name: string) =>
  (ok(await w.admin.get('/life-stages')) as { id: string; name: string }[]).find((s) => s.name === name)!;
const roleId = async (name: string) =>
  (ok(await w.admin.get('/roles')) as { id: string; name: string }[]).find((r) => r.name === name)!.id;

/** Someone with one role at the main satellite, limited as given. */
async function limited(role: string, limit: { kind: string; id: string }) {
  const email = `limited${Math.random().toString(36).slice(2)}@example.test`;
  const record = ok(await w.admin.post('/attendees', person({ branchId: w.main.id })));
  const link = ok(
    await w.admin.post('/users', {
      email,
      attendeeId: record.id,
      roles: [{ roleId: await roleId(role), branchId: w.main.id, limit }],
    }),
  );
  const client = w.anon();
  ok(await client.post('/auth/password/set', { token: link.token, password: PASSWORD }));
  ok(await client.login(email));
  return { client, id: link.id };
}

test('a role limited to a life stage counts only at events of that life stage', async () => {
  const kids = await stage('NXTGEN');
  const youth = await stage('Elevate');
  const theirs = await w.event(w.admin, { name: 'Kids Day', lifeStageId: kids.id });
  const other = await w.event(w.admin, { name: 'Youth Day', lifeStageId: youth.id });
  const { client } = await limited('Check-in Personnel', { kind: 'lifeStage', id: kids.id });

  assert.ok(ok(await client.get(`/events/${theirs.id}`)).may.includes('checkin.perform'));
  assert.ok(!ok(await client.get(`/events/${other.id}`)).may.includes('checkin.perform'));
  const listed = ok(await client.get('/events')).items as { id: string; assigned: boolean }[];
  assert.equal(listed.find((e) => e.id === theirs.id)?.assigned, true);
  assert.notEqual(listed.find((e) => e.id === other.id)?.assigned, true);

  // What a limit cannot narrow does not count at all.
  const records = await limited('Registration Personnel', { kind: 'lifeStage', id: kids.id });
  expectError(await records.client.get('/attendees'), 'FORBIDDEN');

  // A limit is checked against the place.
  expectError(
    await w.admin.post('/users', {
      email: 'wrong-limit@example.test',
      attendeeId: ok(await w.admin.post('/attendees', person())).id,
      roles: [
        {
          roleId: await roleId('Check-in Personnel'),
          branchId: w.main.id,
          limit: { kind: 'ministry', id: '00000000-0000-4000-8000-000000000000' },
        },
      ],
    }),
    'VALIDATION_FAILED',
  );
});

test('someone who makes events only through a limit makes them inside it', async () => {
  const kids = await stage('NXTGEN');
  const { client } = await limited('Ministry Head', { kind: 'lifeStage', id: kids.id });
  const made = await w.event(client, { name: 'Their own', lifeStageId: null }, false);
  assert.equal(ok(await w.admin.get(`/events/${made.id}`)).lifeStage?.name, 'NXTGEN');
});

test('one person can be given a permission, or have one taken away, on top of their roles', async () => {
  const s = await w.staff('Check-in Personnel');
  const event = await w.event(w.admin);
  assert.ok(!ok(await s.client.get('/auth/me')).permissions.includes('report.view'));

  const given = ok(
    await w.admin.post(`/users/${s.id}/exceptions`, {
      permission: 'report.view',
      branchId: w.main.id,
      allow: true,
    }),
  );
  assert.ok(ok(await s.client.get('/auth/me')).permissions.includes('report.view'));

  ok(
    await w.admin.post(`/users/${s.id}/exceptions`, {
      permission: 'checkin.perform',
      branchId: w.main.id,
      allow: false,
      note: 'Only watching for now',
    }),
  );
  assert.ok(!ok(await s.client.get(`/events/${event.id}`)).may.includes('checkin.perform'));
  const shown = (
    ok(await w.admin.get('/users')) as { id: string; exceptions: { permission: string }[] }[]
  ).find((u) => u.id === s.id)!;
  assert.deepEqual(shown.exceptions.map((x) => x.permission).sort(), ['checkin.perform', 'report.view']);

  ok(await w.admin.post(`/users/${s.id}/exceptions/${given.id}/remove`));
  assert.ok(!ok(await s.client.get('/auth/me')).permissions.includes('report.view'));

  // Taking away is for a whole place, nobody changes their own, and only what the giver holds is given.
  expectError(
    await w.admin.post(`/users/${s.id}/exceptions`, {
      permission: 'checkin.perform',
      branchId: w.main.id,
      allow: false,
      limit: { kind: 'lifeStage', id: (await stage('NXTGEN')).id },
    }),
    'VALIDATION_FAILED',
  );
  const adminId = ok(await w.admin.get('/auth/me')).id;
  expectError(
    await w.admin.post(`/users/${adminId}/exceptions`, {
      permission: 'report.view',
      branchId: w.main.id,
      allow: true,
    }),
    'FORBIDDEN',
  );
  const sat = await w.staff('Satellite Administrator');
  expectError(
    await sat.client.post(`/users/${s.id}/exceptions`, {
      permission: 'backup.download',
      branchId: w.main.id,
      allow: true,
    }),
    'FORBIDDEN',
  );
});

test('the head of a children’s ministry looks after children, and only children', async () => {
  const ministries = ok(await w.admin.get('/ministries')) as { id: string; name: string; branchId: string }[];
  const kids = ministries.find((m) => m.name === 'NXTGEN' && m.branchId === w.main.id)!;
  const head = await w.staff('Volunteer');
  ok(
    await w.admin.send('PUT', `/ministries/${kids.id}/members`, {
      attendeeId: head.attendeeId,
      roles: [],
      isHead: true,
    }),
  );

  const child = ok(await w.admin.post('/attendees', person({ birthDate: '2019-03-03', guardian })));
  const adult = ok(await w.admin.post('/attendees', person()));
  const found = (ok(await head.client.get('/attendees')).items as { id: string }[]).map((p) => p.id);
  assert.ok(found.includes(child.id));
  assert.ok(!found.includes(adult.id));
  ok(await head.client.get(`/attendees/${child.id}`));
  expectError(await head.client.get(`/attendees/${adult.id}`), 'NOT_FOUND');

  const parent = ok(await w.admin.get(`/attendees/${adult.id}`));
  ok(await head.client.post(`/attendees/${child.id}/guardian`, { churchId: parent.churchId }));
  assert.equal(ok(await w.admin.get(`/attendees/${child.id}`)).guardian.record.id, adult.id);
  // Nothing else on the record is theirs to change.
  expectError(await head.client.send('PATCH', `/attendees/${child.id}`, person()), 'FORBIDDEN');
  expectError(
    await head.client.post(`/attendees/${adult.id}/guardian`, { churchId: parent.churchId }),
    'NOT_FOUND',
  );

  // A system administrator can test being that head from the debug menu.
  ok(
    await w.admin.post('/auth/view-as', {
      roleId: null,
      branchId: w.main.id,
      limit: { kind: 'ministry', id: kids.id },
    }),
  );
  const testing = ok(await w.admin.get('/auth/me'));
  assert.equal(testing.viewingAs.role, 'Head of NXTGEN');
  assert.ok(testing.permissions.includes('attendee.minors'));
  assert.ok(testing.debug.ministries.some((m: { id: string }) => m.id === kids.id));
  ok(await w.admin.post('/auth/view-as/stop'));
});
