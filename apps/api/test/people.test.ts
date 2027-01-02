import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import {
  type Client,
  createWorld,
  expectError,
  inHours,
  ok,
  person,
  type Reply,
  type World,
} from './harness.js';
import { linkAccounts } from '../src/lib/account-record.js';

let w: World;
before(async () => {
  w = await createWorld();
  // The older tests use roles that belong to no ministry, which anyone may ask for.
  await w.owner.query('DELETE FROM ministries');
});
after(() => w.close());

const newPerson = async (changes = {}) => ok(await w.admin.post('/attendees', person(changes)));
const profile = async (id: string) => ok(await w.admin.get(`/attendees/${id}`));
const newGroup = async (leaderId: string, name = 'Group'): Promise<string> =>
  ok(await w.admin.post('/dgroups', { name, meeting: 'Fridays', leaderId })).id;
const cardOf = async (id: string) => ok(await w.admin.post(`/attendees/${id}/card`)).token as string;
const add = async (by: Client, group: string, attendeeId: string, move?: boolean) =>
  by.post(`/dgroups/${group}/members`, { attendeeId, credential: await cardOf(attendeeId), move });
const patchUser = (by: Client, id: string, body: object) => by.send('PATCH', `/users/${id}`, body);
const account = async (id: string) =>
  ok(await w.admin.get('/users')).find((u: { id: string }) => u.id === id);

test('a staff account belongs to one church record and takes its name from it', async () => {
  const p = await newPerson({ firstName: 'Ana', lastName: 'Reyes' });
  const body = { email: 'ana@example.test', attendeeId: p.id, roles: [] };
  expectError(await w.admin.post('/users', { ...body, attendeeId: randomUUID() }), 'ID_NOT_FOUND');
  const { id } = ok(await w.admin.post('/users', body));
  expectError(await w.admin.post('/users', { ...body, email: 'b@example.test' }), 'PERSON_HAS_ACCOUNT');
  const user = await account(id);
  assert.deepEqual([user.fullName, user.attendeeId, user.churchId], ['Ana Reyes', p.id, p.churchId]);
  assert.deepEqual((await profile(p.id)).staffRoles, []);

  const record = await profile(p.id);
  ok(await w.admin.send('PATCH', `/attendees/${p.id}`, { ...record, lastName: 'Santos' }));
  assert.equal((await account(id)).fullName, 'Ana Santos');

  const erase = { churchId: p.churchId, reason: 'Asked' };

  expectError(await patchUser(w.admin, id, { attendeeId: null }), 'VALIDATION_FAILED');
  const other = await newPerson({ firstName: 'Ben', lastName: 'Cruz' });
  ok(await patchUser(w.admin, id, { attendeeId: other.id }));
  assert.equal((await account(id)).fullName, 'Ben Cruz');
  assert.equal((await profile(p.id)).staffRoles, null);
  ok(await w.admin.post(`/attendees/${p.id}/erase`, erase));
  expectError(await patchUser(w.admin, id, { attendeeId: p.id }), 'ID_NOT_FOUND');
});

test('deleting someone also ends and clears their account', async () => {
  const s = await w.staff('Volunteer');
  const p = await newPerson({ firstName: 'Zenaida', lastName: 'Quimpo' });
  ok(await patchUser(w.admin, s.id, { attendeeId: p.id }));
  const { email } = await account(s.id);
  const group = await newGroup(p.id, "Zenaida's group");
  const erase = { churchId: p.churchId, reason: 'Asked' };
  ok(await w.admin.post(`/attendees/${p.id}/erase`, erase));
  expectError(await s.client.get('/auth/me'), 'UNAUTHENTICATED');
  assert.equal((await account(s.id)).fullName, 'Removed person');
  assert.equal(ok(await w.admin.get(`/dgroups/${group}`)).name, 'D-group without a leader');
  const { rows } = await w.owner.query(
    `SELECT (SELECT string_agg(u::text, '') FROM users u) || (SELECT string_agg(a::text, '') FROM audit_logs a) AS everything`,
  );
  assert.ok(!rows[0].everything.includes(email));
  assert.doesNotMatch(rows[0].everything, /Zenaida|Quimpo/);
});

test('nobody deletes themselves, or an account they could not manage', async () => {
  const mine = await account(ok(await w.admin.get('/auth/me')).id);
  const erase = (by: Client, p: { attendeeId: string; churchId: string }) =>
    by.post(`/attendees/${p.attendeeId}/erase`, { churchId: p.churchId, reason: 'Asked' });
  expectError(await erase(w.admin, mine), 'CONFLICT');
  const { id: role } = ok(
    await w.admin.post('/roles', {
      name: 'Deletes people',
      permissions: ['attendee.erase', 'attendee.read'],
    }),
  );
  const s = await w.staff('Volunteer');
  ok(await patchUser(w.admin, s.id, { roles: [{ roleId: role, branchId: w.main.id }] }));
  expectError(await erase(s.client, mine), 'FORBIDDEN');
  const merge = (id: string, duplicateId: string) => s.client.post(`/attendees/${id}/merge`, { duplicateId });
  const plain = await newPerson();
  expectError(await merge(plain.id, mine.attendeeId), 'FORBIDDEN');
  expectError(await merge(s.attendeeId, mine.attendeeId), 'FORBIDDEN');
});

test('merging a duplicate moves everything to the person kept, once', async () => {
  const merge = (id: string, duplicateId: string) => w.admin.post(`/attendees/${id}/merge`, { duplicateId });
  const [kept, extra] = [await w.staff('Volunteer'), await w.staff('Volunteer')];
  const [a, b] = [kept.attendeeId, extra.attendeeId];
  const both = await w.event(w.admin);
  const only = await w.event(w.admin);
  const register = (event: string, attendeeId: string) =>
    w.owner.query(
      `INSERT INTO event_registrations (id, event_id, attendee_id, channel) VALUES (gen_random_uuid(), $1, $2, 'assisted') RETURNING id`,
      [event, attendeeId],
    );
  const attend = (event: string, attendeeId: string, registration: string) =>
    w.owner.query(
      `INSERT INTO attendance_records (id, event_id, session_id, attendee_id, event_registration_id, method)
       SELECT gen_random_uuid(), $1, id, $2, $3, 'qr' FROM event_sessions WHERE event_id = $1`,
      [event, attendeeId, registration],
    );
  for (const [event, who] of [
    [both.id, a],
    [both.id, b],
    [only.id, b],
  ] as const)
    await attend(event, who, (await register(event, who)).rows[0].id);
  const group = await newGroup(b, 'Merged group');
  const { id: team } = ok(
    await w.admin.post('/ministries', { branchId: w.main.id, name: 'Greeters', roles: ['Greet', 'Seat'] }),
  );
  const member = (attendeeId: string, role: string, isHead: boolean) =>
    w.admin.send('PUT', `/ministries/${team}/members`, { attendeeId, roles: [role], isHead });
  ok(await member(a, 'Greet', false));
  ok(await member(b, 'Seat', true));
  const card = ok(await w.admin.post(`/attendees/${b}/qr/rotate`));

  // The kept person may not end up below themselves in the D-group tree.
  ok(await w.admin.post(`/dgroups/${group}/members`, { attendeeId: a }));
  expectError(await merge(a, b), 'CONFLICT');
  ok(await w.admin.post(`/dgroups/${group}/members/remove`, { attendeeId: a }));
  expectError(await merge(a, a), 'CONFLICT');
  assert.equal((await profile(b)).status, 'active', 'a refused merge changes nothing');

  ok(await merge(a, b));
  const p = await profile(a);
  assert.deepEqual(
    p.history
      .map((h: { eventId: string; checkedInAt: string | null }) => [h.eventId, !!h.checkedInAt])
      .sort(),
    [
      [both.id, true],
      [only.id, true],
    ].sort(),
  );
  const { rows } = await w.owner.query(
    `SELECT (SELECT count(*)::int FROM attendance_records WHERE event_id = $1 AND status = 'valid') AS here,
       (SELECT count(*)::int FROM event_registrations WHERE event_id = $1 AND status = 'registered') AS registered,
       (SELECT merged_into_id FROM attendees WHERE id = $2) AS into`,
    [both.id, b],
  );
  assert.deepEqual(rows[0], { here: 1, registered: 1, into: a });
  assert.deepEqual([...p.ministries[0].roles].sort(), ['Greet', 'Seat']);
  assert.equal(p.ministries[0].isHead, true);
  assert.equal(p.leads[0].id, group);
  ok(await w.anon().post('/public/digital-id', { token: card.token }));
  ok(await kept.client.get('/auth/me'));
  expectError(await extra.client.get('/auth/me'), 'UNAUTHENTICATED');
  expectError(await merge(a, b), 'NOT_FOUND');
});

test('merging keeps the only sign-in and fills in what was missing', async () => {
  const s = await w.staff('Volunteer');
  const real = await newPerson({ firstName: 'Real', lastName: 'Person' });
  ok(await w.admin.post(`/attendees/${real.id}/merge`, { duplicateId: s.attendeeId }));
  ok(await s.client.get('/auth/me'));
  const mine = await account(s.id);
  assert.deepEqual([mine.attendeeId, mine.fullName], [real.id, 'Real Person']);

  await w.owner.query('UPDATE attendees SET birth_date = NULL, phone = NULL WHERE id = $1', [real.id]);
  const other = await newPerson({ birthDate: '1991-06-07' });
  ok(await w.admin.post(`/attendees/${real.id}/merge`, { duplicateId: other.id }));
  assert.equal((await profile(real.id)).birthDate, '1991-06-07');
});

test('someone who cannot see every D-group cannot re-link their own account', async () => {
  const { id: roleId } = ok(
    await w.admin.post('/roles', {
      name: 'Accounts and D-groups',
      permissions: ['user.manage'],
    }),
  );
  const s = await w.staff('Check-in Personnel');
  ok(await patchUser(w.admin, s.id, { roles: [{ roleId, branchId: w.main.id }] }));
  const leader = await newPerson();
  expectError(await patchUser(s.client, s.id, { attendeeId: leader.id }), 'FORBIDDEN');
  ok(await patchUser(s.client, s.id, { attendeeId: s.attendeeId }));
  const adminId = ok(await w.admin.get('/auth/me')).id;
  const own = (await account(adminId)).attendeeId;
  ok(await patchUser(w.admin, adminId, { attendeeId: leader.id }));
  ok(await patchUser(w.admin, adminId, { attendeeId: own }));
});

test('volunteers are assigned per session, with one role each', async () => {
  const minister = await w.staff('Ministry Head');
  const { id } = await w.event(minister.client, {
    sessions: [
      { name: 'Morning', startsAt: inHours(3), endsAt: inHours(4) },
      { name: 'Evening', startsAt: inHours(5), endsAt: inHours(6) },
    ],
  });
  const elsewhere = await w.event(w.admin);
  const [morning, evening] = ok(await w.admin.get(`/events/${id}`)).sessions;
  const [foreign] = ok(await w.admin.get(`/events/${elsewhere.id}`)).sessions;
  const p = await newPerson();
  const path = `/events/${id}/volunteers`;
  const assign = (sessionIds: string[], role = 'Usher', attendeeId = p.id) =>
    minister.client.post(path, { attendeeId, role, sessionIds });

  expectError(await assign([morning.id, foreign.id]), 'NOT_FOUND');
  assert.equal(ok(await minister.client.get(path)).length, 0);
  expectError(await assign([morning.id], 'Usher', randomUUID()), 'ID_NOT_FOUND');
  ok(await assign([morning.id, evening.id, evening.id]));
  ok(await assign([evening.id], 'Worship'));
  const list = ok(await minister.client.get(path));
  assert.deepEqual(
    list.map((v: { sessionId: string; role: string }) => [v.sessionId, v.role]),
    [
      [morning.id, 'Usher'],
      [evening.id, 'Worship'],
    ],
  );
  assert.deepEqual(Object.keys(list[0]).sort(), [
    'answer',
    'attendeeId',
    'checkedIn',
    'churchId',
    'dgroupLate',
    'displayName',
    'hasAccount',
    'lastDgroupAt',
    'otherSatellite',
    'role',
    'sessionId',
    'weeksInARow',
  ]);
  assert.equal((await profile(p.id)).volunteering.length, 2);

  ok(await minister.client.post(`${path}/remove`, { attendeeId: p.id, sessionId: morning.id }));
  expectError(
    await minister.client.post(`${path}/remove`, { attendeeId: p.id, sessionId: morning.id }),
    'NOT_FOUND',
  );
  const stranger = await w.staff('Ministry Head');
  expectError(await stranger.client.get(path), 'FORBIDDEN');
  ok(await minister.client.post(`/events/${id}/actions`, { action: 'cancel' }));
  expectError(await assign([morning.id]), 'INVALID_TRANSITION');
  assert.equal((await profile(p.id)).volunteering.length, 0);
});

test('D-groups form a tree that leaders see from their own place down', async () => {
  const top = await w.staff('Volunteer');
  const mid = await w.staff('Volunteer');
  const [below, member, sideLeader] = [await newPerson(), await newPerson(), await newPerson()];
  const a = await newGroup(top.attendeeId, 'A');
  const a2 = await newGroup(top.attendeeId, 'A2');
  const b = await newGroup(mid.attendeeId, 'B');
  const c = await newGroup(below.id, 'C');
  const side = await newGroup(sideLeader.id, 'Side');
  ok(await add(w.admin, a, mid.attendeeId));
  ok(await add(w.admin, a, sideLeader.id));
  ok(await add(w.admin, b, below.id));
  ok(await add(top.client, a2, (await newPerson()).id));
  ok(await add(w.admin, c, member.id));

  const tree = async (by: Client) =>
    Object.fromEntries(
      ok(await by.get('/dgroups')).map((g: { id: string; parentId: string; canEdit: boolean }) => [
        g.id,
        [g.parentId, g.canEdit],
      ]),
    );
  assert.deepEqual(await tree(top.client), {
    [a]: [null, true],
    [a2]: [null, true],
    [b]: [a, false],
    [c]: [b, false],
    [side]: [a, false],
  });
  assert.deepEqual(await tree(mid.client), { [b]: [null, true], [c]: [b, false] });
  expectError(await mid.client.get(`/dgroups/${side}`), 'NOT_FOUND');
  expectError(await mid.client.get(`/dgroups/${a}`), 'NOT_FOUND');
  expectError(await add(mid.client, side, member.id), 'NOT_FOUND');
  expectError(await add(mid.client, c, (await newPerson()).id), 'FORBIDDEN');
  expectError(await mid.client.post(`/dgroups/${c}/members/remove`, { attendeeId: member.id }), 'FORBIDDEN');
  const seen = await mid.client.get(`/dgroups/${c}`);
  assert.deepEqual(Object.keys(ok(seen).members[0]).sort(), [
    'attendeeId',
    'churchId',
    'firstName',
    'isMinor',
    'joinedAt',
    'lastName',
  ]);
  assert.doesNotMatch(seen.text, /0917|phone|email|birth/i);

  // One D-group each. A leader moves people only between groups they lead themselves.
  expectError(await add(top.client, a, mid.attendeeId, true), 'ALREADY_IN_DGROUP');
  expectError(await add(top.client, a2, mid.attendeeId), 'ALREADY_IN_DGROUP');
  ok(await add(top.client, a2, mid.attendeeId, true));
  assert.deepEqual((await tree(top.client))[b], [a2, false]);
  expectError(await add(top.client, a, below.id, true), 'ALREADY_IN_DGROUP');

  // Adding the leader of another tree would show everyone below them.
  const stranger = await newPerson();
  await newGroup(stranger.id, 'Elsewhere');
  expectError(await add(top.client, a, stranger.id), 'FORBIDDEN');

  // Nobody may end up below themselves.
  expectError(await add(w.admin, a, top.attendeeId), 'DGROUP_LOOP');
  expectError(await add(w.admin, c, top.attendeeId), 'DGROUP_LOOP');
  const rename = (id: string, leaderId: string) =>
    w.admin.send('PATCH', `/dgroups/${id}`, { name: 'New', meeting: null, leaderId });
  expectError(await rename(a2, member.id), 'DGROUP_LOOP');
  expectError(await rename(a2, mid.attendeeId), 'DGROUP_LOOP');
  expectError(await rename(a2, randomUUID()), 'ID_NOT_FOUND');
  ok(await rename(a2, sideLeader.id));

  const about = await profile(below.id);
  assert.deepEqual(about.dgroup, { id: b, name: 'B' });
  assert.deepEqual(about.leads, [{ id: c, name: 'C' }]);

  // An account that moves to another record leads what that person leads.
  ok(await patchUser(w.admin, mid.id, { attendeeId: (await newPerson()).id }));
  assert.deepEqual(await tree(mid.client), {});
  expectError(await mid.client.get(`/dgroups/${b}`), 'NOT_FOUND');

  ok(await w.admin.post(`/dgroups/${c}/delete`));
  expectError(await w.admin.get(`/dgroups/${c}`), 'NOT_FOUND');
  assert.equal((await profile(member.id)).dgroup, null);
  const { rows } = await w.owner.query(
    `SELECT before_json FROM audit_logs WHERE action = 'dgroup.deleted' AND entity_id = $1`,
    [c],
  );
  assert.deepEqual(rows[0].before_json.memberIds, [member.id]);
});

test('two opposite moves at the same moment never make a loop', async () => {
  for (let i = 0; i < 10; i++) {
    const [x, y] = [await newPerson(), await newPerson()];
    const [gx, gy] = [await newGroup(x.id), await newGroup(y.id)];
    const replies = await Promise.all([add(w.admin, gx, y.id), add(w.admin, gy, x.id)]);
    assert.deepEqual(replies.map((r) => r.body.code ?? 'ok').sort(), ['DGROUP_LOOP', 'ok']);
  }
});

test('erasing someone takes them off volunteer lists and out of D-groups', async () => {
  const p = await newPerson();
  const { id } = await w.event(w.admin);
  const [session] = ok(await w.admin.get(`/events/${id}`)).sessions;
  ok(
    await w.admin.post(`/events/${id}/volunteers`, {
      attendeeId: p.id,
      role: 'Usher',
      sessionIds: [session.id],
    }),
  );
  const parent = await newGroup((await newPerson()).id);
  const led = await newGroup(p.id);
  ok(await add(w.admin, parent, p.id));
  const volunteers = async () => ok(await w.admin.get(`/events/${id}`)).volunteerCount;
  assert.equal(await volunteers(), 1);
  ok(await w.admin.post(`/attendees/${p.id}/erase`, { churchId: p.churchId, reason: 'Asked' }));
  assert.equal(ok(await w.admin.get(`/events/${id}/volunteers`)).length, 0);
  assert.equal(await volunteers(), 0);
  assert.equal(ok(await w.admin.get(`/dgroups/${parent}`)).memberCount, 0);
  const orphan = ok(await w.admin.get(`/dgroups/${led}`));
  assert.deepEqual([orphan.leaderId, orphan.leaderName, orphan.parentId], [null, null, null]);
  ok(await add(w.admin, led, (await newPerson()).id));
});

const twoSessions = () => ({
  sessions: [
    { name: 'Morning', startsAt: inHours(3), endsAt: inHours(4) },
    { name: 'Evening', startsAt: inHours(5), endsAt: inHours(6) },
  ],
});
/** A published event run by a minister, with two sessions and the roles it needs. */
const servingEvent = async (needs: object[]) => {
  const minister = await w.staff('Ministry Head');
  const { id } = await w.event(minister.client, twoSessions());
  ok(await minister.client.send('PUT', `/events/${id}/volunteer-needs`, { needs }));
  assert.deepEqual(
    ok(await minister.client.get(`/events/${id}/volunteer-needs`)),
    needs.map((n) => ({ ...n, sessionIds: [] })),
  );
  const [morning, evening] = ok(await minister.client.get(`/events/${id}`)).sessions;
  const roster = async () =>
    ok(await minister.client.get(`/events/${id}/volunteers`)).map(
      (v: { attendeeId: string; sessionId: string; role: string }) => [v.attendeeId, v.sessionId, v.role],
    );
  const statuses = async () =>
    ok(await minister.client.get(`/events/${id}/volunteer-requests`)).map(
      (r: { status: string }) => r.status,
    );
  const decide = (requestId: string, approve: boolean) =>
    minister.client.post(`/events/${id}/volunteer-requests/${requestId}/decision`, { approve });
  const assign = (attendeeId: string, role: string, sessionIds: string[], anyway?: boolean) =>
    minister.client.post(`/events/${id}/volunteers`, { attendeeId, role, sessionIds, anyway });
  const remove = (attendeeId: string, sessionId: string) =>
    minister.client.post(`/events/${id}/volunteers/remove`, { attendeeId, sessionId });
  const [first, second] = [morning.id as string, evening.id as string];
  return { minister, id, morning: first, evening: second, roster, statuses, decide, assign, remove };
};
const take = (by: Client, sessionId: string, role = 'Usher') =>
  by.post('/my/volunteering', { sessionId, role });
/** Asks for a slot and gets it. */
const serve = async (
  e: { decide: (id: string, approve: boolean) => Promise<Reply> },
  by: Client,
  sessionId: string,
  role?: string,
) => ok(await e.decide(ok(await take(by, sessionId, role)).id, true));
const ask = (by: Client, sessionId: string, to: object | null) =>
  by.post('/my/volunteering/requests', { sessionId, to, reason: 'Exam week' });
const my = async (by: Client) => ok(await by.get('/my/volunteering'));
const notices = async (by: Client) =>
  (await my(by)).notices.map((n: { kind: string; sessionName: string; role: string }) => [
    n.kind,
    n.sessionName,
    n.role,
  ]);
const startNow = (sessionId: string) =>
  w.owner.query(`UPDATE event_sessions SET starts_at = now() - interval '1 minute' WHERE id = $1`, [
    sessionId,
  ]);

test('volunteers take open slots themselves and see nothing else', async () => {
  const e = await servingEvent([{ role: 'Usher', needed: 1 }]);
  const [v, other] = [await w.staff('Volunteer'), await w.staff('Volunteer')];
  const mine = async (by: Client) => {
    const { assignments, open } = await my(by);
    const here = (s: { eventId: string }) => s.eventId === e.id;
    return { assignments: assignments.filter(here), open: open.filter(here) };
  };
  assert.deepEqual(
    (await mine(v.client)).open.map((o: { sessionId: string; left: number }) => [o.sessionId, o.left]),
    [
      [e.morning, 1],
      [e.evening, 1],
    ],
  );
  const { id: wish } = ok(await take(v.client, e.morning, 'uSHER'));
  assert.deepEqual(await e.roster(), [], 'nobody serves before the head approves');
  expectError(await take(v.client, e.morning), 'REQUEST_PENDING');
  assert.deepEqual(
    (await my(v.client)).signups.map((s: { sessionId: string; role: string }) => [s.sessionId, s.role]),
    [[e.morning, 'Usher']],
  );
  ok(await e.decide(wish, true));
  assert.deepEqual(await e.roster(), [[v.attendeeId, e.morning, 'Usher']]);
  assert.deepEqual(await notices(v.client), [['approved', 'Morning', 'Usher']]);
  assert.deepEqual((await my(v.client)).signups, []);
  expectError(await take(v.client, e.morning), 'ALREADY_SERVING');
  expectError(await take(other.client, e.morning), 'SLOT_FULL');
  expectError(await take(other.client, e.evening, 'Drummer'), 'NOT_FOUND');
  expectError(await take(other.client, randomUUID()), 'NOT_FOUND');
  const [assignment] = (await mine(v.client)).assignments;
  assert.deepEqual([assignment.role, assignment.request], ['Usher', null]);
  assert.equal((await mine(other.client)).assignments.length, 0);
  assert.equal((await mine(other.client)).open.length, 1);

  for (const path of ['', `/${e.id}`, `/${e.id}/volunteers`, `/${e.id}/volunteer-needs`])
    expectError(await v.client.get(`/events${path}`), 'FORBIDDEN');
  expectError(await v.client.get(`/events/${e.id}/volunteer-requests`), 'FORBIDDEN');

  const record = await profile(other.attendeeId);
  ok(await w.admin.send('PATCH', `/attendees/${other.attendeeId}`, { ...record, status: 'inactive' }));
  assert.equal((await my(other.client)).linked, false);
  expectError(await take(other.client, e.evening), 'ACCOUNT_NOT_LINKED');

  // Started sessions and events that are not running are never offered.
  await startNow(e.evening);
  expectError(await take(v.client, e.evening), 'NOT_FOUND');
  assert.equal((await mine(v.client)).open.length, 0);
  await startNow(e.morning);
  assert.equal((await mine(v.client)).assignments.length, 1, 'still shown while it is going on');
  // The other session is still on, so nobody books them twice by accident.
  expectError(await e.assign(v.attendeeId, 'Sound', [e.evening]), 'UNAVAILABLE');
  ok(await e.assign(v.attendeeId, 'Sound', [e.evening], true));
  assert.equal((await notices(v.client)).length, 2);
  ok(await e.minister.client.post(`/events/${e.id}/actions`, { action: 'cancel' }));
  assert.equal((await mine(v.client)).assignments.length, 0);
  assert.deepEqual(await notices(v.client), [], 'nothing about a cancelled event');
  const draft = await w.event(w.admin, {}, false);
  const needs = [{ role: 'Usher', needed: 1 }];
  ok(await w.admin.send('PUT', `/events/${draft.id}/volunteer-needs`, { needs }));
  const [session] = ok(await w.admin.get(`/events/${draft.id}`)).sessions;
  expectError(await take(v.client, session.id), 'NOT_FOUND');
});

test('20 volunteers racing for 3 places fill exactly 3', async () => {
  const e = await servingEvent([{ role: 'Usher', needed: 3 }]);
  const people = await Promise.all(Array.from({ length: 20 }, () => w.staff('Volunteer')));
  const replies = await Promise.all(people.map((p) => take(p.client, e.morning)));
  const answers = await Promise.all(replies.map((r) => e.decide(ok(r).id, true)));
  assert.equal(answers.filter((r) => r.status === 200).length, 3);
  assert.equal(answers.filter((r) => r.body.code === 'SLOT_FULL').length, 17);
  assert.equal((await e.roster()).length, 3);
});

test('an assigned volunteer changes or leaves only after the ministry head approves', async () => {
  const e = await servingEvent([
    { role: 'Usher', needed: 1 },
    { role: 'Worship', needed: 1 },
  ]);
  const [v, rival] = [await w.staff('Volunteer'), await w.staff('Volunteer')];
  const request = async () => (await my(v.client)).assignments[0]?.request;
  expectError(await ask(v.client, e.morning, null), 'NOT_FOUND');
  await serve(e, v.client, e.morning);
  expectError(await ask(v.client, e.morning, { sessionId: e.morning, role: 'Usher' }), 'ALREADY_SERVING');
  expectError(await ask(v.client, e.morning, { sessionId: e.evening, role: 'Drummer' }), 'NOT_FOUND');

  const first = ok(await ask(v.client, e.morning, { sessionId: e.evening, role: 'usher' })).id;
  expectError(await ask(v.client, e.morning, null), 'REQUEST_PENDING');
  assert.deepEqual(await e.roster(), [[v.attendeeId, e.morning, 'Usher']]);
  assert.deepEqual(await request(), {
    toSessionId: e.evening,
    toRole: 'Usher',
    reason: 'Exam week',
    status: 'pending',
  });
  const stranger = await w.staff('Ministry Head');
  const path = `/volunteer-requests/${first}/decision`;
  expectError(await stranger.client.post(`/events/${e.id}${path}`, { approve: true }), 'FORBIDDEN');
  const theirs = await w.event(stranger.client);
  expectError(await stranger.client.post(`/events/${theirs.id}${path}`, { approve: true }), 'NOT_FOUND');
  expectError(await v.client.post(`/events/${e.id}${path}`, { approve: true }), 'FORBIDDEN');

  // Somebody else took the target first: nothing moves and the request keeps waiting.
  await serve(e, rival.client, e.evening);
  expectError(await e.decide(first, true), 'SLOT_FULL');
  assert.equal((await request()).status, 'pending');
  assert.deepEqual(await notices(v.client), [['approved', 'Morning', 'Usher']]);
  ok(await e.decide(first, false));
  expectError(await e.decide(first, true), 'ALREADY_DECIDED');
  assert.equal((await request()).status, 'rejected');
  assert.deepEqual((await e.roster())[0], [v.attendeeId, e.morning, 'Usher']);

  // Another role at the same session, then another session, then stepping down.
  for (const to of [
    { sessionId: e.morning, role: 'Worship' },
    { sessionId: e.evening, role: 'Worship' },
  ]) {
    const from = (await my(v.client)).assignments[0].sessionId;
    ok(await e.decide(ok(await ask(v.client, from, to)).id, true));
    const mine = (await e.roster()).filter(([id]: string[]) => id === v.attendeeId);
    assert.deepEqual(mine, [[v.attendeeId, to.sessionId, to.role]]);
    assert.equal(await request(), null);
  }
  ok(await e.decide(ok(await ask(v.client, e.evening, null)).id, true));
  assert.deepEqual(await e.roster(), [[rival.attendeeId, e.evening, 'Usher']]);
  assert.deepEqual(await e.statuses(), [
    'approved',
    'approved',
    'approved',
    'approved',
    'rejected',
    'approved',
  ]);
  assert.deepEqual(await notices(v.client), [
    ['removed', 'Evening', 'Worship'],
    ['approved', 'Evening', 'Worship'],
    ['approved', 'Morning', 'Worship'],
    ['declined', 'Morning', 'Usher'],
    ['approved', 'Morning', 'Usher'],
  ]);
  const log = await w.owner.query(`SELECT 1 FROM audit_logs WHERE audit_logs::text LIKE '%Exam week%'`);
  assert.equal(log.rowCount, 0);
});

test('volunteers are told what a head changes, and only they can read it', async () => {
  const e = await servingEvent([{ role: 'Usher', needed: 1 }]);
  const [v, other] = [await w.staff('Volunteer'), await w.staff('Volunteer')];
  const guest = await newPerson();
  // A head may go over the number needed.
  ok(await e.assign(guest.id, 'Usher', [e.morning]));
  ok(await e.assign(v.attendeeId, 'Usher', [e.morning, e.evening]));
  const accounts = ok(await e.minister.client.get(`/events/${e.id}/volunteers`)).map(
    (x: { attendeeId: string; hasAccount: boolean }) => [x.attendeeId === guest.id, x.hasAccount],
  );
  assert.deepEqual(accounts.sort(), [
    [false, true],
    [false, true],
    [true, false],
  ]);
  const assigned = [
    ['assigned', 'Morning', 'Usher'],
    ['assigned', 'Evening', 'Usher'],
  ];
  assert.deepEqual(await notices(v.client), assigned);

  // Saving the same role again leaves a waiting request alone. A new role or removal closes it.
  ok(await ask(v.client, e.morning, null));
  ok(await e.assign(v.attendeeId, 'Usher', [e.morning]));
  assert.deepEqual(await e.statuses(), ['pending']);
  assert.equal((await my(v.client)).assignments[0].request.status, 'pending');
  assert.equal((await notices(v.client)).length, 2);
  ok(await e.assign(v.attendeeId, 'Parking', [e.morning]));
  assert.deepEqual(await e.statuses(), ['rejected']);
  ok(await ask(v.client, e.morning, null));
  ok(await e.remove(v.attendeeId, e.morning));
  assert.deepEqual(await e.statuses(), ['rejected', 'rejected']);
  assert.deepEqual(await notices(v.client), [
    ['removed', 'Morning', 'Parking'],
    ['role_changed', 'Morning', 'Parking'],
    ...assigned,
  ]);

  const ids = (await my(v.client)).notices.map((n: { id: string }) => n.id);
  const read = (by: Client, list: string[]) => by.post('/my/volunteering/notices/read', { ids: list });
  assert.deepEqual(await notices(other.client), []);
  ok(await read(other.client, ids));
  assert.equal((await notices(v.client)).length, 4);
  ok(await read(v.client, [ids[0], randomUUID()]));
  assert.equal((await notices(v.client)).length, 3);

  // Heads are not told about their own changes.
  ok(await e.assign(e.minister.attendeeId, 'Usher', [e.evening]));
  ok(await e.remove(e.minister.attendeeId, e.evening));
  assert.deepEqual(await notices(e.minister.client), []);

  ok(await patchUser(w.admin, v.id, { status: 'inactive' }));
  const { churchId } = await profile(v.attendeeId);
  ok(await w.admin.post(`/attendees/${v.attendeeId}/erase`, { churchId, reason: 'Asked' }));
  for (const table of ['volunteer_notices', 'volunteer_requests', 'session_volunteers']) {
    const left = await w.owner.query(`SELECT 1 FROM ${table} WHERE attendee_id = $1`, [v.attendeeId]);
    assert.equal(left.rowCount, 0, table);
  }
});

test('an approval after the session started is refused and the request stays', async () => {
  const e = await servingEvent([{ role: 'Usher', needed: 1 }]);
  const v = await w.staff('Volunteer');
  await serve(e, v.client, e.morning);
  const { id } = ok(await ask(v.client, e.morning, null));
  await startNow(e.morning);
  const late = await e.decide(id, true);
  expectError(late, 'CONFLICT');
  assert.match(late.body.title, /already started/);
  assert.deepEqual(await e.statuses(), ['pending', 'approved']);
  ok(await e.decide(id, false));
});

test('an issued card can be shown again by those allowed, without a new QR code', async () => {
  const p = await newPerson();
  const show = (by: Client = w.admin, id = p.id) => by.post(`/attendees/${id}/card`);
  assert.deepEqual(ok(await show()), p);
  ok(await w.anon().post('/public/digital-id', { token: p.token }));
  for (const role of ['Check-in Personnel', 'Volunteer'])
    expectError(await show((await w.staff(role)).client), 'FORBIDDEN');

  const fresh = ok(await w.admin.post(`/attendees/${p.id}/qr/rotate`));
  assert.notEqual(fresh.token, p.token);
  assert.equal(ok(await show()).token, fresh.token);
  const { rows } = await w.owner.query(
    `SELECT revoked_at IS NULL AS current, sealed_token IS NULL AS cleared, attendee_identifiers::text AS row
     FROM attendee_identifiers WHERE attendee_id = $1`,
    [p.id],
  );
  assert.deepEqual(rows.map((r) => [r.current, r.cleared]).sort(), [
    [false, true],
    [true, false],
  ]);

  const log = await w.owner.query(
    `SELECT audit_logs::text AS row FROM audit_logs WHERE action = 'attendee.card_shown' AND entity_id = $1`,
    [p.id],
  );
  assert.equal(log.rowCount, 2);
  const stored = JSON.stringify([...rows, ...log.rows]);
  for (const { token } of [p, fresh]) assert.ok(!stored.includes(token.slice('CHV1:'.length)));

  // Copies that are missing, unreadable or belong to someone else are never shown.
  const other = await newPerson();
  const copy = (value: string | null) =>
    w.owner.query(
      `UPDATE attendee_identifiers SET sealed_token = $2 WHERE attendee_id = $1 AND revoked_at IS NULL`,
      [p.id, value],
    );
  const { sealed_token: foreign } = (
    await w.owner.query('SELECT sealed_token FROM attendee_identifiers WHERE attendee_id = $1', [other.id])
  ).rows[0];
  for (const value of [null, 'broken', foreign]) {
    await copy(value);
    expectError(await show(), 'CARD_NOT_KEPT');
  }
  ok(await w.anon().post('/public/digital-id', { token: fresh.token }));

  const record = await profile(other.id);
  ok(await w.admin.send('PATCH', `/attendees/${other.id}`, { ...record, status: 'inactive' }));
  expectError(await show(w.admin, other.id), 'NOT_FOUND');
  ok(await w.admin.post(`/attendees/${p.id}/erase`, { churchId: p.churchId, reason: 'Asked' }));
  expectError(await show(), 'NOT_FOUND');
  expectError(await show(w.admin, randomUUID()), 'NOT_FOUND');
});

test('the people list shows and filters D-group, volunteer work and staff role', async () => {
  const s = await w.staff('Ministry Head');
  const p = await newPerson({ firstName: 'Quirina', lastName: 'Unico' });
  ok(await patchUser(w.admin, s.id, { attendeeId: p.id }));
  const plain = await newPerson({ firstName: 'Quirina', lastName: 'Dos' });
  const group = await newGroup((await newPerson()).id, 'Quiet');
  ok(await add(w.admin, group, p.id));
  const { id: ministry } = ok(
    await w.admin.post('/ministries', { branchId: w.main.id, name: 'Welcome', roles: ['Greeter', 'Host'] }),
  );
  ok(await w.admin.send('PUT', `/ministries/${ministry}/members`, { attendeeId: p.id, roles: ['host'] }));
  const work = [{ id: ministry, name: 'Welcome', roles: ['Host'], isHead: false }];
  const find = async (show = '') =>
    ok(await w.admin.get(`/attendees?q=Quirina&show=${show}`)).items as {
      id: string;
      dgroup: unknown;
      ministries: unknown;
      staffRoles: string[] | null;
    }[];
  assert.equal((await find()).length, 2);
  for (const show of ['staff', 'volunteers'])
    assert.deepEqual(
      (await find(show)).map((x) => [x.id, x.dgroup, x.ministries, x.staffRoles]),
      [[p.id, { id: group, name: 'Quiet' }, work, ['Ministry Head']]],
    );
  assert.deepEqual(
    (await find('no-dgroup')).map((x) => x.id),
    [plain.id],
  );
});

test('volunteers see every upcoming event, and can be assigned and told months ahead', async () => {
  const minister = await w.staff('Ministry Head');
  const v = await w.staff('Volunteer');
  const { id } = ok(
    await minister.client.post('/recurring-events', {
      branchId: w.main.id,
      name: 'Far service',
      weeklyTimes: [{ weekday: 0, startTime: '08:00', endTime: '09:30' }],
    }),
  );
  const sessions = ok(await minister.client.get(`/events/${id}`)).sessions as { id: string }[];
  const sessionIds = sessions.map((s) => s.id);
  assert.ok(sessionIds.length >= 26);
  const body = { attendeeId: v.attendeeId, role: 'Usher', sessionIds };
  ok(await minister.client.post(`/events/${id}/volunteers`, body));
  const mine = await my(v.client);
  assert.equal(mine.notices.length, sessionIds.length);
  assert.equal(mine.assignments.length, sessionIds.length);
  assert.ok(mine.events.some((e: { id: string }) => e.id === id));

  const { text } = await minister.client.get(`/events/${id}/reports/volunteers.csv`);
  const lines = text.trim().split('\r\n');
  assert.equal(lines.length, sessionIds.length + 1);
  assert.match(lines[1]!, /^\d{4}-\d\d-\d\d 08:00:00,.*,Usher,CH-/);

  const week = lines[2]!.slice(0, 10);
  const report = (day: string) => minister.client.get(`/events/${id}/reports/volunteers.csv?week=${day}`);
  const ofWeek = (await report(week)).text.trim().split('\r\n');
  assert.deepEqual(ofWeek, [lines[0], lines[2]]);
  expectError(await report('soon'), 'VALIDATION_FAILED');

  // They only look: managing events, people and locations stays with others.
  for (const path of ['/events', `/events/${id}`, '/attendees', '/users', '/locations'])
    expectError(await v.client.get(path), 'FORBIDDEN');
  expectError(await v.client.post(`/events/${id}/volunteers`, body), 'FORBIDDEN');
  expectError(await v.client.post(`/events/${id}/actions`, { action: 'cancel' }), 'FORBIDDEN');
});

test('every account gets a church record, its own when name and email match', async () => {
  const known = await newPerson({ firstName: 'Rosa', lastName: 'Lim', email: 'rosa@example.test' });
  await newPerson({ firstName: 'Other', lastName: 'Name', email: 'carl@example.test' });
  await w.owner.query('ALTER TABLE users ALTER COLUMN attendee_id DROP NOT NULL');
  const [a, b] = [randomUUID(), randomUUID()];
  await w.owner.query(
    `INSERT INTO users (id, email, full_name) VALUES ($1, 'rosa@example.test', 'rosa lim'), ($2, 'carl@example.test', 'Carl de la Cruz')`,
    [a, b],
  );
  await linkAccounts(w.owner);
  await linkAccounts(w.owner); // the next deploy changes nothing
  assert.equal((await account(a)).attendeeId, known.id);
  const { attendeeId, churchId } = await account(b);
  const made = await profile(attendeeId);
  assert.deepEqual(
    [made.firstName, made.lastName, made.birthDate, made.age, made.isMinor, made.consentRecordedAt],
    ['Carl de la', 'Cruz', null, null, false, null],
  );
  assert.match(churchId, /^CH-/);
  await assert.rejects(w.owner.query('UPDATE users SET attendee_id = NULL WHERE id = $1', [b]));
  // Their first card is made when it is first shown, and stays the same.
  const card = ok(await w.admin.post(`/attendees/${attendeeId}/card`));
  assert.deepEqual(ok(await w.admin.post(`/attendees/${attendeeId}/card`)), card);
});

test('anyone with an account can start a D-group, and others ask to join it', async () => {
  const [ana, ben] = [await w.staff('Volunteer'), await w.staff('Volunteer')];
  const start = (by: Client, body = {}) =>
    by.post('/dgroups', { name: 'Young pros', meeting: null, ...body });
  expectError(await start(ana.client, { leaderId: ben.attendeeId }), 'FORBIDDEN');
  const { id } = ok(await start(ana.client));
  assert.equal(ok(await ana.client.get(`/dgroups/${id}`)).leaderId, ana.attendeeId);
  const join = (by: Client, dgroupId: string | null) => by.post('/my/dgroup', { dgroupId });
  expectError(await join(ana.client, id), 'DGROUP_LOOP');
  expectError(await join(ben.client, randomUUID()), 'NOT_FOUND');
  // Asking waits for the leader, who is told and accepts.
  const accept = async (leader: Client, who: string) => {
    const mine = ok(await leader.get('/join-requests')).find(
      (r: { attendeeId: string }) => r.attendeeId === who,
    );
    ok(await leader.post(`/join-requests/${mine.id}/decision`, { approve: true }));
  };
  ok(await join(ben.client, id));
  const asked = ok(await ben.client.get('/dgroup-directory')).find((g: { id: string }) => g.id === id);
  assert.deepEqual([asked.joined, asked.requested, asked.memberCount], [false, true, 0]);
  expectError(await w.anon().get('/join-requests'), 'UNAUTHENTICATED');
  assert.deepEqual(ok(await ben.client.get('/join-requests')), [], 'only the leader answers');
  assert.match(ok(await ana.client.get('/my/notifications'))[0].title, /asked to join Young pros/);
  await accept(ana.client, ben.attendeeId);
  const open = ok(await ben.client.get('/dgroup-directory')).find((g: { id: string }) => g.id === id);
  assert.deepEqual([open.joined, open.requested, open.memberCount], [true, false, 1]);
  assert.match(ok(await ben.client.get('/my/notifications'))[0].title, /You are now in Young pros/);
  expectError(await ben.client.get(`/dgroups/${id}`), 'NOT_FOUND');

  // They find each other by Church ID only, never by name.
  const guest = await newPerson({ firstName: 'Findme' });
  assert.deepEqual(ok(await ana.client.get('/attendee-lookup?q=Findme')), []);
  assert.equal(ok(await ana.client.get(`/attendee-lookup?q=${guest.churchId}`))[0].id, guest.id);
  const byHand = (credential?: string) =>
    ana.client.post(`/dgroups/${id}/members`, { attendeeId: guest.id, credential });
  // Knowing the Church ID is not enough to add someone, and neither is another person's card.
  for (const typed of [undefined, guest.churchId]) expectError(await byHand(typed), 'SCAN_REQUIRED');
  expectError(await byHand(await cardOf(ana.attendeeId)), 'ID_NOT_FOUND');
  ok(await add(ana.client, id, guest.id));

  // Ben's own group comes along when Ben moves, and nobody can end up below themselves.
  const own = ok(await start(ben.client, { name: 'Bens' })).id;
  expectError(await join(ana.client, own), 'DGROUP_LOOP');
  ok(await join(ben.client, null));
  ok(await join(ana.client, own));
  await accept(ben.client, ana.attendeeId);
  const edit = (by: Client, body = {}) =>
    by.send('PATCH', `/dgroups/${id}`, { name: 'New', meeting: null, ...body });
  ok(await edit(ana.client));
  expectError(await edit(ana.client, { leaderId: guest.id }), 'FORBIDDEN');
  expectError(await ben.client.post(`/dgroups/${id}/delete`), 'FORBIDDEN'); // sees it, below their own
  ok(await ana.client.post(`/dgroups/${id}/delete`));
});

test('a ministry head decides about their own roles only, and sees who is away', async () => {
  const [head, drummer, usher] = [
    await w.staff('Volunteer'),
    await w.staff('Volunteer'),
    await w.staff('Volunteer'),
  ];
  const make = async (name: string, roles: string[]) =>
    ok(await w.admin.post('/ministries', { branchId: w.main.id, name, roles })).id;
  const band = await make('Band', ['Drums', 'Guitar']);
  const doors = await make('Doors', ['Door']);
  expectError(
    await w.admin.post('/ministries', { branchId: w.main.id, name: 'band', roles: ['Bass'] }),
    'MINISTRY_EXISTS',
  );
  expectError(
    await w.admin.post('/ministries', { branchId: w.main.id, name: 'Kids', roles: ['drums'] }),
    'ROLE_TAKEN',
  );
  const member = (by: Client, ministry: string, body: object) =>
    by.send('PUT', `/ministries/${ministry}/members`, body);
  ok(await member(w.admin, band, { attendeeId: head.attendeeId, roles: ['Guitar'], isHead: true }));
  ok(await member(head.client, band, { attendeeId: drummer.attendeeId, roles: ['Drums'] }));
  ok(await member(w.admin, doors, { attendeeId: usher.attendeeId, roles: ['Door'] }));
  expectError(
    await member(head.client, band, { attendeeId: usher.attendeeId, roles: ['Door'] }),
    'VALIDATION_FAILED',
  );
  expectError(
    await member(head.client, band, { attendeeId: drummer.attendeeId, roles: [], isHead: true }),
    'FORBIDDEN',
  );
  expectError(await member(head.client, doors, { attendeeId: drummer.attendeeId, roles: [] }), 'FORBIDDEN');
  expectError(await drummer.client.get(`/ministries/${band}`), 'FORBIDDEN');

  const e = await servingEvent([
    { role: 'Door', needed: 1 },
    { role: 'Drums', needed: 1 },
  ]);
  const offered = async (by: Client) =>
    new Set(
      (await my(by)).open
        .filter((o: { eventId: string }) => o.eventId === e.id)
        .map((o: { role: string }) => o.role),
    );
  assert.deepEqual(await offered(drummer.client), new Set(['Drums']));
  expectError(await take(drummer.client, e.morning, 'Door'), 'FORBIDDEN');
  const drums = ok(await take(drummer.client, e.morning, 'Drums')).id;
  const door = ok(await take(usher.client, e.morning, 'Door')).id;

  // In two months, for a test that runs on the last day of one.
  const month = (hours: number) => new Date(Date.now() + (8 + hours) * 3_600_000).toISOString().slice(0, 7);
  const schedule = async (hours = 0) =>
    ok(await head.client.get(`/ministries/${band}/schedule?month=${month(hours)}`));
  const at = async (id: string) =>
    [...(await schedule()).sessions, ...(await schedule(30)).sessions].find(
      (s: { sessionId: string }) => s.sessionId === id,
    );
  assert.deepEqual(
    (await schedule()).requests.map((r: { id: string }) => r.id),
    [drums],
  );
  assert.equal((await my(head.client)).ministries[0].pending, 1);
  assert.deepEqual((await at(e.morning)).needs, [{ role: 'Drums', needed: 1, sessionIds: [] }]);
  const decide = (by: Client, ministry: string, id: string, approve: boolean) =>
    by.post(`/ministries/${ministry}/volunteer-requests/${id}/decision`, { approve });
  expectError(await decide(drummer.client, band, drums, true), 'FORBIDDEN');
  expectError(await decide(head.client, band, door, true), 'NOT_FOUND');
  expectError(await decide(head.client, doors, door, true), 'FORBIDDEN');
  ok(await decide(head.client, band, drums, true));
  assert.deepEqual(await e.roster(), [[drummer.attendeeId, e.morning, 'Drums']]);
  ok(await e.decide(door, false));
  assert.deepEqual(await notices(usher.client), [['signup_declined', 'Morning', 'Door']]);

  // Away: the head sees it, and has to mean it to assign them anyway.
  const today = new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);
  const later = new Date(Date.now() + 40 * 3_600_000).toISOString().slice(0, 10);
  const days = { weekdays: [6, 0, 1, 2, 3, 4, 5], away: [{ from: today, to: later }] };
  ok(await drummer.client.send('PUT', '/my/availability', days));
  assert.deepEqual((await my(drummer.client)).availability, { ...days, weekdays: [0, 1, 2, 3, 4, 5, 6] });
  assert.deepEqual((await at(e.evening)).away, [drummer.attendeeId]);
  const assign = (body: object) =>
    head.client.post(`/ministries/${band}/volunteers`, {
      attendeeId: drummer.attendeeId,
      role: 'Drums',
      sessionIds: [e.evening],
      ...body,
    });
  expectError(await assign({}), 'UNAVAILABLE');
  expectError(await e.assign(drummer.attendeeId, 'Drums', [e.evening]), 'UNAVAILABLE');
  ok(await assign({ anyway: true }));
  expectError(await assign({ role: 'Door' }), 'FORBIDDEN');
  expectError(await assign({ attendeeId: usher.attendeeId }), 'NOT_FOUND');
  ok(await e.assign(head.attendeeId, 'Door', [e.evening]));
  expectError(await assign({ attendeeId: head.attendeeId, role: 'Guitar' }), 'CONFLICT');
  const unassign = (attendeeId: string) =>
    head.client.post(`/ministries/${band}/volunteers/remove`, { attendeeId, sessionId: e.evening });
  expectError(await unassign(head.attendeeId), 'FORBIDDEN');
  ok(await unassign(drummer.attendeeId));
  for (const weekdays of [[], [0, 1, 2, 3, 4, 5, 6]]) {
    ok(await drummer.client.send('PUT', '/my/availability', { weekdays, away: [] }));
    assert.equal((await at(e.evening)).away.length, weekdays.length ? 0 : 1);
  }

  // Roles in use stay. Others can go, also from the members who had them.
  const save = (roles: string[]) => head.client.send('PATCH', `/ministries/${band}`, { name: 'Band', roles });
  expectError(await save(['Guitar']), 'ROLE_IN_USE');
  ok(await save(['drums', 'Bass']));
  assert.deepEqual(
    ok(await head.client.get(`/ministries/${band}`))
      .members.map((m: { roles: string[] }) => m.roles)
      .sort(),
    [[], ['drums']],
  );
  expectError(await head.client.post(`/ministries/${band}/delete`), 'FORBIDDEN');
  expectError(await w.admin.post(`/ministries/${band}/delete`), 'ROLE_IN_USE');

  ok(await patchUser(w.admin, drummer.id, { status: 'inactive' }));
  const { churchId } = await profile(drummer.attendeeId);
  ok(await w.admin.post(`/attendees/${drummer.attendeeId}/erase`, { churchId, reason: 'Asked' }));
  for (const table of ['ministry_members', 'availability'])
    assert.equal(
      (await w.owner.query(`SELECT 1 FROM ${table} WHERE attendee_id = $1`, [drummer.attendeeId])).rowCount,
      0,
    );
});

test('an event has a banner photo, and the calendar shows running events to everyone', async () => {
  const { id, code } = await w.event(w.admin);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    Buffer.alloc(300_000, 7),
  ]);
  const set = (by: Client, image: string | null) => by.send('PUT', `/events/${id}/banner`, { image });
  const v = await w.staff('Volunteer');
  expectError(await set(v.client, png.toString('base64')), 'FORBIDDEN');
  expectError(
    await set(w.admin, Buffer.from('<svg onload=alert(1)>').toString('base64')),
    'VALIDATION_FAILED',
  );
  expectError(await w.anon().get(`/public/events/${code}/banner`), 'NOT_FOUND');
  ok(await set(w.admin, png.toString('base64')));
  assert.ok(ok(await w.anon().get(`/public/events/${code}`)).bannerVersion);
  const photo = await fetch(`${w.origin}/api/v1/public/events/${code}/banner`);
  assert.equal(photo.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await photo.arrayBuffer()).equals(png));
  ok(await set(w.admin, null));
  assert.equal(ok(await w.admin.get(`/events/${id}`)).bannerVersion, null);

  const draft = await w.event(w.admin, {}, false);
  const seen = async (by: Client) =>
    ok(await by.get(`/event-calendar?from=${inHours(0)}&to=${inHours(48)}`)).map(
      (x: { eventId: string }) => x.eventId,
    );
  assert.ok((await seen(v.client)).includes(id));
  assert.ok(!(await seen(v.client)).includes(draft.id));
  assert.ok((await seen(w.admin)).includes(draft.id));
  expectError(await v.client.get('/event-calendar?from=x&to=y'), 'VALIDATION_FAILED');
});

test('a D-group leader registers their own members, and everyone themselves', async () => {
  const [leader, member] = [await w.staff('Volunteer'), await w.staff('Volunteer')];
  const [friend, stranger] = [await newPerson(), await newPerson()];
  const { id: group } = ok(await leader.client.post('/dgroups', { name: 'Reach', meeting: null }));
  for (const id of [member.attendeeId, friend.id]) ok(await add(leader.client, group, id));
  const { id } = await w.event(w.admin, { capacity: 3 });
  const register = (by: Client, ...attendeeIds: string[]) =>
    by.post('/my/registrations', { eventId: id, attendeeIds });
  const cancel = (by: Client, attendeeId: string) =>
    by.post('/my/registrations/cancel', { eventId: id, attendeeId });
  const seen = async (by: Client) => {
    const { people, events } = ok(await by.get('/my/registrations'));
    const { registered, left } = events.find((e: { id: string }) => e.id === id);
    return [people.length, registered.length, left];
  };
  assert.deepEqual(await seen(leader.client), [3, 0, 3]);
  expectError(await register(leader.client, friend.id, stranger.id), 'FORBIDDEN');
  expectError(await register(member.client, friend.id), 'FORBIDDEN');
  ok(await register(member.client, member.attendeeId));
  assert.deepEqual(await seen(member.client), [1, 1, 2]);
  ok(await register(leader.client, leader.attendeeId, member.attendeeId, friend.id));
  assert.deepEqual(await seen(leader.client), [3, 3, 0]);
  expectError(await cancel(member.client, friend.id), 'FORBIDDEN');
  ok(await cancel(leader.client, friend.id));
  expectError(await cancel(leader.client, friend.id), 'NOT_FOUND');
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: stranger.id }));
  expectError(await register(leader.client, friend.id), 'EVENT_FULL');
  ok(await cancel(member.client, member.attendeeId));
  // Several at once still never exceed the capacity.
  const race = await Promise.all([
    register(leader.client, friend.id),
    register(member.client, member.attendeeId),
    register(leader.client, friend.id, member.attendeeId),
  ]);
  assert.ok(race.some((r) => r.status === 200));
  const { rows } = await w.owner.query(
    `SELECT count(*)::int AS n FROM event_registrations WHERE event_id = $1 AND status = 'registered'`,
    [id],
  );
  assert.equal(rows[0].n, 3);
});

test('leading a ministry is enough to make an event and staff it, until it ends', async () => {
  const [head, guest] = [await w.staff('Volunteer'), await newPerson()];
  expectError(await head.client.get('/locations'), 'FORBIDDEN');
  const { id: ministry } = ok(
    await w.admin.post('/ministries', { branchId: w.main.id, name: 'Kids', roles: ['Teacher'] }),
  );
  const setHead = (isHead: boolean) =>
    w.admin.send('PUT', `/ministries/${ministry}/members`, {
      attendeeId: head.attendeeId,
      roles: ['Teacher'],
      isHead,
    });
  ok(await setHead(true));
  ok(await head.client.get('/locations'));
  const { id } = await w.event(head.client);
  const [session] = ok(await head.client.get(`/events/${id}`)).sessions;
  for (const attendeeId of [guest.id, head.attendeeId])
    // a head can serve too
    ok(
      await head.client.post(`/events/${id}/volunteers`, {
        attendeeId,
        role: 'Teacher',
        sessionIds: [session.id],
      }),
    );
  ok(await head.client.post('/my/registrations', { eventId: id, attendeeIds: [head.attendeeId] }));
  const other = await w.event(w.admin);
  // Outside their ministry an event tells them nothing.
  expectError(await head.client.get(`/events/${other.id}/volunteers`), 'NOT_FOUND');

  // Someone who manages accounts but holds no event rights cannot take over a head's.
  const { id: role } = ok(
    await w.admin.post('/roles', { name: 'Accounts only', permissions: ['user.manage'] }),
  );
  const clerk = await w.staff('Volunteer');
  ok(await patchUser(w.admin, clerk.id, { roles: [{ roleId: role, branchId: w.main.id }] }));
  expectError(await clerk.client.post(`/users/${head.id}/reset`), 'FORBIDDEN');
  ok(await setHead(false));
  expectError(await head.client.get('/locations'), 'FORBIDDEN');

  // Leading would add editing to "every event", so a coordinator cannot make themselves or a report viewer a head.
  const coordinator = await w.staff('Volunteer Coordinator');
  const viewer = await w.staff('Reports Viewer');
  const { id: team } = ok(
    await w.admin.post('/ministries', { branchId: w.main.id, name: 'Parking', roles: ['Parking'] }),
  );
  const lead = (attendeeId: string, isHead = true) =>
    coordinator.client.send('PUT', `/ministries/${team}/members`, { attendeeId, roles: [], isHead });
  expectError(await lead(coordinator.attendeeId), 'FORBIDDEN');
  expectError(await lead(viewer.attendeeId), 'FORBIDDEN');
  ok(await lead(viewer.attendeeId, false));
  expectError(await coordinator.client.post(`/events/${id}/actions`, { action: 'cancel' }), 'FORBIDDEN');
  ok(await lead(head.attendeeId));
});

test('nobody inactive is put on a schedule by a late approval', async () => {
  const e = await servingEvent([{ role: 'Runner', needed: 1 }]);
  const v = await w.staff('Volunteer');
  const { id } = ok(await take(v.client, e.morning, 'Runner'));
  await w.owner.query(`UPDATE attendees SET status = 'inactive' WHERE id = $1`, [v.attendeeId]);
  expectError(await e.decide(id, true), 'CONFLICT');
  assert.deepEqual(await e.roster(), []);
  ok(await e.decide(id, false));
});

test('home page photos never use up the limit for signing up', async () => {
  const { code } = await w.event(w.admin);
  const phone = w.anon();
  for (let batch = 0; batch < 8; batch++) {
    const photos = await Promise.all(
      Array.from({ length: 40 }, () => phone.get(`/public/events/${code}/banner`)),
    );
    assert.ok(photos.every((p) => p.status === 404));
  }
  ok(await phone.get('/public/events'));
});

test('the home page lists published events only, without an account', async () => {
  const [shown, draft] = [await w.event(w.admin), await w.event(w.admin, {}, false)];
  ok(
    await w.admin.post('/recurring-events', {
      branchId: w.main.id,
      name: 'Prayer night',
      description: null,
      locationText: null,
      weeklyTimes: [{ name: null, weekday: 5, startTime: '19:00', endTime: '21:00' }],
    }),
  );
  const page = async (cursor = '') =>
    ok(await w.anon().get(`/public/events?satellite=${w.main.id}&cursor=${cursor}`));
  const list = await page();
  for (let next = list.nextCursor; next;) {
    const more = await page(next);
    list.events.push(...more.events);
    next = more.nextCursor;
  }
  const codes = list.events.map((e: { eventCode: string }) => e.eventCode);
  assert.ok(codes.includes(shown.code) && !codes.includes(draft.code));
  assert.equal(
    list.events.find((e: { eventCode: string }) => e.eventCode === shown.code).availability,
    'open',
  );
  assert.equal(
    list.weekly.find((x: { name: string }) => x.name === 'Prayer night').times[0].startTime,
    '19:00',
  );
  const settings = ok(await w.admin.get('/public/settings'));
  ok(await w.admin.send('PUT', '/settings', { ...settings, about: 'Come as you are.' }));
  assert.equal(ok(await w.anon().get('/public/settings')).about, 'Come as you are.');
});

test('people come in from a filled-in template, with their D-group, ministries and staff roles', async () => {
  const leader = await newPerson({ firstName: 'Lea', lastName: 'Leader' });
  await newGroup(leader.id, 'Import Group');
  ok(
    await w.admin.post('/ministries', {
      branchId: w.main.id,
      name: 'Import Team',
      roles: ['Usher', 'Welcome'],
    }),
  );
  const existing = await newPerson({ firstName: 'Old', lastName: 'Timer', birthDate: '1980-02-02' });

  const template = await w.admin.get(`/attendee-import/template?branchId=${w.main.id}`);
  assert.equal(template.status, 200);
  assert.match(template.text, /first_name,last_name,birth_date/);
  assert.match(template.text, /Import Group/);
  assert.match(template.text, /Import Team: Usher, Welcome/);

  const csv = [
    template.text.split('\r\n')[0],
    ',Nia,Nuevo,1995-03-03,09175550001,nia@example.test,,,Import Group,Import Team: Usher,Volunteer',
    ',Kid,Nuevo,2020-01-01,,,Mama Nuevo,09175550002,,,',
    ',Old,Timer,1980-02-02,,,,,,,',
    ',Nia,Nuevo,1995-03-03,,,,,,,',
    ',Bad,Date,31/01/1990,,,,,,,',
    ',Typo,Group,1990-01-01,,,,,No Such Group,,',
    '# a note',
  ].join('\n');
  const body = { branchId: w.main.id, csv };
  const checked = ok(await w.admin.post('/attendee-import', { ...body, check: true }));
  const statuses = (rows: { status: string }[]) => rows.map((r) => r.status);
  assert.deepEqual(statuses(checked), ['ready', 'ready', 'duplicate', 'duplicate', 'skipped', 'skipped']);
  assert.equal(checked[2].candidates[0].id, existing.id);
  assert.match(checked[3].message, /line 2/);
  assert.match(checked[4].message, /birth_date/);
  expectError(await w.admin.post('/attendee-import', body), 'VALIDATION_FAILED');

  const done = ok(await w.admin.post('/attendee-import', { ...body, consent: true }));
  assert.deepEqual(statuses(done), ['added', 'added', 'duplicate', 'duplicate', 'skipped', 'skipped']);
  assert.ok(done[0].churchId && done[0].setupToken);
  const nia = await profile(done[0].attendeeId);
  assert.equal(nia.dgroup.name, 'Import Group');
  assert.deepEqual(
    nia.ministries.map((m: { name: string; roles: string[] }) => [m.name, m.roles]),
    [['Import Team', ['Usher']]],
  );
  assert.deepEqual(nia.staffRoles, ['Volunteer']);
  assert.equal((await profile(done[1].attendeeId)).guardian.name, 'Mama Nuevo');

  const again = ok(await w.admin.post('/attendee-import', { ...body, check: true }));
  assert.deepEqual(statuses(again).slice(0, 2), ['duplicate', 'duplicate']);
});

test('the whole satellite downloads, and uploading it again only adds what is new', async () => {
  const leader = await newPerson({ firstName: 'Rhea', lastName: 'Round' });
  await newGroup(leader.id, 'Round Group');
  ok(
    await w.admin.post('/ministries', {
      branchId: w.main.id,
      name: 'Round Team',
      roles: ['Hostess', 'Chef'],
    }),
  );
  const member = await newPerson({ firstName: 'Tess', lastName: 'Trip' });
  const exported = await w.admin.get(`/attendee-import/export?branchId=${w.main.id}`);
  assert.equal(exported.status, 200);
  const lines = exported.text.replace(/^\uFEFF/, '').split('\r\n');
  const tess = lines.findIndex((l) => l.includes(member.churchId));
  assert.ok(tess > 0);
  // Tess gets a D-group and a ministry, and someone new is added at the end.
  const cells = lines[tess]!.split(',');
  cells[8] = 'Round Group';
  cells[9] = 'Round Team: Hostess';
  lines[tess] = cells.join(',');
  lines.splice(tess + 1, 0, ',Una,Upload,1991-01-01,09175559999,,,,,,');
  const body = { branchId: w.main.id, csv: lines.join('\r\n') };
  const checked = ok(await w.admin.post('/attendee-import', { ...body, check: true }));
  const byName = (rows: { name: string; status: string }[], n: string) =>
    rows.find((r) => r.name === n)!.status;
  assert.equal(byName(checked, 'Tess Trip'), 'ready');
  assert.equal(byName(checked, 'Una Upload'), 'ready');
  assert.equal(byName(checked, 'Rhea Round'), 'unchanged');
  const done = ok(await w.admin.post('/attendee-import', { ...body, consent: true }));
  assert.equal(byName(done, 'Tess Trip'), 'updated');
  assert.equal(byName(done, 'Una Upload'), 'added');
  assert.ok(
    done.every((r: { status: string }) => ['added', 'updated', 'unchanged'].includes(r.status)),
    JSON.stringify(
      done.filter((r: { status: string }) => !['added', 'updated', 'unchanged'].includes(r.status)),
    ),
  );
  const after = await profile(member.id);
  assert.equal(after.dgroup.name, 'Round Group');
  assert.deepEqual(
    after.ministries.map((m: { name: string; roles: string[] }) => [m.name, m.roles]),
    [['Round Team', ['Hostess']]],
  );
  const wrong = lines[tess]!.replace('Tess', 'Tessa');
  const renamed = ok(
    await w.admin.post('/attendee-import', {
      branchId: w.main.id,
      csv: [lines[0], wrong].join('\n'),
      check: true,
    }),
  );
  assert.equal(renamed[0].status, 'skipped');
});

test('a D-group leader proposes a private event; it waits for approval, then the members are invited', async () => {
  const leader = await w.staff('Volunteer');
  const member = await w.staff('Volunteer');
  const pastor = await w.staff('Pastor');
  const group = ok(await leader.client.post('/dgroups', { name: 'Tuesday men', meeting: null }));
  await w.owner.query('INSERT INTO dgroup_members (dgroup_id, attendee_id) VALUES ($1, $2)', [
    group.id,
    member.attendeeId,
  ]);
  const body = {
    name: 'Fellowship night',
    startsAt: inHours(48),
    endsAt: inHours(50),
    locationText: 'Kitchen',
  };
  expectError(await member.client.post(`/dgroups/${group.id}/events`, body), 'FORBIDDEN');
  const { id } = ok(await leader.client.post(`/dgroups/${group.id}/events`, body));
  // Private: not on the public page, and waiting.
  const home = ok(await w.admin.get('/public/events'));
  assert.ok(!home.events.some((e: { name: string }) => e.name === 'Fellowship night'));
  const waiting = ok(await pastor.client.get('/approvals'));
  assert.deepEqual(
    waiting.events.map((e: { id: string }) => e.id),
    [id],
  );
  expectError(await leader.client.post(`/events/${id}/approval`, { approve: true }), 'FORBIDDEN');
  ok(await pastor.client.post(`/events/${id}/approval`, { approve: true }));
  const event = ok(await w.admin.get(`/events/${id}`));
  assert.deepEqual([event.kind, event.approval, event.status], ['dgroup', 'approved', 'published']);
  const invited = ok(await member.client.get('/my/notifications')).map((n: { title: string }) => n.title);
  assert.ok(invited.includes('You are invited: Fellowship night'));
  assert.deepEqual(ok(await pastor.client.get('/approvals')).events, []);
});

test('only people in a D-group can be given a volunteer place', async () => {
  await w.owner.query('UPDATE settings SET volunteers_need_dgroup = true');
  try {
    const { id } = await w.event(w.admin);
    const [session] = ok(await w.admin.get(`/events/${id}`)).sessions;
    const loner = ok(await w.admin.post('/attendees', person()));
    const assign = (attendeeId: string) =>
      w.admin.post(`/events/${id}/volunteers`, { attendeeId, role: 'Usher', sessionIds: [session.id] });
    expectError(await assign(loner.id), 'NOT_IN_DGROUP');
    const group = ok(await w.admin.post('/dgroups', { name: 'Thursday women', meeting: null }));
    await w.owner.query('INSERT INTO dgroup_members (dgroup_id, attendee_id) VALUES ($1, $2)', [
      group.id,
      loner.id,
    ]);
    ok(await assign(loner.id));
  } finally {
    await w.owner.query('UPDATE settings SET volunteers_need_dgroup = false');
  }
});

test('a D-group leader checks in members who have no phone, registering them first', async () => {
  const leader = await w.staff('Volunteer');
  const member = ok(await w.admin.post('/attendees', person()));
  const stranger = ok(await w.admin.post('/attendees', person()));
  const group = ok(await leader.client.post('/dgroups', { name: 'Seniors', meeting: null }));
  await w.owner.query('INSERT INTO dgroup_members (dgroup_id, attendee_id) VALUES ($1, $2)', [
    group.id,
    member.id,
  ]);
  const { id } = await w.event(w.admin, {
    name: 'Prayer morning',
    sessions: [{ startsAt: inHours(0.5), endsAt: inHours(2) }],
    regClosesAt: inHours(0.5),
  });
  const [open] = ok(await leader.client.get(`/dgroups/${group.id}/checkin`)).filter(
    (s: { eventId: string }) => s.eventId === id,
  );
  assert.ok(open, 'the session is open for check-in');
  const body = { sessionId: open.sessionId, attendeeIds: [member.id] };
  expectError(await w.admin.post(`/dgroups/${group.id}/checkin`, body), 'FORBIDDEN');
  expectError(
    await leader.client.post(`/dgroups/${group.id}/checkin`, { ...body, attendeeIds: [stranger.id] }),
    'NOT_FOUND',
  );
  assert.deepEqual(ok(await leader.client.post(`/dgroups/${group.id}/checkin`, body)), {
    checkedIn: 1,
    already: 0,
  });
  assert.deepEqual(ok(await leader.client.post(`/dgroups/${group.id}/checkin`, body)), {
    checkedIn: 0,
    already: 1,
  });
  const [again] = ok(await leader.client.get(`/dgroups/${group.id}/checkin`)).filter(
    (s: { eventId: string }) => s.eventId === id,
  );
  assert.deepEqual(again.checkedIn, [member.id]);
});

test('report templates: upload a Word file, see it below, remove it only where it was added', async () => {
  const head = await w.staff('Satellite Administrator');
  const file = Buffer.from('PK\u0003\u0004 pretend docx').toString('base64');
  expectError(
    await w.admin.post('/report-templates', { name: 'Bad', fileName: 'x.pdf', content: file }),
    'VALIDATION_FAILED',
  );
  const { id } = ok(
    await w.admin.post('/report-templates', {
      name: 'Monthly report',
      fileName: 'monthly.docx',
      content: file,
      branchId: w.church.id,
    }),
  );
  const seen = ok(await head.client.get('/report-templates')).find((t: { id: string }) => t.id === id);
  assert.equal(seen.canDelete, false);
  assert.equal(ok(await head.client.get(`/report-templates/${id}`)).content, file);
  expectError(await head.client.post(`/report-templates/${id}/delete`, {}), 'NOT_FOUND');
  ok(await w.admin.post(`/report-templates/${id}/delete`, {}));
});

test('a retreat has a fee, and each registration records payment and a room', async () => {
  const { id } = await w.event(w.admin, { name: 'Couples retreat', kind: 'retreat', fee: 2500 });
  assert.equal(ok(await w.admin.get(`/events/${id}`)).fee, 2500);
  const guest = ok(await w.admin.post('/attendees', person()));
  const { id: registrationId } = ok(
    await w.admin.post(`/events/${id}/registrations`, { attendeeId: guest.id }),
  );
  ok(
    await w.admin.send('PUT', `/events/${id}/registrations/${registrationId}`, {
      payment: 'paid',
      paidAmount: 2500,
      assignment: 'Room 12',
    }),
  );
  const [row] = ok(await w.admin.get(`/events/${id}/registrations?all=1`)).items;
  assert.deepEqual([row.payment, row.paidAmount, row.assignment], ['paid', 2500, 'Room 12']);
});

test('the event guide: public sections for anyone with the link, room and bus only for the person going', async () => {
  const { id, code } = await w.event(w.admin, { name: 'Leaders retreat', kind: 'retreat' });
  const pixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  ok(
    await w.admin.post(`/events/${id}/reminders`, {
      title: 'What to bring',
      body: 'Bible, jacket',
      image: pixel,
      public: true,
    }),
  );
  ok(
    await w.admin.post(`/events/${id}/reminders`, {
      title: 'Bus 2 leaves at 5',
      body: null,
      image: null,
      public: false,
    }),
  );
  const guide = ok(await w.anon().get(`/public/events/${code}/guide`));
  assert.deepEqual(
    guide.reminders.map((r: { title: string }) => r.title),
    ['What to bring'],
  );
  assert.equal(
    (await w.anon().get(`/public/events/${code}/guide/${guide.reminders[0].id}/photo`)).status,
    200,
  );

  const going = await w.staff('Check-in Personnel');
  const other = await w.staff('Check-in Personnel');
  expectError(await going.client.get(`/events/${id}/reminders`), 'NOT_FOUND');
  const { id: registrationId } = ok(
    await w.admin.post(`/events/${id}/registrations`, { attendeeId: going.attendeeId }),
  );
  ok(
    await w.admin.send('PUT', `/events/${id}/registrations/${registrationId}`, {
      payment: 'unpaid',
      paidAmount: null,
      assignment: 'Room 4, Bus 2',
    }),
  );
  const mine = ok(await going.client.get(`/events/${id}/reminders`));
  assert.equal(mine.reminders.length, 2);
  assert.deepEqual(
    mine.mine.map((m: { assignment: string }) => m.assignment),
    ['Room 4, Bus 2'],
  );
  assert.equal(mine.canEdit, false);
  expectError(await other.client.get(`/events/${id}/reminders`), 'NOT_FOUND');
});

test('care notes: the Care Team reads its own, pastors-only notes stay with pastors', async () => {
  const team = await w.staff('Care Team');
  const pastor = await w.staff('Pastor');
  const member = ok(await w.admin.post('/attendees', person()));
  const today = new Date().toISOString().slice(0, 10);
  ok(
    await team.client.post(`/attendees/${member.id}/care-notes`, {
      body: 'Visited in hospital',
      privacy: 'team',
      followUpOn: today,
    }),
  );
  expectError(
    await team.client.post(`/attendees/${member.id}/care-notes`, {
      body: 'x',
      privacy: 'pastors',
      followUpOn: null,
    }),
    'FORBIDDEN',
  );
  ok(
    await pastor.client.post(`/attendees/${member.id}/care-notes`, {
      body: 'Counselling',
      privacy: 'pastors',
      followUpOn: null,
    }),
  );
  assert.deepEqual(
    ok(await team.client.get(`/attendees/${member.id}/care-notes`)).map((n: { body: string }) => n.body),
    ['Visited in hospital'],
  );
  assert.equal(ok(await pastor.client.get(`/attendees/${member.id}/care-notes`)).length, 2);
  const [due] = ok(await team.client.get('/care-notes/due'));
  assert.equal(due.attendeeId, member.id);
  ok(await team.client.post(`/care-notes/${due.id}/done`, {}));
  assert.equal(ok(await team.client.get('/care-notes/due')).length, 0);
  const log = await w.owner.query(
    `SELECT after_json::text AS changes FROM audit_logs WHERE action = 'care.note_written'`,
  );
  assert.ok(log.rows.every((r: { changes: string }) => !r.changes.includes('hospital')));
});

test('anyone signed in can download what is kept about them', async () => {
  const me = await w.staff('Check-in Personnel');
  const data = ok(await me.client.get('/my/data'));
  assert.equal(data.people.length, 1);
  assert.equal(data.people[0].record.id, me.attendeeId);
  assert.ok(Array.isArray(data.people[0].attendance));
});

test('a family is managed from either side: add a child, refuse a loop, take a link away', async () => {
  const parent = ok(await w.admin.post('/attendees', person()));
  const grown = ok(await w.admin.post('/attendees', person({ birthDate: '2004-02-02' })));
  ok(await w.admin.post(`/attendees/${parent.id}/children`, { churchId: grown.churchId }));
  let family = ok(await w.admin.get(`/attendees/${parent.id}`)).household;
  assert.deepEqual(
    family.map((h: { id: string; relation: string }) => [h.id, h.relation]),
    [[grown.id, 'child']],
  );
  // The child cannot become their own parent's parent.
  expectError(
    await w.admin.post(`/attendees/${grown.id}/children`, { churchId: parent.churchId }),
    'VALIDATION_FAILED',
  );
  ok(await w.admin.post(`/attendees/${grown.id}/guardian/remove`, {}));
  family = ok(await w.admin.get(`/attendees/${parent.id}`)).household;
  assert.equal(family.length, 0);
  expectError(await w.admin.post(`/attendees/${grown.id}/guardian/remove`, {}), 'NOT_FOUND');
});

test('erasing finds the name, sex and reason in a saved report by column name, wherever they are', async () => {
  const csv =
    '\uFEFFChurch ID,Approval reason,Sex,Session,First name,Last name\r\n' +
    'CH-A,"said ""hi"",\nlate",Female,Morning,Ana,Reyes\r\n' +
    'CH-B,,Male,Morning,Ben,Cruz\r\n';
  const { rows } = await w.owner.query('SELECT forget_in_csv($1, $2) AS out', [csv, 'CH-A']);
  assert.equal(
    rows[0].out,
    '\uFEFFChurch ID,Approval reason,Sex,Session,First name,Last name\r\n' +
      'CH-A,,,Morning,Removed,person\r\n' +
      'CH-B,,Male,Morning,Ben,Cruz\r\n',
  );
});

test('people without male or female recorded can be found and filled in one at a time', async () => {
  const p = await newPerson();
  const missing = async () =>
    ok(await w.admin.get('/attendees?show=no-sex')).items.map((a: { id: string }) => a.id);
  assert.ok((await missing()).includes(p.id));
  ok(await w.admin.send('PUT', `/attendees/${p.id}/sex`, { sex: 'female' }));
  assert.ok(!(await missing()).includes(p.id));
  assert.equal(ok(await w.admin.get(`/attendees/${p.id}`)).sex, 'female');
  assert.equal((await w.admin.send('PUT', `/attendees/${p.id}/sex`, { sex: 'other' })).status, 400);
});
