import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { type Client, createWorld, expectError, inHours, ok, person, type World } from './harness.js';

let w: World;
before(async () => void (w = await createWorld()));
after(() => w.close());

const newPerson = async (changes = {}) => ok(await w.admin.post('/attendees', person(changes)));
const profile = async (id: string) => ok(await w.admin.get(`/attendees/${id}`));
const newGroup = async (leaderId: string, name = 'Group'): Promise<string> =>
  ok(await w.admin.post('/dgroups', { name, meeting: 'Fridays', leaderId })).id;
const add = (by: Client, group: string, attendeeId: string, move?: boolean) =>
  by.post(`/dgroups/${group}/members`, { attendeeId, move });
const patchUser = (by: Client, id: string, body: object) => by.send('PATCH', `/users/${id}`, body);
const account = async (id: string) =>
  ok(await w.admin.get('/users')).find((u: { id: string }) => u.id === id);

test('a staff account belongs to one church record and takes its name from it', async () => {
  const p = await newPerson({ firstName: 'Ana', lastName: 'Reyes' });
  const body = { email: 'ana@example.test', attendeeId: p.id, roleIds: [] };
  expectError(await w.admin.post('/users', { ...body, attendeeId: randomUUID() }), 'ID_NOT_FOUND');
  const { id } = ok(await w.admin.post('/users', body));
  expectError(await w.admin.post('/users', { ...body, email: 'b@example.test' }), 'PERSON_HAS_ACCOUNT');
  let user = await account(id);
  assert.deepEqual([user.fullName, user.attendeeId, user.churchId], ['Ana Reyes', p.id, p.churchId]);
  assert.deepEqual((await profile(p.id)).staffRoles, []);

  ok(await patchUser(w.admin, id, { fullName: 'Someone Else' }));
  assert.equal((await account(id)).fullName, 'Ana Reyes');
  const record = await profile(p.id);
  ok(await w.admin.send('PATCH', `/attendees/${p.id}`, { ...record, lastName: 'Santos' }));
  assert.equal((await account(id)).fullName, 'Ana Santos');

  const erase = { churchId: p.churchId, reason: 'Asked' };
  const refused = await w.admin.post(`/attendees/${p.id}/erase`, erase);
  expectError(refused, 'CONFLICT');
  assert.match(refused.body.title, /their page/);

  ok(await patchUser(w.admin, id, { attendeeId: null, fullName: 'Old Account' }));
  user = await account(id);
  assert.deepEqual([user.fullName, user.attendeeId, user.churchId], ['Old Account', null, null]);
  assert.equal((await profile(p.id)).staffRoles, null);
  expectError(await w.admin.post(`/attendees/${p.id}/erase`, erase), 'CONFLICT');
  const other = await newPerson({ firstName: 'Ben', lastName: 'Cruz' });
  ok(await patchUser(w.admin, id, { attendeeId: other.id }));
  assert.equal((await account(id)).fullName, 'Ben Cruz');
  ok(await w.admin.post(`/attendees/${p.id}/erase`, erase));
  expectError(await patchUser(w.admin, id, { attendeeId: p.id }), 'ID_NOT_FOUND');
});

test('erasing someone also clears their deactivated staff account', async () => {
  const s = await w.staff('D-group Leader');
  const p = await newPerson({ firstName: 'Zenaida', lastName: 'Quimpo' });
  ok(await patchUser(w.admin, s.id, { attendeeId: p.id }));
  const { email } = await account(s.id);
  const group = await newGroup(p.id, "Zenaida's group");
  const erase = { churchId: p.churchId, reason: 'Asked' };
  expectError(await w.admin.post(`/attendees/${p.id}/erase`, erase), 'CONFLICT');
  ok(await patchUser(w.admin, s.id, { status: 'inactive' }));
  ok(await w.admin.post(`/attendees/${p.id}/erase`, erase));
  assert.equal((await account(s.id)).fullName, 'Removed person');
  assert.equal(ok(await w.admin.get(`/dgroups/${group}`)).name, 'D-group without a leader');
  const { rows } = await w.owner.query(
    `SELECT (SELECT string_agg(u::text, '') FROM users u) || (SELECT string_agg(a::text, '') FROM audit_logs a) AS everything`,
  );
  assert.ok(!rows[0].everything.includes(email));
  assert.doesNotMatch(rows[0].everything, /Zenaida|Quimpo/);
});

test('someone who cannot see every D-group cannot re-link their own account', async () => {
  const { id: roleId } = ok(
    await w.admin.post('/roles', {
      name: 'Accounts and D-groups',
      permissions: ['user.manage', 'dgroup.lead'],
    }),
  );
  const s = await w.staff('Check-in Personnel');
  ok(await patchUser(w.admin, s.id, { roleIds: [roleId] }));
  const leader = await newPerson();
  expectError(await patchUser(s.client, s.id, { attendeeId: leader.id }), 'FORBIDDEN');
  expectError(await patchUser(s.client, s.id, { attendeeId: null }), 'FORBIDDEN');
  ok(await patchUser(s.client, s.id, { attendeeId: s.attendeeId }));
  const adminId = ok(await w.admin.get('/auth/me')).id;
  ok(await patchUser(w.admin, adminId, { attendeeId: leader.id }));
  ok(await patchUser(w.admin, adminId, { attendeeId: null }));
});

test('volunteers are assigned per session, with one role each', async () => {
  const minister = await w.staff('Minister Head');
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
    'attendeeId',
    'churchId',
    'displayName',
    'hasAccount',
    'role',
    'sessionId',
  ]);
  assert.equal((await profile(p.id)).volunteering.length, 2);

  ok(await minister.client.post(`${path}/remove`, { attendeeId: p.id, sessionId: morning.id }));
  expectError(
    await minister.client.post(`${path}/remove`, { attendeeId: p.id, sessionId: morning.id }),
    'NOT_FOUND',
  );
  const stranger = await w.staff('Minister Head');
  expectError(await stranger.client.get(path), 'FORBIDDEN');
  ok(await minister.client.post(`/events/${id}/actions`, { action: 'cancel' }));
  expectError(await assign([morning.id]), 'INVALID_TRANSITION');
  assert.equal((await profile(p.id)).volunteering.length, 0);
});

test('D-groups form a tree that leaders see from their own place down', async () => {
  const top = await w.staff('D-group Leader');
  const mid = await w.staff('D-group Leader');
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

  // Without a church record the account leads nothing.
  ok(await patchUser(w.admin, mid.id, { attendeeId: null }));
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
  const minister = await w.staff('Minister Head');
  const { id } = await w.event(minister.client, twoSessions());
  ok(await minister.client.send('PUT', `/events/${id}/volunteer-needs`, { needs }));
  assert.deepEqual(ok(await minister.client.get(`/events/${id}/volunteer-needs`)), needs);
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
  const assign = (attendeeId: string, role: string, sessionIds: string[]) =>
    minister.client.post(`/events/${id}/volunteers`, { attendeeId, role, sessionIds });
  const remove = (attendeeId: string, sessionId: string) =>
    minister.client.post(`/events/${id}/volunteers/remove`, { attendeeId, sessionId });
  const [first, second] = [morning.id as string, evening.id as string];
  return { minister, id, morning: first, evening: second, roster, statuses, decide, assign, remove };
};
const take = (by: Client, sessionId: string, role = 'Usher') =>
  by.post('/my/volunteering', { sessionId, role });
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
  ok(await take(v.client, e.morning, 'uSHER'));
  assert.deepEqual(await e.roster(), [[v.attendeeId, e.morning, 'Usher']]);
  assert.deepEqual(await notices(v.client), []);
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

  ok(await patchUser(w.admin, other.id, { attendeeId: null }));
  assert.deepEqual(await my(other.client), {
    linked: false,
    notices: [],
    events: [],
    assignments: [],
    open: [],
  });
  expectError(await take(other.client, e.evening), 'ACCOUNT_NOT_LINKED');

  // Started sessions and events that are not running are never offered.
  await startNow(e.evening);
  expectError(await take(v.client, e.evening), 'NOT_FOUND');
  assert.equal((await mine(v.client)).open.length, 0);
  await startNow(e.morning);
  assert.equal((await mine(v.client)).assignments.length, 1, 'still shown while it is going on');
  ok(await e.assign(v.attendeeId, 'Sound', [e.evening]));
  assert.equal((await notices(v.client)).length, 1);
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
  assert.equal(replies.filter((r) => r.status === 200).length, 3);
  assert.equal(replies.filter((r) => r.body.code === 'SLOT_FULL').length, 17);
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
  ok(await take(v.client, e.morning));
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
  const stranger = await w.staff('Minister Head');
  const path = `/volunteer-requests/${first}/decision`;
  expectError(await stranger.client.post(`/events/${e.id}${path}`, { approve: true }), 'FORBIDDEN');
  const theirs = await w.event(stranger.client);
  expectError(await stranger.client.post(`/events/${theirs.id}${path}`, { approve: true }), 'NOT_FOUND');
  expectError(await v.client.post(`/events/${e.id}${path}`, { approve: true }), 'FORBIDDEN');

  // Somebody else took the target first: nothing moves and the request keeps waiting.
  ok(await take(rival.client, e.evening));
  expectError(await e.decide(first, true), 'SLOT_FULL');
  assert.equal((await request()).status, 'pending');
  assert.deepEqual(await notices(v.client), []);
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
  assert.deepEqual(await e.statuses(), ['approved', 'approved', 'approved', 'rejected']);
  assert.deepEqual(await notices(v.client), [
    ['removed', 'Evening', 'Worship'],
    ['approved', 'Evening', 'Worship'],
    ['approved', 'Morning', 'Worship'],
    ['declined', 'Morning', 'Usher'],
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
  ok(await take(v.client, e.morning));
  const { id } = ok(await ask(v.client, e.morning, null));
  await startNow(e.morning);
  const late = await e.decide(id, true);
  expectError(late, 'CONFLICT');
  assert.match(late.body.title, /already started/);
  assert.deepEqual(await e.statuses(), ['pending']);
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
  const s = await w.staff('Minister Head');
  const p = await newPerson({ firstName: 'Quirina', lastName: 'Unico' });
  ok(await patchUser(w.admin, s.id, { attendeeId: p.id }));
  const plain = await newPerson({ firstName: 'Quirina', lastName: 'Dos' });
  const group = await newGroup((await newPerson()).id, 'Quiet');
  ok(await add(w.admin, group, p.id));
  const record = await profile(p.id);
  const save = (volunteerRoles?: string[]) =>
    w.admin.send('PATCH', `/attendees/${p.id}`, { ...record, volunteerRoles });
  ok(await save(['Usher', 'Sound']));
  ok(await save());
  const find = async (show = '') =>
    ok(await w.admin.get(`/attendees?q=Quirina&show=${show}`)).items as {
      id: string;
      dgroup: unknown;
      volunteerRoles: string[];
      staffRoles: string[] | null;
    }[];
  assert.equal((await find()).length, 2);
  for (const show of ['staff', 'volunteers'])
    assert.deepEqual(
      (await find(show)).map((x) => [x.id, x.dgroup, x.volunteerRoles, x.staffRoles]),
      [[p.id, { id: group, name: 'Quiet' }, ['Usher', 'Sound'], ['Minister Head']]],
    );
  assert.deepEqual(
    (await find('no-dgroup')).map((x) => x.id),
    [plain.id],
  );
});

test('volunteers see every upcoming event, and can be assigned and told months ahead', async () => {
  const minister = await w.staff('Minister Head');
  const v = await w.staff('Volunteer');
  const { id } = ok(
    await minister.client.post('/recurring-events', {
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
