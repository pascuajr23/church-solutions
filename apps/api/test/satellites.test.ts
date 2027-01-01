import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { AttendeesService } from '../src/attendees/attendees.service.js';
import { Db } from '../src/lib/db.js';
import { type Client, createWorld, expectError, inHours, ok, person, type World } from './harness.js';

type Staff = Awaited<ReturnType<World['staff']>>;
type Row = Record<string, unknown> & { id: string };

let w: World;
/** Satellites a and b are under one hub, c is not. */
let hub: string, a: string, b: string, c: string;
let adminA: Staff, adminB: Staff, hubAdmin: Staff;
before(async () => {
  w = await createWorld();
  hub = await w.place('North hub', 'NOR', 'hub');
  a = await w.place('Alpha', 'AAA', 'satellite', hub);
  b = await w.place('Bravo', 'BBB', 'satellite', hub);
  c = await w.place('Charlie', 'CCC');
  adminA = await w.staff('Satellite Administrator', { home: a });
  adminB = await w.staff('Satellite Administrator', { home: b });
  hubAdmin = await w.staff('Hub Administrator', { home: a, at: hub });
});
after(() => w.close());

const at = (by: Client, place: string, path: string) => by.send('GET', path, undefined, { 'x-place': place });
const newPerson = async (branchId: string, changes = {}) =>
  ok(await w.admin.post('/attendees', person({ branchId, ...changes })));
const ids = (rows: Row[]) => rows.map((r) => r.id);
const roleId = async (name: string) =>
  ok(await w.admin.get('/roles')).find((r: { name: string }) => r.name === name).id as string;
const find = async (by: Client, q: string, more = '') =>
  ok(await by.get(`/attendee-lookup?q=${encodeURIComponent(q)}${more}`)) as Row[];

test('a satellite sees only its own people, a hub those of every satellite under it', async () => {
  const [pa, pb, pc] = [
    await newPerson(a, { firstName: 'Isla' }),
    await newPerson(b, { firstName: 'Isla' }),
    await newPerson(c, { firstName: 'Isla' }),
  ];
  const list = async (by: Client, place = '') =>
    ids(ok(await at(by, place, '/attendees?q=isla')).items).sort();
  assert.deepEqual(await list(adminA.client), [pa.id]);
  assert.deepEqual(await list(adminB.client), [pb.id]);
  assert.deepEqual(await list(hubAdmin.client), [pa.id, pb.id].sort());
  assert.deepEqual(await list(w.admin), [pa.id, pb.id, pc.id].sort());
  // A Church ID in the list search stays within the satellite too.
  assert.deepEqual(ok(await adminA.client.get(`/attendees?q=${pb.churchId}`)).items, []);

  // The chosen place narrows a list, and never adds to it.
  assert.deepEqual(await list(hubAdmin.client, b), [pb.id]);
  expectError(await at(hubAdmin.client, c, '/attendees'), 'FORBIDDEN');
  expectError(await at(adminA.client, b, '/attendees'), 'FORBIDDEN');
  assert.deepEqual(await list(adminA.client, w.church.id), [pa.id]);

  const record = ok(await adminB.client.get(`/attendees/${pb.id}`));
  const { client } = adminA;
  for (const reply of [
    await client.get(`/attendees/${pb.id}`),
    await at(client, b, `/attendees/${pb.id}`),
    await client.send('PATCH', `/attendees/${pb.id}`, record),
    await client.post(`/attendees/${pb.id}/card`),
    await client.post(`/attendees/${pb.id}/qr/rotate`),
    await client.post(`/attendees/${pb.id}/guardian-consent/verify`),
    await client.post(`/attendees/${pb.id}/erase`, { churchId: pb.churchId, reason: 'x' }),
    await client.post(`/attendees/${pb.id}/merge`, { duplicateId: pa.id }),
    await client.post(`/attendees/${pa.id}/merge`, { duplicateId: pb.id }),
    await hubAdmin.client.get(`/attendees/${pc.id}`),
    await hubAdmin.client.post(`/attendees/${pa.id}/merge`, { duplicateId: pc.id }),
  ])
    expectError(reply, 'NOT_FOUND');
  ok(await hubAdmin.client.post(`/attendees/${pa.id}/merge`, { duplicateId: pb.id }));
});

test('people are added and moved only where someone has the right to', async () => {
  const create = (by: Client, body = {}) => by.post('/attendees', person(body));
  const mine = ok(await create(adminA.client));
  const record = ok(await adminA.client.get(`/attendees/${mine.id}`));
  assert.equal(record.branchId, a);
  const { rows } = await w.owner.query(
    'SELECT consent_version, (SELECT notice_version FROM settings) AS now FROM attendees WHERE id = $1',
    [mine.id],
  );
  assert.equal(rows[0].consent_version, rows[0].now);
  for (const branchId of [b, hub, w.church.id, randomUUID()])
    expectError(await create(adminA.client, { branchId }), 'NOT_FOUND');
  expectError(await create(hubAdmin.client, { branchId: hub }), 'NOT_FOUND'); // people belong to satellites
  const visitor = await w.staff('Satellite Administrator', { home: b, at: a });
  expectError(await create(visitor.client), 'VALIDATION_FAILED');
  ok(await create(visitor.client, { branchId: a }));

  const move = (by: Client, branchId: string) =>
    by.send('PATCH', `/attendees/${mine.id}`, { ...record, branchId });
  for (const branchId of [b, hub]) expectError(await move(adminA.client, branchId), 'NOT_FOUND');
  expectError(await move(hubAdmin.client, c), 'NOT_FOUND');
  ok(await move(hubAdmin.client, b));
  expectError(await adminA.client.get(`/attendees/${mine.id}`), 'NOT_FOUND');
});

test('a possible duplicate from elsewhere shows a masked name and nothing else', async () => {
  const details = { firstName: 'Corazon', lastName: 'Dizon', birthDate: '1980-01-02' };
  const theirs = await newPerson(b, details);
  const again = person(details);
  const reply = await adminA.client.post('/attendees', again);
  expectError(reply, 'DUPLICATE_ATTENDEE_CANDIDATES');
  assert.deepEqual(reply.body.candidates, [{ displayName: 'C*** D***' }]);
  const seen = await adminB.client.post('/attendees', again);
  assert.deepEqual(seen.body.candidates, [
    { id: theirs.id, churchId: theirs.churchId, displayName: 'Corazon Dizon' },
  ]);
  const child = { ...details, firstName: 'Kid', birthDate: '2020-01-02' };
  const guardian = { name: 'Synthetic Guardian', phone: '09180000001', consent: true };
  await newPerson(b, { ...child, guardian });
  const minor = await adminA.client.post('/attendees', person({ ...child, guardian }));
  assert.deepEqual(minor.body.candidates, [{ displayName: null }]);
});

test('the person picker finds people from elsewhere only with the right to, or by Church ID', async () => {
  // Satellite administrators may choose from elsewhere, so a coordinator shows who may not.
  const coordA = (await w.staff('Volunteer Coordinator', { home: a })).client;
  const [pa, pb] = [
    await newPerson(a, { firstName: 'Zed', lastName: 'Zulu' }),
    await newPerson(b, { firstName: 'Zed', lastName: 'Able', phone: '09175550101' }),
  ];
  assert.deepEqual(ids(await find(coordA, 'zed')), [pa.id]);
  assert.deepEqual(ids(await find(coordA, 'zed', '&elsewhere=1')), [pa.id]);
  assert.deepEqual(await find(coordA, '09175550101'), []);
  const [byId] = await find(coordA, pb.churchId);
  assert.deepEqual([byId!.id, byId!.otherSatellite, 'lastDgroupAt' in byId!], [pb.id, 'Bravo', false]);
  assert.equal((await find(coordA, pa.churchId))[0]!.otherSatellite, undefined);

  // Only the own satellite first, and everyone after asking for it.
  const { id: cross } = ok(
    await w.admin.post('/roles', {
      name: 'Borrows',
      permissions: ['attendee.search_limited', 'volunteer.cross'],
    }),
  );
  const borrower = await w.staff('Volunteer', { home: a });
  ok(await w.admin.send('PATCH', `/users/${borrower.id}`, { roles: [{ roleId: cross, branchId: a }] }));
  assert.deepEqual(ids(await find(borrower.client, 'zed')), [pa.id]);
  const all = await find(borrower.client, 'ZED', '&elsewhere=1');
  assert.deepEqual(
    all.map((p) => [p.id, p.otherSatellite, p.lastDgroupAt, p.dgroupLate]),
    [
      [pa.id, undefined, null, true],
      [pb.id, 'Bravo', null, true],
    ],
  );
  // Without any role, only by Church ID.
  const plain = await w.staff('Volunteer', { home: a });
  for (const more of ['', '&elsewhere=1']) assert.deepEqual(await find(plain.client, 'zed', more), []);
  assert.deepEqual(ids(await find(plain.client, pb.churchId)), [pb.id]);
  // Wildcards are plain text.
  assert.deepEqual(await find(adminA.client, '%%%'), []);
});

test('accounts and roles stay within the places someone manages', async () => {
  const [satellite, hubRole, system] = [
    await roleId('Satellite Administrator'),
    await roleId('Hub Administrator'),
    await roleId('System Administrator'),
  ];
  const listed = async (by: Client) => ids(ok(await by.get('/users')));
  const seen = await listed(adminA.client);
  assert.ok(seen.includes(adminA.id) && !seen.includes(adminB.id));
  assert.ok((await listed(hubAdmin.client)).includes(adminB.id));

  const [pa, pb] = [await newPerson(a), await newPerson(b)];
  const create = (by: Client, attendeeId: string, roles: object[]) =>
    by.post('/users', { email: `${randomUUID()}@example.test`, attendeeId, roles });
  expectError(await create(adminA.client, pb.id, []), 'ID_NOT_FOUND');
  for (const [role, branchId] of [
    [satellite, b],
    [satellite, hub],
    [satellite, w.church.id],
    [hubRole, a],
    [system, a],
  ])
    expectError(await create(adminA.client, pa.id, [{ roleId: role, branchId }]), 'FORBIDDEN');
  expectError(
    await create(hubAdmin.client, pa.id, [{ roleId: hubRole, branchId: w.church.id }]),
    'FORBIDDEN',
  );
  const { id } = ok(await create(adminA.client, pa.id, [{ roleId: satellite, branchId: a }]));

  const patch = (by: Client, user: string, body: object) => by.send('PATCH', `/users/${user}`, body);
  for (const [by, user] of [
    [adminA.client, adminB.id],
    [adminB.client, id],
  ] as const) {
    expectError(await patch(by, user, { status: 'inactive' }), 'NOT_FOUND');
    expectError(await by.post(`/users/${user}/reset`), 'NOT_FOUND');
  }
  // The hub administrator lives here, but holds more than this satellite's administrator does.
  expectError(await adminA.client.post(`/users/${hubAdmin.id}/reset`), 'FORBIDDEN');
  expectError(await patch(adminA.client, hubAdmin.id, { roles: [] }), 'FORBIDDEN');
  expectError(await patch(adminA.client, id, { roles: [{ roleId: hubRole, branchId: hub }] }), 'FORBIDDEN');
  expectError(await patch(adminA.client, id, { attendeeId: pb.id }), 'ID_NOT_FOUND');
  // Deleting or merging a person would also remove that person's account.
  const { churchId } = ok(await adminA.client.get(`/attendees/${hubAdmin.attendeeId}`));
  expectError(
    await adminA.client.post(`/attendees/${hubAdmin.attendeeId}/erase`, { churchId, reason: 'x' }),
    'FORBIDDEN',
  );
  expectError(
    await adminA.client.post(`/attendees/${adminA.attendeeId}/merge`, { duplicateId: hubAdmin.attendeeId }),
    'FORBIDDEN',
  );
});

test('D-groups stay within a satellite, except below a leader', async () => {
  const [la, lb] = [await w.staff('Volunteer', { home: a }), await w.staff('Volunteer', { home: b })];
  const make = async (by: Client, name: string, body = {}) =>
    ok(await by.post('/dgroups', { name, meeting: null, ...body })).id as string;
  // Whoever makes one leads it, at their own satellite whatever the request says.
  const ga = await make(la.client, 'Alpha group', { branchId: b });
  const gb = await make(lb.client, 'Bravo group');
  const group = ok(await la.client.get(`/dgroups/${ga}`));
  assert.deepEqual([group.leaderId, group.branchId, group.canEdit], [la.attendeeId, a, true]);

  const listed = async (by: Client, place = '') => ids(ok(await at(by, place, '/dgroups'))).sort();
  assert.deepEqual(await listed(adminA.client), [ga]);
  assert.deepEqual(await listed(hubAdmin.client), [ga, gb].sort());
  assert.deepEqual(await listed(hubAdmin.client, b), [gb]);
  assert.deepEqual(ids(ok(await adminA.client.get('/dgroup-directory'))), [ga]);
  const meeting = { metAt: inHours(-1), topic: 'Faith', attendeeIds: [lb.attendeeId] };
  const { id: held } = ok(await lb.client.post(`/dgroups/${gb}/meetings`, meeting));
  const pa = await newPerson(a);
  for (const by of [adminA.client, la.client])
    for (const reply of [
      await by.get(`/dgroups/${gb}`),
      await by.send('PATCH', `/dgroups/${gb}`, { name: 'x', meeting: null }),
      await by.post(`/dgroups/${gb}/delete`),
      await by.post(`/dgroups/${gb}/members`, { attendeeId: pa.id }),
      await by.post(`/dgroups/${gb}/members/remove`, { attendeeId: pa.id }),
      await by.post('/my/dgroup', { dgroupId: gb }),
      await by.get(`/dgroups/${gb}/meetings`),
      await by.post(`/dgroups/${gb}/meetings`, meeting),
      await by.send('PUT', `/dgroups/${gb}/meetings/${held}`, meeting),
      await by.post(`/dgroups/${gb}/meetings/${held}/delete`),
      // Another D-group's meeting, through their own.
      await by.send('PUT', `/dgroups/${ga}/meetings/${held}`, { ...meeting, attendeeIds: [la.attendeeId] }),
      await by.post(`/dgroups/${ga}/meetings/${held}/delete`),
    ])
      expectError(reply, 'NOT_FOUND');

  // Naming a leader or a place elsewhere.
  const start = (by: Client, leaderId: string) => by.post('/dgroups', { name: 'x', meeting: null, leaderId });
  expectError(await start(adminA.client, lb.attendeeId), 'ID_NOT_FOUND');
  expectError(await start(la.client, lb.attendeeId), 'FORBIDDEN');
  const place = (by: Client, branchId: string) =>
    by.send('PATCH', `/dgroups/${ga}`, { name: 'Alpha group', meeting: null, branchId });
  expectError(await place(adminA.client, b), 'NOT_FOUND');
  expectError(await place(la.client, b), 'FORBIDDEN');
  ok(await place(la.client, a));

  // Nobody pulls in the tree of a leader elsewhere, but whoever manages both can. Then only the leader sees it.
  const join = (by: Client) => by.post(`/dgroups/${ga}/members`, { attendeeId: lb.attendeeId });
  for (const by of [adminA.client, la.client]) expectError(await join(by), 'FORBIDDEN');
  ok(await join(hubAdmin.client));
  assert.deepEqual(await listed(la.client), [ga, gb].sort());
  assert.deepEqual(await listed(adminA.client), [ga]);
  expectError(await adminA.client.get(`/dgroups/${gb}`), 'NOT_FOUND');
  expectError(await la.client.get(`/dgroups/${gb}/meetings`), 'FORBIDDEN');
  assert.ok(ok(await lb.client.get('/dgroup-directory')).some((g: Row) => g.id === ga && g.joined));
});

test('a leader writes down meetings, and people who stay away show as late', async () => {
  const leader = await w.staff('Volunteer', { home: c });
  const boss = await w.staff('D-group Coordinator', { home: c });
  const [came, stranger] = [await newPerson(c, { firstName: 'Came' }), await newPerson(c)];
  const { id } = ok(await leader.client.post('/dgroups', { name: 'Charlie group', meeting: null }));
  ok(await leader.client.post(`/dgroups/${id}/members`, { attendeeId: came.id, credential: came.token }));
  const save = (body: object, meetingId = '', by = leader.client) =>
    by.send(meetingId ? 'PUT' : 'POST', `/dgroups/${id}/meetings${meetingId && '/' + meetingId}`, {
      metAt: inHours(-24),
      topic: 'Prayer',
      attendeeIds: [came.id, leader.attendeeId],
      ...body,
    });
  expectError(await save({ attendeeIds: [came.id, stranger.id] }), 'VALIDATION_FAILED');
  expectError(await save({ metAt: inHours(30) }), 'VALIDATION_FAILED');
  const { id: first } = ok(await save({}));
  // Someone who left stays on the meetings they came to, and is not added to new ones.
  ok(await leader.client.post(`/dgroups/${id}/members/remove`, { attendeeId: came.id }));
  expectError(await save({}), 'VALIDATION_FAILED');
  ok(await save({ topic: 'Prayer and fasting' }, first, boss.client));
  const [meeting] = ok(await leader.client.get(`/dgroups/${id}/meetings`));
  assert.deepEqual(
    [meeting.topic, meeting.attendeeIds.length, meeting.recordedBy !== null],
    ['Prayer and fasting', 2, true],
  );
  ok(await leader.client.post(`/dgroups/${id}/members`, { attendeeId: came.id, credential: came.token }));

  const people = async (query: string, by = boss.client) =>
    ok(await by.get(`/attendees?${query}`)).items as Row[];
  const row = async () => (await people('q=came'))[0]!;
  const shown = async (show: string) => ids(await people(`show=${show}`));
  assert.deepEqual([(await row()).dgroupLate, (await row()).dgroup], [false, { id, name: 'Charlie group' }]);
  const late = await shown('dgroup-late');
  assert.ok(late.includes(stranger.id) && !late.includes(came.id) && !late.includes(leader.attendeeId));
  const lately = await shown('at-dgroup');
  assert.ok(lately.includes(came.id) && !lately.includes(stranger.id));
  const none = await shown('no-dgroup');
  assert.ok(none.includes(stranger.id) && !none.includes(leader.attendeeId) && !none.includes(came.id));
  assert.deepEqual(await shown('leaders'), [leader.attendeeId]);
  assert.deepEqual(await shown('leaders-late'), []);

  // Each satellite decides how long is too long.
  await w.owner.query(`UPDATE dgroup_meetings SET met_at = now() - interval '4 months' WHERE id = $1`, [
    first,
  ]);
  assert.equal((await row()).dgroupLate, true);
  await w.owner.query('UPDATE branches SET dgroup_warning_months = 6 WHERE id = $1', [c]);
  assert.equal((await row()).dgroupLate, false);
  assert.equal(ok(await w.admin.get(`/attendees/${came.id}`)).dgroupLate, false);
  ok(await leader.client.post(`/dgroups/${id}/meetings/${first}/delete`));
  assert.deepEqual([(await row()).lastDgroupAt, (await row()).dgroupLate], [null, true]);

  assert.deepEqual(await shown('leaders-late'), [leader.attendeeId]);
  expectError(await leader.client.get('/attendees'), 'FORBIDDEN');
  assert.ok(!ids(await people('show=dgroup-late', adminA.client)).includes(came.id));
});

test('ministries belong to one satellite, and only its managers hand out event access', async () => {
  const make = (by: Client, branchId?: string, roles = ['Bongos'], name = 'Band') =>
    by.post('/ministries', { branchId, name, roles });
  expectError(await make(adminA.client), 'VALIDATION_FAILED');
  for (const branchId of [b, hub]) expectError(await make(adminA.client, branchId), 'NOT_FOUND');
  const { id: ma } = ok(await make(adminA.client, a));
  const { id: mb } = ok(await make(adminB.client, b)); // the same name and role as in another satellite
  expectError(await make(adminA.client, a), 'MINISTRY_EXISTS');

  const plain = await w.staff('Volunteer', { home: a });
  for (const by of [adminA.client, plain.client]) {
    const listed = ids(ok(await by.get('/ministries')));
    assert.ok(listed.includes(ma) && !listed.includes(mb));
  }
  const pb = await newPerson(b);
  const { client } = adminA;
  for (const reply of [
    await client.get(`/ministries/${mb}`),
    await client.send('PATCH', `/ministries/${mb}`, { name: 'x', roles: ['x'] }),
    await client.post(`/ministries/${mb}/delete`),
    await client.send('PUT', `/ministries/${mb}/members`, { attendeeId: pb.id, roles: [] }),
    await client.post(`/ministries/${mb}/members/remove`, { attendeeId: pb.id }),
    await client.get(`/ministries/${mb}/schedule?month=2027-01`),
  ])
    expectError(reply, 'NOT_FOUND');
  expectError(await plain.client.get(`/ministries/${ma}`), 'FORBIDDEN');

  // A head runs the ministry, but cannot give access to an event's registrations.
  const member = (by: Client, body: object, ministry = ma) =>
    by.send('PUT', `/ministries/${ministry}/members`, body);
  const head = await w.staff('Volunteer', { home: a });
  ok(await member(client, { attendeeId: head.attendeeId, roles: ['Bongos'], isHead: true }));
  const save = (by: Client, ...roles: string[]) =>
    by.send('PATCH', `/ministries/${ma}`, { name: 'Band', roles });
  ok(await save(head.client, 'Bongos', 'Choir'));
  expectError(await save(head.client, 'Bongos', 'CHECK-IN'), 'FORBIDDEN');
  await w.owner.query(`DELETE FROM ministry_roles WHERE branch_id = $1 AND lower(name) = 'check-in'`, [a]);
  ok(await save(client, 'Bongos', 'Check-in'));
  ok(await save(head.client, 'Bongos', 'Check-in', 'Harp'));
  const give = { attendeeId: plain.attendeeId, roles: ['Check-in'] };
  expectError(await member(head.client, give), 'FORBIDDEN');
  ok(await member(head.client, { ...give, roles: ['Bongos'] }));

  // Their schedule holds this satellite's events only.
  const [ea, eb] = [
    await w.event(adminA.client, { branchId: a }),
    await w.event(adminB.client, { branchId: b }),
  ];
  const session = async (by: Client, event: string) =>
    ok(await by.get(`/events/${event}`)).sessions[0].id as string;
  const [sa, sb] = [await session(adminA.client, ea.id), await session(adminB.client, eb.id)];
  const month = new Date(Date.now() + 11 * 3_600_000).toISOString().slice(0, 7);
  const schedule = async () => ok(await head.client.get(`/ministries/${ma}/schedule?month=${month}`));
  assert.deepEqual(
    (await schedule()).sessions.map((s: { sessionId: string }) => s.sessionId),
    [sa],
  );
  const need = (sessionId: string | null, needed: number) =>
    w.owner.query(
      'INSERT INTO volunteer_needs (event_id, role, needed, session_id) VALUES ($1, $2, $3, $4)',
      [ea.id, 'bongos', needed, sessionId],
    );
  await need(null, 2);
  await need(sa, 1);
  assert.deepEqual((await schedule()).sessions[0].needs, [{ role: 'bongos', needed: 1, sessionIds: [] }]);
  const assign = (role: string, sessionId: string) =>
    head.client.post(`/ministries/${ma}/volunteers`, {
      attendeeId: plain.attendeeId,
      role,
      sessionIds: [sessionId],
      anyway: true,
    });
  expectError(await assign('Bongos', sb), 'NOT_FOUND');
  expectError(await assign('Check-in', sa), 'FORBIDDEN');
  ok(await assign('Bongos', sa));
  ok(await member(client, give));
  ok(await assign('Check-in', sa));
  await w.owner.query(`INSERT INTO session_volunteers VALUES ($1, $2, 'Bongos')`, [sb, pb.id]);
  expectError(
    await head.client.post(`/ministries/${ma}/volunteers/remove`, { attendeeId: pb.id, sessionId: sb }),
    'NOT_FOUND',
  );
  const [shown] = ok(await head.client.get(`/ministries/${ma}`)).members;
  assert.deepEqual([shown.lastDgroupAt, shown.dgroupLate], [null, true]);
});

test('nobody becomes a head where that would give them more than the person who chose them has', async () => {
  const { id: ministry } = ok(
    await w.admin.post('/ministries', { branchId: hub, name: 'Hub team', roles: ['Host'] }),
  );
  const coordinator = await w.staff('Volunteer Coordinator', { home: a, at: hub });
  const lead = (attendeeId: string) =>
    coordinator.client.send('PUT', `/ministries/${ministry}/members`, {
      attendeeId,
      roles: [],
      isHead: true,
    });
  // "Every event" at a satellite under the hub, and at the church above it.
  for (const where of [a, w.church.id]) {
    const viewer = await w.staff('Reports Viewer', { home: a, at: where });
    expectError(await lead(viewer.attendeeId), 'FORBIDDEN');
  }
  ok(await lead((await w.staff('Volunteer', { home: a })).attendeeId));
});

test('satellites and the audit log give no hint of other places', async () => {
  const places = async (by: Client) => ids(ok(await by.get('/branches'))).sort();
  assert.deepEqual(await places(adminA.client), [a]);
  assert.deepEqual(await places(hubAdmin.client), [hub, a, b].sort());
  const { client } = adminA;
  const details = { name: 'x', address: null, contact: null, dgroupWarningMonths: 3 };
  expectError(await client.send('PATCH', `/branches/${b}`, details), 'NOT_FOUND');
  expectError(await hubAdmin.client.send('PATCH', `/branches/${c}`, details), 'NOT_FOUND');
  expectError(
    await hubAdmin.client.send('PATCH', `/branches/${b}`, { ...details, parentId: w.church.id }),
    'FORBIDDEN',
  );
  const under = (parentId: string) => ({ name: 'New', code: 'NEW', kind: 'satellite', parentId });
  expectError(await client.post('/branches', under(a)), 'FORBIDDEN');
  expectError(await hubAdmin.client.post('/branches', under(w.church.id)), 'NOT_FOUND');

  const pb = await newPerson(b);
  const log = async (by: Client, query = `?entityId=${pb.id}`) =>
    ok(await by.get(`/audit-logs${query}`)).items;
  assert.deepEqual(await log(client), []);
  assert.equal((await log(adminB.client)).length, 1);
  assert.equal((await log(hubAdmin.client)).length, 1);
  assert.deepEqual(ok(await at(hubAdmin.client, a, `/audit-logs?entityId=${pb.id}`)).items, []);
  assert.deepEqual(await log(client, '?action=role.'), []);
});

test('a profile shows the GLC classes someone took', async () => {
  const p = await newPerson(a);
  const { rows } = await w.owner.query(
    `WITH class AS (INSERT INTO glc_classes (id, course_id, branch_id, name)
       SELECT gen_random_uuid(), id, $2, 'Saturday class' FROM glc_courses WHERE position = 1 RETURNING id),
     held AS (INSERT INTO glc_sessions (id, class_id, starts_at, ends_at)
       SELECT gen_random_uuid(), class.id, now() + n * interval '1 day', now() + n * interval '1 day' + interval '1 hour'
       FROM class, unnest(ARRAY[-2, -1, 1]) n RETURNING id, class_id, starts_at),
     enrolled AS (INSERT INTO glc_enrollments (class_id, attendee_id) SELECT id, $1 FROM class)
     INSERT INTO glc_attendance SELECT id, $1 FROM held ORDER BY starts_at LIMIT 1 RETURNING session_id`,
    [p.id, b],
  );
  assert.equal(rows.length, 1);
  const [record] = ok(await adminA.client.get(`/attendees/${p.id}`)).glc;
  assert.deepEqual(
    [
      record.courseName,
      record.satelliteName,
      record.status,
      record.attended,
      record.held,
      record.sessionCount,
    ],
    ['GLC 1', 'Bravo', 'enrolled', 1, 2, 3],
  );
  assert.ok(record.nextAt);
});

test('registering oneself takes the QR code, not a typed Church ID', async () => {
  const p = await newPerson(a);
  const [people, db] = [w.app.get(AttendeesService), w.app.get(Db)];
  assert.equal((await people.resolveScanned(db.query, p.token)).id, p.id);
  await assert.rejects(people.resolveScanned(db.query, p.churchId), { code: 'SCAN_REQUIRED' });
});

test('ID letters can change without changing IDs given; only an empty place can be deleted, by a system administrator', async () => {
  const d = await w.place('Delta', 'DDD', 'satellite', a);
  const someone = await newPerson(d);
  const details = { name: 'Delta', dgroupWarningMonths: 3 };
  ok(await w.admin.send('PATCH', `/branches/${d}`, { ...details, code: 'dlt' }));
  const later = await newPerson(d);
  assert.ok(someone.churchId.startsWith('DDD-'));
  assert.ok(later.churchId.startsWith('DLT-'));
  assert.equal(ok(await w.admin.get(`/attendees/${someone.id}`)).churchId, someone.churchId);

  // A satellite administrator takes places under theirs out of use, but cannot move or delete them.
  ok(await adminA.client.send('PATCH', `/branches/${d}`, { ...details, isActive: false }));
  expectError(await adminA.client.send('PATCH', `/branches/${d}`, { ...details, parentId: b }), 'FORBIDDEN');
  expectError(
    await adminA.client.send('PATCH', `/branches/${a}`, {
      name: 'Alpha',
      dgroupWarningMonths: 3,
      isActive: false,
    }),
    'FORBIDDEN',
  );
  expectError(await adminA.client.post(`/branches/${d}/delete`), 'FORBIDDEN');
  expectError(await hubAdmin.client.post(`/branches/${d}/delete`), 'FORBIDDEN');

  // People keep it; an empty one goes, and its history moves up.
  expectError(await w.admin.post(`/branches/${d}/delete`), 'CONFLICT');
  const empty = await w.place('Echo', 'EEE', 'satellite', a);
  ok(await w.admin.post(`/branches/${empty}/delete`));
  const { rows } = await w.owner.query('SELECT 1 FROM branches WHERE id = $1', [empty]);
  assert.equal(rows.length, 0);
});

test('a person has one email: changing it on their record changes how they sign in, and back', async () => {
  const staff = await w.staff('Volunteer', { home: a });
  const q = (sql: string, params: unknown[]) => w.owner.query(sql, params).then((r) => r.rows);
  const [{ attendee_id: id }] = await q('SELECT attendee_id FROM users WHERE email = $1', [staff.email]);
  await q('UPDATE attendees SET email = $2 WHERE id = $1', [id, 'New.Address@example.test']);
  const [user] = await q('SELECT email FROM users WHERE attendee_id = $1', [id]);
  assert.equal(user.email, 'new.address@example.test');
  await q('UPDATE users SET email = $2 WHERE attendee_id = $1', [id, 'other@example.test']);
  const [record] = await q('SELECT email FROM attendees WHERE id = $1', [id]);
  assert.equal(record.email, 'other@example.test');
  // Clearing it on the record keeps the sign-in email there.
  await q('UPDATE attendees SET email = NULL WHERE id = $1', [id]);
  assert.equal((await q('SELECT email FROM attendees WHERE id = $1', [id]))[0].email, 'other@example.test');
});
