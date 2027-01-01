import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { ChurchEvent, EventSummary, PublicEvents } from '@church/api-contract';
import { type Client, createWorld, expectError, inHours, ok, person, type World } from './harness.js';

let w: World;
/** Two satellites under one hub, and one satellite outside it. */
let hub: string, a: string, b: string, far: string;
type Staff = Awaited<ReturnType<World['staff']>>;
let adminA: Staff, adminB: Staff, headA: Staff;
before(async () => {
  w = await createWorld();
  hub = await w.place('North hub', 'NH', 'hub');
  a = await w.place('Alabang', 'AL', 'satellite', hub);
  b = await w.place('Baguio', 'BG', 'satellite', hub);
  far = await w.place('Cebu', 'CB');
  adminA = await w.staff('Satellite Administrator', { home: a });
  adminB = await w.staff('Satellite Administrator', { home: b });
  headA = await w.staff('Ministry Head', { home: a });
});
after(() => w.close());

const names = async (by: Client, query = '') =>
  (ok(await by.get(`/events${query}`)).items as EventSummary[]).map((e) => e.name);
const event = async (by: Client, id: string): Promise<ChurchEvent> => ok(await by.get(`/events/${id}`));
const someone = async (branchId: string) => ok(await w.admin.post('/attendees', person({ branchId })));
const weekly = (name: string, branchId: string) => ({
  name,
  branchId,
  weeklyTimes: [{ weekday: 0, startTime: '09:00', endTime: '10:00' }],
});
const placed = (by: Client, place: string) => async (path: string) =>
  ok(await by.send('GET', path, undefined, { 'x-place': place }));

test('staff of one satellite cannot see or touch an event of another', async () => {
  const { id } = await w.event(adminB.client, { name: 'Only Baguio', branchId: b });
  const draft = await w.event(adminB.client, { name: 'Baguio draft', branchId: b }, false);
  const { id: service } = ok(await adminB.client.post('/recurring-events', weekly('Baguio service', b)));
  const guest = await someone(b);
  const { id: registration } = ok(
    await adminB.client.post(`/events/${id}/registrations`, { attendeeId: guest.id }),
  );
  ok(await adminB.client.post(`/events/${id}/check-ins`, { method: 'qr', credential: guest.token }));
  const { id: archive } = ok(await adminB.client.post(`/events/${id}/archives`));
  const [record] = ok(await adminB.client.get(`/events/${id}/attendance`));
  const full = await event(adminB.client, id);
  const sessionIds = [full.sessions[0]!.id];
  const volunteer = { attendeeId: headA.attendeeId, role: 'Usher', sessionIds };

  for (const { client } of [adminA, headA]) {
    for (const path of [
      '',
      '/registrations',
      '/attendance',
      '/dashboard',
      '/reports/attendance.csv',
      '/reports/volunteers.csv',
      '/archives',
      `/archives/${archive}`,
      '/volunteers',
      '/volunteer-needs',
      '/volunteer-requests',
      '/check-in-search?q=Test',
      '/check-in-requests',
    ])
      expectError(await client.get(`/events/${id}${path}`), 'NOT_FOUND');
    for (const [method, path, body] of [
      ['PATCH', '', full],
      ['POST', '/actions', { action: 'cancel' }],
      ['PUT', '/banner', { image: null }],
      ['POST', '/registrations', { attendeeId: headA.attendeeId }],
      ['POST', '/registrations', { attendeeId: headA.attendeeId, overrideReason: 'please' }],
      ['POST', `/registrations/${registration}/cancel`, {}],
      ['POST', '/check-ins', { method: 'qr', credential: guest.token }],
      ['POST', '/check-ins', { method: 'qr', credential: guest.token, overrideReason: 'please' }],
      ['POST', '/check-in-requests', { attendeeId: guest.id, reason: 'please' }],
      ['POST', '/volunteers', volunteer],
      ['POST', '/volunteers/remove', { attendeeId: guest.id, sessionId: sessionIds[0] }],
      ['PUT', '/volunteer-needs', { needs: [] }],
      ['POST', '/archives', {}],
    ] as const)
      expectError(await client.send(method, `/events/${id}${path}`, body), 'NOT_FOUND');
    expectError(await client.get(`/events/${draft.id}`), 'NOT_FOUND');
    expectError(await client.get(`/events/${service}`), 'NOT_FOUND');
    const seen = [...(await names(client)), ...(await names(client, '?when=past'))];
    assert.ok(!seen.some((n) => /Baguio/.test(n)), seen.join());
    const span = `from=${inHours(-24)}&to=${inHours(24 * 60)}`;
    for (const path of [`/event-calendar?${span}`, '/my/registrations', '/my/volunteering'])
      assert.doesNotMatch((await client.get(path)).text, /Baguio/);
  }
  expectError(
    await adminA.client.post(`/events/${id}/attendance/${record.id}/void`, { reason: 'x' }),
    'NOT_FOUND',
  );
  // An ID of another satellite's record does not work through an event of their own either.
  const own = await w.event(adminA.client, { branchId: a });
  for (const path of [`/archives/${archive}`])
    expectError(await adminA.client.get(`/events/${own.id}${path}`), 'NOT_FOUND');
  for (const path of [`/registrations/${registration}/cancel`, `/attendance/${record.id}/void`])
    expectError(await adminA.client.post(`/events/${own.id}${path}`, { reason: 'x' }), 'NOT_FOUND');
  expectError(await adminA.client.post(`/events/${own.id}/volunteers`, volunteer), 'NOT_FOUND');
  const needs = [{ role: 'Usher', needed: 1, sessionIds }];
  expectError(await adminA.client.send('PUT', `/events/${own.id}/volunteer-needs`, { needs }), 'NOT_FOUND');
});

test('events are made and moved only where someone may make events, in locations they may use', async () => {
  const room = async (branchId: string, name: string) =>
    ok(await w.admin.post('/locations', { name, isActive: true, seats: 5, branchId })).id;
  const [roomA, roomB, roomHub] = [
    await room(a, 'Hall A'),
    await room(b, 'Hall B'),
    await room(hub, 'Arena'),
  ];
  const refused = await adminA.client.post('/recurring-events', weekly('Sneaky', b));
  expectError(refused, 'VALIDATION_FAILED');
  assert.ok(refused.body.fields.branchId);
  const { id } = await w.event(adminA.client, { name: 'Ours', branchId: undefined, locationId: roomHub });
  const mine = await event(adminA.client, id);
  assert.deepEqual([mine.branchId, mine.branchKind, mine.capacity], [a, 'satellite', 5]);
  const save = (by: Client, changes: object) => by.send('PATCH', `/events/${id}`, { ...mine, ...changes });
  for (const branchId of [b, hub, w.church.id])
    expectError(await save(adminA.client, { branchId }), 'VALIDATION_FAILED');
  expectError(await save(adminA.client, { locationId: roomB }), 'NOT_FOUND');
  expectError(
    await adminA.client.post('/recurring-events', { ...weekly('Prayer', a), locationId: roomB }),
    'NOT_FOUND',
  );
  ok(await save(adminA.client, { locationId: roomA }));
  const hubAdmin = await w.staff('Hub Administrator', { home: a, at: hub });
  ok(await save(hubAdmin.client, { branchId: b, locationId: roomB, version: mine.version + 1 }));
  assert.equal((await event(adminB.client, id)).branchId, b);

  // Someone who works at another satellite than their own has to say which.
  const visitor = await w.staff('Satellite Administrator', { home: far, at: b });
  expectError(
    await visitor.client.post('/recurring-events', { ...weekly('X', b), branchId: undefined }),
    'VALIDATION_FAILED',
  );
});

test('hub and church events are for everyone under them, but only their own staff manage them', async () => {
  const north = await w.event(w.admin, { name: 'North night', branchId: hub, capacity: 3 });
  const church = await w.event(w.admin, { name: 'Church day', branchId: w.church.id });
  const hidden = await w.event(w.admin, { name: 'Hub draft', branchId: hub }, false);
  assert.deepEqual((await names(adminA.client)).filter((n) => /North|Church|Hub/.test(n)).sort(), [
    'Church day',
    'North night',
  ]);
  const outsider = await w.staff('Satellite Administrator', { home: far });
  assert.ok(!(await names(outsider.client)).includes('North night'));
  assert.ok((await names(outsider.client)).includes('Church day'));
  expectError(await outsider.client.get(`/events/${north.id}`), 'NOT_FOUND');
  expectError(await adminA.client.get(`/events/${hidden.id}`), 'NOT_FOUND');

  const seen = await event(adminA.client, north.id);
  assert.deepEqual([seen.assigned, seen.may, seen.managedBy], [false, ['registration.manage'], null]);
  for (const path of ['registrations', 'dashboard', 'volunteers', 'reports/attendance.csv'])
    expectError(await adminA.client.get(`/events/${north.id}/${path}`), 'NOT_FOUND');
  expectError(await adminA.client.post(`/events/${north.id}/actions`, { action: 'cancel' }), 'NOT_FOUND');

  // A satellite brings its own people, and nobody else's.
  const [ofA, ofB] = [await someone(a), await someone(b)];
  const bring = (by: Client, body: object) => by.post(`/events/${north.id}/registrations`, body);
  ok(await bring(adminA.client, { attendeeId: ofA.id }));
  expectError(await bring(adminA.client, { attendeeId: ofB.id }), 'FORBIDDEN');
  expectError(await bring(adminA.client, { credential: ofB.token }), 'FORBIDDEN');
  expectError(await bring(outsider.client, { attendeeId: ofA.id }), 'NOT_FOUND');
  ok(await bring(adminB.client, { attendeeId: ofB.id }));
  ok(await bring(adminA.client, { attendeeId: adminA.attendeeId }));
  const late = await someone(a);
  expectError(await bring(adminA.client, { attendeeId: late.id }), 'EVENT_FULL');
  expectError(await bring(adminA.client, { attendeeId: late.id, overrideReason: 'please' }), 'FORBIDDEN');
  const hubAdmin = await w.staff('Hub Administrator', { home: far, at: hub });
  ok(await bring(hubAdmin.client, { attendeeId: late.id, overrideReason: 'Speaker' }));

  ok(await hubAdmin.client.post(`/events/${north.id}/check-ins`, { method: 'qr', credential: ofB.token }));
  const totals = ok(await hubAdmin.client.get(`/events/${north.id}/dashboard`));
  assert.deepEqual(totals.satellites, [
    { name: 'Alabang', registered: 3, attended: 0 },
    { name: 'Baguio', registered: 1, attended: 1 },
  ]);

  // A saved report names the satellites, and still forgets someone who is erased.
  const { id: archive } = ok(await hubAdmin.client.post(`/events/${north.id}/archives`));
  const report = async () => (await hubAdmin.client.get(`/events/${north.id}/archives/${archive}`)).text;
  const before = await report();
  assert.match(before, /First name,Sex,First time,Satellite,Session/);
  const last = ofB.displayName.split(' ')[1];
  assert.match(before, new RegExp(`${ofB.churchId},${last},Test\\d+,[^,]*,[^,]*,Baguio,`));
  ok(await w.admin.post(`/attendees/${ofB.id}/erase`, { churchId: ofB.churchId, reason: 'Asked' }));
  const cleaned = await report();
  assert.match(
    cleaned,
    new RegExp(`\n${ofB.churchId},person,Removed,,[^,]*,Baguio,.*,Yes,.*,Yes,.*,qr,\r\n`),
  );
  assert.ok(!cleaned.includes(`${last},`));
  assert.equal(cleaned.split('\r\n').length, before.split('\r\n').length);
  void church;
});

test('choosing a place narrows the lists, and never adds a place', async () => {
  await w.event(w.admin, { name: 'At Alabang', branchId: a });
  await w.event(w.admin, { name: 'At Cebu', branchId: far });
  await w.event(w.admin, { name: 'At the hub', branchId: hub });
  const list = async (by: Client, place: string) =>
    ((await placed(by, place)('/events')).items as EventSummary[]).map((e) => e.name);
  const atA = await list(w.admin, a);
  assert.ok(atA.includes('At Alabang') && atA.includes('At the hub') && !atA.includes('At Cebu'));
  const nosy = await adminA.client.send('GET', '/events', undefined, { 'x-place': far });
  expectError(nosy, 'FORBIDDEN');
  const span = `/event-calendar?from=${inHours(-1)}&to=${inHours(48)}`;
  const calendar = JSON.stringify(await placed(w.admin, far)(span));
  assert.match(calendar, /At Cebu/);
  assert.doesNotMatch(calendar, /At Alabang/);
});

test('the list of events has pages, a search, and only the events one manages', async () => {
  for (let i = 0; i < 53; i++) await w.event(headA.client, { name: `Bulk ${i}`, branchId: a }, false);
  const first = ok(await headA.client.get('/events?q=bulk&scope=mine'));
  assert.equal(first.items.length, 50);
  assert.ok(first.items.every((e: EventSummary) => e.assigned && e.sessionCount === 1));
  const rest = ok(await headA.client.get(`/events?q=bulk&scope=mine&cursor=${first.nextCursor}`));
  assert.equal(rest.nextCursor, null);
  const all = [...first.items, ...rest.items].map((e: EventSummary) => e.id);
  assert.equal(new Set(all).size, 53);
  assert.deepEqual(await names(headA.client, '?q=night&scope=mine'), []);
  const other = await w.staff('Ministry Head', { home: a });
  assert.deepEqual(await names(other.client, '?q=bulk'), [], 'drafts of someone else stay private');
  assert.equal((await names(adminA.client, '?q=bulk')).length, 50);
});

test('a volunteer on registration or check-in duty can do that work until the day after', async () => {
  const { id } = await w.event(adminA.client, { name: 'Duty night', branchId: a });
  const other = await w.event(adminA.client, { branchId: a });
  const [session] = (await event(adminA.client, id)).sessions;
  const [door, desk, usher] = await Promise.all([1, 2, 3].map(() => w.staff('Volunteer', { home: a })));
  const give = (by: Client, who: Staff, role: string) =>
    by.post(`/events/${id}/volunteers`, { attendeeId: who.attendeeId, role, sessionIds: [session!.id] });
  expectError(await door!.client.get('/events'), 'FORBIDDEN');
  ok(await give(adminA.client, door!, 'Check-in'));
  ok(await give(adminA.client, desk!, 'registration'));
  ok(await give(adminA.client, usher!, 'Usher'));
  assert.ok((await names(door!.client)).includes('Duty night'));
  assert.deepEqual((await event(door!.client, id)).may.sort(), ['checkin.perform', 'event.read']);

  const [guest, member] = [await someone(b), await someone(a)];
  ok(await desk!.client.post(`/events/${id}/registrations`, { credential: guest.token }));
  ok(await desk!.client.post(`/events/${id}/registrations`, { credential: member.churchId }));
  expectError(await door!.client.post(`/events/${id}/registrations`, { attendeeId: guest.id }), 'FORBIDDEN');
  const search = `/events/${id}/check-in-search?q=${guest.displayName.split(' ')[0]}`;
  // Check-in duty scans cards only; registration duty may also find people by name.
  expectError(await door!.client.get(search), 'FORBIDDEN');
  expectError(
    await door!.client.post(`/events/${id}/check-ins`, { method: 'manual', attendeeId: guest.id }),
    'FORBIDDEN',
  );
  assert.equal(ok(await desk!.client.get(search))[0].attendeeId, guest.id);
  ok(await door!.client.post(`/events/${id}/check-ins`, { method: 'qr', credential: guest.token }));
  ok(await desk!.client.post(`/events/${id}/check-ins`, { method: 'manual', attendeeId: member.id }));
  for (const { client } of [door!, desk!]) {
    expectError(await client.get(`/events/${other.id}/check-in-search?q=Test`), 'FORBIDDEN');
    expectError(await client.get(`/events/${id}/volunteers`), 'FORBIDDEN');
    expectError(await client.post(`/events/${id}/actions`, { action: 'cancel' }), 'FORBIDDEN');
    const stranger = { method: 'manual', attendeeId: usher!.attendeeId, overrideReason: 'please' };
    expectError(await client.post(`/events/${id}/check-ins`, stranger), 'FORBIDDEN');
  }
  expectError(await usher!.client.get(search), 'FORBIDDEN');

  const ended = (hours: number) =>
    w.owner.query(
      `UPDATE event_sessions SET starts_at = now() - make_interval(hours => $2), ends_at = now() - make_interval(hours => $2 - 1) WHERE id = $1`,
      [session!.id, hours],
    );
  await ended(20);
  ok(await desk!.client.get(search));
  await ended(30);
  expectError(await desk!.client.get(search), 'FORBIDDEN');
  expectError(await door!.client.get(`/events/${id}`), 'FORBIDDEN');
});

test('nobody hands out duty they do not hold themselves', async () => {
  const { id } = await w.event(adminA.client, { branchId: a });
  const [session] = (await event(adminA.client, id)).sessions;
  const coordinator = await w.staff('Volunteer Coordinator', { home: a });
  const assign = (role: string) =>
    coordinator.client.post(`/events/${id}/volunteers`, {
      attendeeId: coordinator.attendeeId,
      role,
      sessionIds: [session!.id],
    });
  // The dotted capital İ is an i for the database.
  for (const role of ['Check-in', 'REGISTRATION', 'REG\u0130STRATION'])
    expectError(await assign(role), 'FORBIDDEN');
  ok(await assign('Usher'));
  const north = await w.event(w.admin, { name: 'Hub duty', branchId: hub });
  const [hubSession] = (await event(w.admin, north.id)).sessions;
  const needs = [{ role: 'Check-in', needed: 2 }];
  ok(await w.admin.send('PUT', `/events/${north.id}/volunteer-needs`, { needs }));
  const slot = { sessionId: hubSession!.id, role: 'Check-in' };
  const { id: request } = ok(await coordinator.client.post('/my/volunteering', slot));
  const hubCoordinator = await w.staff('Volunteer Coordinator', { home: a, at: hub });
  const decide = (by: Client) =>
    by.post(`/events/${north.id}/volunteer-requests/${request}/decision`, { approve: true });
  expectError(await decide(coordinator.client), 'NOT_FOUND');
  expectError(await decide(hubCoordinator.client), 'FORBIDDEN');
  ok(await decide(w.admin));
  // Check-in duty scans only: finding people by name is for a Check-in lead.
  expectError(await coordinator.client.get(`/events/${north.id}/check-in-search?q=Test`), 'FORBIDDEN');
});

test('people from another satellite serve when they ask, or when someone may choose from elsewhere', async () => {
  const { id } = await w.event(adminA.client, { name: 'Alabang concert', branchId: a });
  const [session] = (await event(adminA.client, id)).sessions;
  const guest = await w.staff('Volunteer', { home: b });
  const assign = (by: Client, attendeeId: string, role = 'Usher') =>
    by.post(`/events/${id}/volunteers`, { attendeeId, role, sessionIds: [session!.id] });
  // Only someone who may choose from elsewhere, such as a satellite administrator, assigns them without asking.
  expectError(
    await assign((await w.staff('Volunteer Coordinator', { home: a })).client, guest.attendeeId),
    'FORBIDDEN',
  );
  const needs = [
    { role: 'Parking', needed: 1 },
    { role: 'Usher', needed: 1 },
  ];
  ok(await adminA.client.send('PUT', `/events/${id}/volunteer-needs`, { needs }));
  const open = async (query: string) =>
    ok(await guest.client.get(`/my/volunteering${query}`))
      .open.filter((s: { eventId: string }) => s.eventId === id)
      .map((s: { role: string }) => s.role);
  assert.deepEqual(await open(''), []);
  assert.deepEqual(await open(`?elsewhere=${a}`), ['Parking'], 'Usher is for people who do that role');
  const {
    rows: [ushers],
  } = await w.owner.query(`SELECT id FROM ministries WHERE name = 'Ushers' AND branch_id = $1`, [b]);
  await w.owner.query(`INSERT INTO ministry_members VALUES ($1, $2, '{Usher}')`, [
    ushers.id,
    guest.attendeeId,
  ]);
  assert.deepEqual(await open(`?elsewhere=${a}`), ['Parking', 'Usher']);
  const { id: request } = ok(
    await guest.client.post('/my/volunteering', { sessionId: session!.id, role: 'Usher' }),
  );
  ok(await adminA.client.post(`/events/${id}/volunteer-requests/${request}/decision`, { approve: true }));
  ok(await assign(adminA.client, guest.attendeeId, 'Greeter'));
  const mine = ok(await guest.client.get('/my/volunteering'));
  assert.deepEqual(
    mine.assignments.map((s: { eventName: string; role: string }) => [s.eventName, s.role]),
    [['Alabang concert', 'Greeter']],
  );
  assert.ok(mine.events.some((e: { id: string }) => e.id === id));
  const hubAdmin = await w.staff('Hub Administrator', { home: a, at: hub });
  ok(await assign(hubAdmin.client, (await someone(far)).id));

  // The same account also joins an event of another satellite.
  const events = async (query: string) =>
    ok(await guest.client.get(`/my/registrations${query}`)).events.map((e: { id: string }) => e.id);
  assert.ok(!(await events('')).includes(id));
  assert.ok((await events(`?elsewhere=${a}`)).includes(id));
  ok(await guest.client.post('/my/registrations', { eventId: id, attendeeIds: [guest.attendeeId] }));
  assert.ok((await events('')).includes(id));
  expectError(await guest.client.get('/my/registrations?elsewhere=x'), 'NOT_FOUND');
});

test('a need for one date replaces the need for every date', async () => {
  const { id } = ok(await adminA.client.post('/recurring-events', weekly('Sundays', a)));
  const [first, second, third] = (await event(adminA.client, id)).sessions;
  const needs = [
    { role: 'Host', needed: 2, sessionIds: [] },
    { role: 'Host', needed: 5, sessionIds: [second!.id] },
    { role: 'Bongos', needed: 1, sessionIds: [first!.id, third!.id] },
  ];
  const save = (list: object[]) =>
    adminA.client.send('PUT', `/events/${id}/volunteer-needs`, { needs: list });
  expectError(await save([...needs, { role: 'host', needed: 1 }]), 'VALIDATION_FAILED');
  expectError(
    await save([...needs, { role: 'bongos', needed: 1, sessionIds: [first!.id] }]),
    'VALIDATION_FAILED',
  );
  ok(await save(needs));
  assert.deepEqual(ok(await adminA.client.get(`/events/${id}/volunteer-needs`)), [
    needs[2],
    needs[0],
    needs[1],
  ]);
  const v = await w.staff('Volunteer', { home: a });
  const open = ok(await v.client.get('/my/volunteering')).open.filter(
    (s: { eventId: string }) => s.eventId === id,
  );
  const at = (sessionId: string) =>
    open
      .filter((s: { sessionId: string }) => s.sessionId === sessionId)
      .map((s: { role: string; left: number }) => `${s.role} ${s.left}`);
  assert.deepEqual(at(first!.id), ['Bongos 1', 'Host 2']);
  assert.deepEqual(at(second!.id), ['Host 5']);
  assert.deepEqual(at(third!.id), ['Bongos 1', 'Host 2']);
  expectError(
    await v.client.post('/my/volunteering', { sessionId: second!.id, role: 'Bongos' }),
    'NOT_FOUND',
  );
});

test('volunteers who stay away from their D-group are marked', async () => {
  const { id } = await w.event(adminA.client, { branchId: a });
  const [session] = (await event(adminA.client, id)).sessions;
  const [regular, late, never] = [await someone(a), await someone(a), await someone(a)];
  for (const { id: attendeeId } of [regular, late, never])
    ok(
      await adminA.client.post(`/events/${id}/volunteers`, {
        attendeeId,
        role: 'Usher',
        sessionIds: [session!.id],
      }),
    );
  await w.owner.query(
    `WITH g AS (INSERT INTO dgroups (id, name, branch_id) VALUES (gen_random_uuid(), 'Reach', $3) RETURNING id),
       m AS (INSERT INTO dgroup_meetings (id, dgroup_id, met_at, topic)
             SELECT gen_random_uuid(), g.id, now() - n * interval '1 month', 'Grace' FROM g, unnest(ARRAY[1, 4]) n RETURNING id, met_at)
     INSERT INTO dgroup_meeting_people SELECT id, CASE WHEN met_at > now() - interval '2 months' THEN $1::uuid ELSE $2::uuid END FROM m`,
    [regular.id, late.id, a],
  );
  const list = ok(await adminA.client.get(`/events/${id}/volunteers`));
  const of = (who: { id: string }) => {
    const { lastDgroupAt, dgroupLate } = list.find((v: { attendeeId: string }) => v.attendeeId === who.id);
    return [!!lastDgroupAt, dgroupLate];
  };
  assert.deepEqual(
    [of(regular), of(late), of(never)],
    [
      [true, false],
      [true, true],
      [false, true],
    ],
  );
});

test('the public pages show each satellite its own, and new people get the right one', async () => {
  const one = await w.event(w.admin, { name: 'Public Cebu', branchId: far });
  await w.event(w.admin, { name: 'Public Baguio', branchId: b });
  await w.event(w.admin, { name: 'Secret', branchId: far }, false);
  const whole = await w.event(w.admin, {
    name: 'Everyone',
    branchId: w.church.id,
    sessions: [{ startsAt: inHours(500), endsAt: inHours(502) }],
  });
  ok(await w.admin.post('/recurring-events', weekly('Cebu service', far)));
  ok(await w.admin.post('/recurring-events', weekly('Church prayer', w.church.id)));
  const load = async (query: string): Promise<PublicEvents> =>
    ok(await w.anon().get(`/public/events${query}`));
  const cebu = await load(`?satellite=${far}`);
  const shown = cebu.events.map((e) => e.name);
  assert.ok(shown.includes('Public Cebu') && shown.includes('Everyone'));
  assert.ok(!shown.includes('Public Baguio') && !shown.includes('Secret') && !shown.includes('North night'));
  assert.deepEqual(
    cebu.weekly.map((x) => x.name),
    ['Cebu service', 'Church prayer'],
  );

  const pages: PublicEvents[] = [await load('')];
  while (pages.at(-1)!.nextCursor) pages.push(await load(`?cursor=${pages.at(-1)!.nextCursor}`));
  assert.deepEqual(
    pages[0]!.weekly.map((x) => x.name),
    ['Church prayer'],
  );
  const all = pages.flatMap((p) => p.events);
  assert.equal(new Set(all.map((e) => e.eventCode)).size, all.length);
  assert.ok(all.some((e) => e.name === 'Public Baguio') && !all.some((e) => e.name === 'Secret'));
  const kinds = all.map((e) => e.branchKind === 'church');
  assert.equal(kinds.lastIndexOf(true) + 1, kinds.filter(Boolean).length, 'whole-church events first');

  const satellites = ok(await w.anon().get('/public/satellites')).map((s: { name: string }) => s.name);
  assert.deepEqual(satellites, ['Alabang', 'Baguio', 'Cebu', w.main.name]);

  const join = (code: string, body: object) =>
    w.anon().post(`/public/events/${code}/registrations/new`, person(body as Record<string, unknown>));
  assert.match(ok(await join(one.code, {})).issued.churchId, /^CB-/);
  assert.match(ok(await join(one.code, { branchId: a })).issued.churchId, /^AL-/);
  for (const branchId of [undefined, hub, w.church.id]) {
    const refused = await join(whole.code, { branchId });
    expectError(refused, 'VALIDATION_FAILED');
    assert.equal(refused.body.fields.branchId, 'Choose your satellite');
  }
  assert.match(ok(await join(whole.code, { branchId: b })).issued.churchId, /^BG-/);
});
