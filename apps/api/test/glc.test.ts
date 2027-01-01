import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { type Client, createWorld, expectError, inHours, ok, person, type World } from './harness.js';

let w: World;
let naic: string;
let courseId: string;
type Staff = Awaited<ReturnType<World['staff']>>;
let head: Staff;
let outsider: Staff;

before(async () => {
  w = await createWorld();
  naic = await w.place('CCF Naic', 'NC');
  head = await w.staff('GLC Head');
  outsider = await w.staff('GLC Head', { home: naic });
  courseId = ok(await w.admin.post('/glc/courses', course())).id;
});
after(() => w.close());

const course = (changes = {}) => ({
  name: 'Foundations',
  description: null,
  position: 9,
  requirements: ['Book 1', 'Testimony'],
  minAttendance: 50,
  isActive: true,
  ...changes,
});
const session = (hour: number, changes = {}) => ({
  topic: 'Lesson',
  startsAt: inHours(hour),
  endsAt: inHours(hour + 2),
  ...changes,
});
const glcClass = (changes = {}) => ({
  courseId,
  branchId: w.main.id,
  name: 'Foundations batch 1',
  sessions: [session(-48), session(-24), session(24), session(48)],
  ...changes,
});
const start = async (by: Client = head.client, changes = {}) =>
  ok(await by.post('/glc/classes', glcClass(changes))).id as string;
const someone = async (branchId = w.main.id) => ok(await w.admin.post('/attendees', person({ branchId })));

test('courses: everyone signed in reads them, only the whole church changes them', async () => {
  const list = ok(await head.client.get('/glc/courses'));
  assert.deepEqual(
    list.map((c: { name: string }) => c.name),
    ['GLC 1', 'GLC 2', 'GLC 3', 'Foundations'],
  );
  const { client } = await w.staff('Satellite Administrator');
  expectError(await client.post('/glc/courses', course({ name: 'Mine' })), 'FORBIDDEN');
  expectError(await w.admin.post('/glc/courses', course({ name: 'foundations' })), 'CONFLICT');
  const id = ok(await w.admin.post('/glc/courses', course({ name: 'Extra' }))).id;
  ok(await w.admin.send('PUT', `/glc/courses/${id}`, course({ name: 'Extra', isActive: false })));
  expectError(await head.client.post('/glc/classes', glcClass({ courseId: id })), 'NOT_FOUND');
  expectError(await w.admin.send('PUT', `/glc/courses/${w.main.id}`, course({ name: 'Other' })), 'NOT_FOUND');
});

test('a class is only seen and changed at its own satellite', async () => {
  const id = await start();
  const student = await someone();
  ok(await head.client.post(`/glc/classes/${id}/students`, { attendeeId: student.id }));
  assert.ok(ok(await head.client.get('/glc/classes')).some((c: { id: string }) => c.id === id));
  assert.deepEqual(ok(await outsider.client.get('/glc/classes')), []);
  expectError(await outsider.client.get(`/glc/classes/${id}`), 'NOT_FOUND');
  expectError(await outsider.client.send('PUT', `/glc/classes/${id}`, glcClass()), 'NOT_FOUND');
  expectError(await outsider.client.post(`/glc/classes/${id}/status`, { status: 'cancelled' }), 'NOT_FOUND');
  expectError(await outsider.client.post('/glc/classes', glcClass()), 'NOT_FOUND');
  const { client } = await w.staff('Check-in Personnel');
  expectError(await client.get('/glc/classes'), 'FORBIDDEN');
  expectError(await client.get(`/glc/classes/${id}`), 'FORBIDDEN');
});

test('the location and the teacher have to belong to the class', async () => {
  const place = (branchId: string, name: string) =>
    w.admin.post('/locations', { name, address: 'First floor', isActive: true, branchId });
  const [here, church, there] = [
    ok(await place(w.main.id, 'Room 1')).id,
    ok(await place(w.church.id, 'Center')).id,
    ok(await place(naic, 'Naic hall')).id,
  ];
  // GLC heads can also open the list of locations to choose from.
  assert.ok(ok(await head.client.get('/locations')).some((l: { id: string }) => l.id === here));
  expectError(await head.client.post('/glc/classes', glcClass({ locationId: there })), 'NOT_FOUND');
  const id = await start(head.client, { locationId: church });
  const where = async () => ok(await head.client.get(`/glc/classes/${id}`)).locationText;
  assert.equal(await where(), 'Center, First floor');
  ok(await w.admin.send('PATCH', `/locations/${church}`, { name: 'Tower', address: null, isActive: true }));
  assert.equal(await where(), 'Tower');

  const [teacher, stranger] = [await someone(), await someone(naic)];
  const save = (by: Client, changes: object) =>
    by.send('PUT', `/glc/classes/${id}`, glcClass({ sessions: [session(24)], ...changes }));
  expectError(await save(head.client, { teacherId: stranger.id }), 'NOT_FOUND');
  ok(await save(head.client, { teacherId: teacher.id, locationId: here }));
  ok(await save(w.admin, { teacherId: stranger.id }));
  ok(await save(head.client, { teacherId: stranger.id, name: 'New name' }));
  const now = ok(await head.client.get(`/glc/classes/${id}`));
  assert.equal(now.name, 'New name');
  assert.equal(now.teacherId, stranger.id);
  assert.equal(now.locationText, null);
});

test('enrolling: own people by search, anyone by their card, and once', async () => {
  const id = await start();
  const [own, other] = [await someone(), await someone(naic)];
  const enroll = (body: object) => head.client.post(`/glc/classes/${id}/students`, body);
  assert.equal(ok(await enroll({ attendeeId: own.id })).displayName, own.displayName);
  expectError(await enroll({ attendeeId: own.id }), 'ALREADY_ENROLLED');
  expectError(await enroll({ attendeeId: other.id }), 'ID_NOT_FOUND');
  expectError(await enroll({ credential: 'NC-00000-00000-1' }), 'ID_NOT_FOUND');
  ok(await enroll({ credential: other.churchId }));
  expectError(await enroll({ credential: other.token }), 'ALREADY_ENROLLED');

  const { students, studentCount } = ok(await head.client.get(`/glc/classes/${id}`));
  assert.equal(studentCount, 2);
  const seen = (attendeeId: string) =>
    students.find((s: { attendeeId: string }) => s.attendeeId === attendeeId).otherSatellite;
  assert.equal(seen(own.id), null);
  assert.equal(seen(other.id), 'CCF Naic');

  ok(await head.client.post(`/glc/classes/${id}/enrollment`, { attendeeId: own.id, status: 'dropped' }));
  assert.equal(ok(await head.client.get(`/glc/classes/${id}`)).studentCount, 1);
  ok(await enroll({ attendeeId: own.id }));
});

test('attendance, completing a course, and what the student sees', async () => {
  const student = await w.staff('Volunteer', { home: naic });
  const id = await start();
  const [record] = (
    await w.owner.query('SELECT church_id FROM attendees WHERE id = $1', [student.attendeeId])
  ).rows;
  ok(await head.client.post(`/glc/classes/${id}/students`, { credential: record.church_id }));
  const { sessions } = ok(await head.client.get(`/glc/classes/${id}`));
  const attend = (n: number, attendeeIds: string[]) =>
    head.client.post(`/glc/classes/${id}/attendance`, { sessionId: sessions[n].id, attendeeIds });
  const enrollment = (body: object) =>
    head.client.post(`/glc/classes/${id}/enrollment`, { attendeeId: student.attendeeId, ...body });

  expectError(await attend(0, [(await someone()).id]), 'NOT_FOUND');
  expectError(await attend(3, [student.attendeeId]), 'INVALID_TRANSITION');
  const other = await start();
  const elsewhere = ok(await head.client.get(`/glc/classes/${other}`)).sessions[0].id;
  expectError(
    await head.client.post(`/glc/classes/${id}/attendance`, { sessionId: elsewhere, attendeeIds: [] }),
    'NOT_FOUND',
  );
  ok(await attend(0, [student.attendeeId]));
  expectError(await enrollment({ requirementsDone: ['Something else'] }), 'VALIDATION_FAILED');
  ok(await enrollment({ requirementsDone: ['Book 1', 'Testimony'] }));
  expectError(await enrollment({ status: 'completed' }), 'NOT_FINISHED'); // 1 of 4 sessions, and 50% is needed
  ok(await attend(1, [student.attendeeId]));
  ok(await attend(1, []));
  expectError(await enrollment({ status: 'completed' }), 'NOT_FINISHED');
  ok(await attend(1, [student.attendeeId]));
  ok(await enrollment({ requirementsDone: ['Book 1'] }));
  expectError(await enrollment({ status: 'completed' }), 'NOT_FINISHED');
  ok(await enrollment({ status: 'completed', requirementsDone: ['Book 1', 'Testimony'] }));

  const [mine] = ok(await student.client.get('/my/glc'));
  assert.equal(mine.satelliteName, w.main.name);
  assert.equal(mine.status, 'completed');
  assert.ok(mine.completedAt);
  assert.deepEqual([mine.attended, mine.held, mine.sessionCount], [2, 2, 4]);
  assert.deepEqual(ok(await outsider.client.get('/my/glc')), []);

  // Dropping out keeps what was attended, also when the list is saved again.
  ok(await enrollment({ status: 'dropped' }));
  ok(await attend(0, []));
  assert.equal(ok(await student.client.get('/my/glc'))[0].attended, 2);
});

test('completing anyway is written down', async () => {
  const id = await start();
  const student = await someone();
  ok(await head.client.post(`/glc/classes/${id}/students`, { attendeeId: student.id }));
  ok(
    await head.client.post(`/glc/classes/${id}/enrollment`, {
      attendeeId: student.id,
      status: 'completed',
      anyway: true,
    }),
  );
  const { rows } = await w.owner.query(
    `SELECT branch_id FROM audit_logs WHERE entity_id = $1 AND action = 'glc_class.completed_anyway'`,
    [id],
  );
  assert.deepEqual(rows, [{ branch_id: w.main.id }]);
});

test('dates with attendance stay, and a finished or cancelled class is closed for changes', async () => {
  const id = await start();
  const student = await someone();
  ok(await head.client.post(`/glc/classes/${id}/students`, { attendeeId: student.id }));
  const { sessions } = ok(await head.client.get(`/glc/classes/${id}`));
  ok(
    await head.client.post(`/glc/classes/${id}/attendance`, {
      sessionId: sessions[0].id,
      attendeeIds: [student.id],
    }),
  );
  const save = (list: object[]) =>
    head.client.send('PUT', `/glc/classes/${id}`, glcClass({ sessions: list }));
  expectError(await save(sessions.slice(1)), 'SESSION_IN_USE');
  expectError(await save([...sessions, session(72, { id: w.main.id })]), 'NOT_FOUND');
  ok(await save([sessions[0], session(72)]));
  assert.equal(ok(await head.client.get(`/glc/classes/${id}`)).sessions.length, 2);

  const status = (to: string) => head.client.post(`/glc/classes/${id}/status`, { status: to });
  expectError(await status('open'), 'INVALID_TRANSITION');
  for (const closed of ['finished', 'cancelled']) {
    ok(await status(closed));
    expectError(await save([sessions[0]]), 'INVALID_TRANSITION');
    expectError(
      await head.client.post(`/glc/classes/${id}/students`, { attendeeId: (await someone()).id }),
      'INVALID_TRANSITION',
    );
    expectError(
      await head.client.post(`/glc/classes/${id}/enrollment`, { attendeeId: student.id, status: 'dropped' }),
      'INVALID_TRANSITION',
    );
    const ids = async (when: string) =>
      ok(await head.client.get(`/glc/classes?when=${when}`)).map((c: { id: string }) => c.id);
    assert.ok((await ids('past')).includes(id) && !(await ids('now')).includes(id));
    ok(await status('open'));
  }
});

test('classes show in the calendar of their heads and students only, and finishing one shows on the person', async () => {
  const id = await start(head.client, { name: 'Calendar class' });
  const student = await w.staff('Volunteer', { home: naic });
  ok(await w.admin.post(`/glc/classes/${id}/students`, { attendeeId: student.attendeeId }));
  const seen = async (by: Client) =>
    ok(await by.get(`/event-calendar?from=${inHours(-72)}&to=${inHours(72)}`)).filter(
      (e: { glcClassId: string | null }) => e.glcClassId === id,
    ).length;
  assert.deepEqual([await seen(head.client), await seen(student.client)], [4, 4]);
  assert.equal(await seen(outsider.client), 0);

  const finished = async () =>
    ok(await w.admin.get('/attendees?show=glc-done')).items.some(
      (p: { id: string }) => p.id === student.attendeeId,
    );
  assert.equal(await finished(), false);
  ok(
    await head.client.post(`/glc/classes/${id}/enrollment`, {
      attendeeId: student.attendeeId,
      status: 'completed',
      anyway: true,
    }),
  );
  assert.equal(await finished(), true);
  ok(await head.client.post(`/glc/classes/${id}/status`, { status: 'cancelled' }));
  assert.equal(await seen(head.client), 0);
});

test('an administrator writes down a course someone finished before the app, and takes it back', async () => {
  const p = await someone();
  const glc = async () =>
    ok(await w.admin.get(`/attendees/${p.id}`)).glc as { status: string; completedAt: string }[];
  expectError(
    await outsider.client.send('PUT', `/attendees/${p.id}/glc`, { courseId, finished: true }),
    'NOT_FOUND',
  );
  ok(
    await w.admin.send('PUT', `/attendees/${p.id}/glc`, {
      courseId,
      finished: true,
      finishedOn: '2024-05-01',
    }),
  );
  const [done] = await glc();
  assert.equal(done!.status, 'completed');
  assert.ok(done!.completedAt.startsWith('2024-05-01T04:00'));
  const found = ok(await w.admin.get('/attendees?show=glc-done')).items.map((a: { id: string }) => a.id);
  assert.ok(found.includes(p.id));
  // It is no class anyone runs.
  const classes = ok(await w.admin.get('/glc/classes?when=past')) as { name: string }[];
  assert.ok(!classes.some((c) => c.name.includes('before the app')));
  ok(await w.admin.send('PUT', `/attendees/${p.id}/glc`, { courseId, finished: false }));
  assert.deepEqual(await glc(), []);
});
