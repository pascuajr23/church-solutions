import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, ok, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

test('prayer and care requests reach the care team or only the pastors, at their own satellite', async () => {
  const other = await w.place('Other', 'OT');
  const [member, team, pastor, elsewhere, volunteer] = [
    await w.staff('Volunteer'),
    await w.staff('Care Team'),
    await w.staff('Pastor'),
    await w.staff('Pastor', { home: other }),
    await w.staff('Volunteer'),
  ];
  ok(
    await member.client.post('/my/care', {
      kind: 'prayer',
      body: 'My mother is in hospital',
      privacy: 'team',
    }),
  );
  ok(
    await member.client.post('/my/care', { kind: 'care', body: 'Private family matter', privacy: 'pastors' }),
  );
  const seen = async (by: typeof team) =>
    ok(await by.client.get('/care'))
      .map((c: { body: string }) => c.body)
      .sort();
  assert.deepEqual(await seen(team), ['My mother is in hospital']);
  assert.deepEqual(await seen(pastor), ['My mother is in hospital', 'Private family matter']);
  assert.deepEqual(await seen(elsewhere), []);
  // Administrators work with the care team, but pastors-only requests stay with pastors.
  const admin = await w.staff('Satellite Administrator');
  assert.deepEqual(await seen(admin), ['My mother is in hospital']);
  expectError(await volunteer.client.get('/care'), 'FORBIDDEN');

  const [prayer] = ok(await team.client.get('/care'));
  ok(await team.client.send('PATCH', `/care/${prayer.id}`, { status: 'praying', notes: 'Called her' }));
  const [notice] = ok(await member.client.get('/my/notifications'));
  assert.match(notice.title, /praying/);
  const mine = ok(await member.client.get('/my/care'));
  assert.deepEqual(mine.map((c: any) => [c.body, c.status, 'notes' in c]).sort(), [
    ['My mother is in hospital', 'praying', false],
    ['Private family matter', 'open', false],
  ]);
  // The team cannot open a pastors-only one, or write one down.
  const [secret] = ok(await pastor.client.get('/care')).filter((c: any) => c.privacy === 'pastors');
  expectError(
    await team.client.send('PATCH', `/care/${secret.id}`, { status: 'closed', notes: null }),
    'NOT_FOUND',
  );
  expectError(
    await team.client.post('/care', {
      attendeeId: member.attendeeId,
      kind: 'care',
      body: 'x',
      privacy: 'pastors',
    }),
    'FORBIDDEN',
  );
  ok(
    await team.client.post('/care', {
      attendeeId: member.attendeeId,
      kind: 'prayer',
      body: 'Asked at the door',
      privacy: 'team',
    }),
  );
  expectError(
    await elsewhere.client.post('/care', {
      attendeeId: member.attendeeId,
      kind: 'prayer',
      body: 'x',
      privacy: 'team',
    }),
    'ID_NOT_FOUND',
  );
  // The words never reach the audit log.
  const { rows } = await w.owner.query(
    `SELECT concat(before_json, after_json, reason) AS detail FROM audit_logs WHERE entity_type = 'care_request'`,
  );
  assert.ok(rows.length >= 4 && rows.every((r) => !/hospital|family|door|Called/.test(r.detail)));
});
