import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, guardian, inHours, ok, PASSWORD, person, type World } from './harness.js';

let w: World;
before(async () => void (w = await createWorld()));
after(() => w.close());

const stage = async (name: string) =>
  (ok(await w.admin.get('/life-stages')) as { id: string; name: string }[]).find((s) => s.name === name)!;
const roleId = async (name: string) =>
  (ok(await w.admin.get('/roles')) as { id: string; name: string }[]).find((r) => r.name === name)!.id;

/** Someone with one role at the main satellite, limited as given. */
async function limited(
  role: string,
  limit: { ministryId?: string | null; lifeStageId?: string | null; locationId?: string | null },
) {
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
  const { client } = await limited('Check-in Personnel', { lifeStageId: kids.id });

  assert.ok(ok(await client.get(`/events/${theirs.id}`)).may.includes('checkin.perform'));
  assert.ok(!ok(await client.get(`/events/${other.id}`)).may.includes('checkin.perform'));
  const listed = ok(await client.get('/events')).items as { id: string; assigned: boolean }[];
  assert.equal(listed.find((e) => e.id === theirs.id)?.assigned, true);
  assert.notEqual(listed.find((e) => e.id === other.id)?.assigned, true);

  // What a limit cannot narrow does not count at all.
  const records = await limited('Registration Personnel', { lifeStageId: kids.id });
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
          limit: { ministryId: '00000000-0000-4000-8000-000000000000' },
        },
      ],
    }),
    'VALIDATION_FAILED',
  );
});

test('someone who makes events only through a limit makes them inside it', async () => {
  const kids = await stage('NXTGEN');
  const { client } = await limited('Ministry Head', { lifeStageId: kids.id });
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
      limit: { lifeStageId: (await stage('NXTGEN')).id },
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
  const ownKidsEvent = await w.event(head.client, { name: 'Kids Camp' });
  assert.ok(ok(await head.client.get(`/events/${ownKidsEvent.id}`)).may.includes('nxtgen.checkin'));
  ok(
    await w.admin.post('/auth/view-as', {
      roleId: null,
      branchId: w.main.id,
      limit: { ministryId: kids.id },
    }),
  );
  const testing = ok(await w.admin.get('/auth/me'));
  assert.equal(testing.viewingAs.role, 'Head of NXTGEN');
  assert.ok(testing.permissions.includes('attendee.minors'));
  assert.ok(testing.permissions.includes('nxtgen.checkin'));
  assert.ok(testing.debug.ministries.some((m: { id: string }) => m.id === kids.id));
  ok(await w.admin.post('/auth/view-as/stop'));
});

test('Life Stage Head oversees every event of their life stage, and NxtGen Lead handles child records and check-in', async () => {
  const across = await stage('Across');
  const elevate = await stage('Elevate');
  const adminAcross = await w.event(w.admin, { name: 'Across Conference', lifeStageId: across.id });
  const adminElevate = await w.event(w.admin, { name: 'Elevate Night', lifeStageId: elevate.id });

  const { client: acrossHead } = await limited('Life Stage Head', { lifeStageId: across.id });
  assert.ok(ok(await acrossHead.get(`/events/${adminAcross.id}`)).may.includes('event.manage'));
  assert.ok(!ok(await acrossHead.get(`/events/${adminElevate.id}`)).may.includes('event.manage'));
  const made = await w.event(acrossHead, { name: 'Across Workshop', lifeStageId: null }, false);
  assert.equal(ok(await w.admin.get(`/events/${made.id}`)).lifeStage?.name, 'Across');

  // NxtGen Lead sees minors and runs NxtGen check-in by name, without seeing adult profiles.
  const nxtLead = await w.staff('NxtGen Lead');
  const child = ok(await w.admin.post('/attendees', person({ birthDate: '2019-04-04', guardian })));
  const adult = ok(await w.admin.post('/attendees', person()));
  ok(await nxtLead.client.get(`/attendees/${child.id}`));
  expectError(await nxtLead.client.get(`/attendees/${adult.id}`), 'NOT_FOUND');
  const nxtEv = await w.event(w.admin, { name: 'NXTGEN Sunday', lifeStageId: (await stage('NXTGEN')).id });
  const may = ok(await nxtLead.client.get(`/events/${nxtEv.id}`)).may as string[];
  assert.ok(may.includes('nxtgen.checkin'));
  assert.ok(may.includes('checkin.by_name'));

  // Limiting a role in a way that leaves it with no permissions is refused.
  const fresh = ok(await w.admin.post('/attendees', person({ branchId: w.main.id }))).id;
  for (const [role, limit] of [
    ['Care Team', { lifeStageId: across.id }],
    ['Facilities Manager', { lifeStageId: across.id }],
    ['GLC Head', { lifeStageId: across.id }],
  ] as const) {
    expectError(
      await w.admin.post('/users', {
        email: `dead-${role.replace(/\W+/g, '').toLowerCase()}@example.test`,
        attendeeId: fresh,
        roles: [{ roleId: await roleId(role), branchId: w.main.id, limit }],
      }),
      'VALIDATION_FAILED',
    );
  }
});

test('a Life Stage Head manages ministries in their life stage, and Core Team members run their assigned ministry and life-stage events', async () => {
  const elevate = await stage('Elevate');
  const b1g = await stage('B1G');
  const ministries = ok(await w.admin.get('/ministries')) as { id: string; name: string; branchId: string }[];
  const b1gMin = ministries.find((m) => m.name === 'B1G' && m.branchId === w.main.id)!;
  const generalUshers = ministries.find((m) => m.name === 'Ushers' && m.branchId === w.main.id)!;

  // 1. Life Stage Head (Elevate) creates two Elevate ministries; both auto-tag to Elevate.
  const { client: elvHead } = await limited('Life Stage Head', { lifeStageId: elevate.id });
  const elvMusic = ok(
    await elvHead.post('/ministries', {
      name: 'Elevate Music',
      roles: ['Elevate Vocals', 'Elevate Guitar'],
      branchId: w.main.id,
      lifeStageId: null,
    }),
  );
  const elvUshers = ok(
    await elvHead.post('/ministries', {
      name: 'Elevate Ushers',
      roles: ['Elevate Usher'],
      branchId: w.main.id,
    }),
  );
  assert.equal(ok(await elvHead.get(`/ministries/${elvMusic.id}`)).lifeStageId, elevate.id);
  // Cannot edit B1G or general Ushers, and cannot move Elevate Music to another life stage.
  expectError(
    await elvHead.send('PATCH', `/ministries/${b1gMin.id}`, { name: 'B1G', roles: ['B1G host'] }),
    'FORBIDDEN',
  );
  expectError(
    await elvHead.send('PATCH', `/ministries/${generalUshers.id}`, { name: 'Ushers', roles: ['Usher'] }),
    'FORBIDDEN',
  );
  expectError(
    await elvHead.send('PATCH', `/ministries/${elvMusic.id}`, {
      name: 'Elevate Music',
      roles: ['Elevate Vocals', 'Elevate Guitar'],
      lifeStageId: b1g.id,
    }),
    'FORBIDDEN',
  );

  // 2. Core Team member assigned to Elevate Music manages Elevate Music and works on Elevate events, not others.
  const { client: musicCore } = await limited('Core Team', { ministryId: elvMusic.id });
  const elvEvent = await w.event(elvHead, { name: 'Elevate Friday' });
  const b1gEvent = await w.event(w.admin, { name: 'B1G Night', lifeStageId: b1g.id });

  const elvMay = ok(await musicCore.get(`/events/${elvEvent.id}`)).may as string[];
  assert.ok(elvMay.includes('volunteer.manage'));
  assert.ok(elvMay.includes('checkin.perform'));
  assert.ok(elvMay.includes('registration.manage'));
  assert.ok(!elvMay.includes('event.manage'));
  assert.deepEqual(ok(await musicCore.get(`/events/${b1gEvent.id}`)).may, []);

  // Can manage Elevate Music (and approve join requests), but cannot edit Elevate Ushers or create ministries.
  ok(await musicCore.get(`/ministries/${elvMusic.id}`));
  expectError(
    await musicCore.send('PATCH', `/ministries/${elvUshers.id}`, {
      name: 'Elevate Ushers',
      roles: ['Elevate Usher'],
    }),
    'FORBIDDEN',
  );
  expectError(
    await musicCore.post('/ministries', { name: 'Unauthorized', roles: ['X'], branchId: w.main.id }),
    'NOT_FOUND',
  );

  const applicant = await w.staff('Volunteer');
  ok(await applicant.client.post(`/ministries/${elvMusic.id}/join`, { roles: ['Elevate Vocals'] }));
  const [req] = ok(await musicCore.get('/join-requests')) as { id: string; attendeeId: string }[];
  assert.equal(req?.attendeeId, applicant.attendeeId);
  ok(await musicCore.post(`/join-requests/${req!.id}/decision`, { approve: true }));
  assert.ok(
    (ok(await elvHead.get(`/ministries/${elvMusic.id}`)).members as { attendeeId: string }[]).some(
      (m) => m.attendeeId === applicant.attendeeId,
    ),
  );
});

test('ministry head with a life stage is scoped to that life stage, and with no life stage applies to the whole satellite', async () => {
  const nxtgen = await stage('NXTGEN');
  const elevate = await stage('Elevate');
  const ministries = ok(await w.admin.get('/ministries')) as {
    id: string;
    name: string;
    branchId: string;
  }[];
  const music = ministries.find((m) => m.name === 'Music' && m.branchId === w.main.id)!;
  const ushers = ministries.find((m) => m.name === 'Ushers' && m.branchId === w.main.id)!;
  const nxtgenMin = ministries.find((m) => m.name === 'NXTGEN' && m.branchId === w.main.id)!;

  const nxtEvent = await w.event(w.admin, { name: 'NXTGEN Music Night', lifeStageId: nxtgen.id });
  const elvEvent = await w.event(w.admin, { name: 'Elevate Music Night', lifeStageId: elevate.id });
  const sundayEvent = await w.event(w.admin, { name: 'Sunday Service', lifeStageId: null });
  const month = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 7);

  // 1. Ministry Head for Music + NXTGEN: manages Music, events & schedule scoped to NXTGEN only.
  const { client: nxtMusicHead } = await limited('Ministry Head', {
    ministryId: music.id,
    lifeStageId: nxtgen.id,
  });
  ok(await nxtMusicHead.get(`/ministries/${music.id}`));
  expectError(await nxtMusicHead.get(`/ministries/${ushers.id}`), 'FORBIDDEN');
  // Cannot delete a ministry they do not have satellite/life-stage creation rights for.
  expectError(await nxtMusicHead.post(`/ministries/${music.id}/delete`), 'FORBIDDEN');
  // New events are forced to NXTGEN, and they can search attendees by name (supporting permission kept).
  const made = await w.event(nxtMusicHead, { name: 'Kids Choir', lifeStageId: null }, false);
  assert.equal(ok(await w.admin.get(`/events/${made.id}`)).lifeStage?.name, 'NXTGEN');
  const schedNxt = ok(await nxtMusicHead.get(`/ministries/${music.id}/schedule?month=${month}`)) as {
    sessions: { eventId: string }[];
  };
  assert.ok(schedNxt.sessions.some((s) => s.eventId === nxtEvent.id));
  assert.ok(!schedNxt.sessions.some((s) => s.eventId === elvEvent.id));
  assert.ok(!schedNxt.sessions.some((s) => s.eventId === sundayEvent.id));

  // 2. Ministry Head for Music with NO life stage: manages Music, events & schedule cover the whole satellite.
  const { client: satMusicHead } = await limited('Ministry Head', { ministryId: music.id });
  ok(await satMusicHead.get(`/ministries/${music.id}`));
  expectError(await satMusicHead.get(`/ministries/${ushers.id}`), 'FORBIDDEN');
  // Can create events for any life stage (e.g. Elevate) without being forced to null.
  const madeSat = await w.event(satMusicHead, { name: 'Worship Night', lifeStageId: elevate.id }, false);
  assert.equal(ok(await w.admin.get(`/events/${madeSat.id}`)).lifeStage?.name, 'Elevate');
  const schedSat = ok(await satMusicHead.get(`/ministries/${music.id}/schedule?month=${month}`)) as {
    sessions: { eventId: string }[];
  };
  assert.ok(schedSat.sessions.some((s) => s.eventId === nxtEvent.id));
  assert.ok(schedSat.sessions.some((s) => s.eventId === elvEvent.id));
  assert.ok(schedSat.sessions.some((s) => s.eventId === sundayEvent.id));

  // 3. Debug mode: Head of Music for NXTGEN gets children's permissions and NXTGEN scope; Head of Music alone gets whole satellite.
  ok(
    await w.admin.post('/auth/view-as', {
      roleId: null,
      branchId: w.main.id,
      limit: { ministryId: music.id, lifeStageId: nxtgen.id },
    }),
  );
  const asNxtMusic = ok(await w.admin.get('/auth/me'));
  assert.deepEqual(asNxtMusic.viewingAs, { role: 'Head of Music', place: w.main.name, limit: 'NXTGEN' });
  assert.ok(asNxtMusic.permissions.includes('attendee.minors'));
  assert.ok(asNxtMusic.permissions.includes('nxtgen.checkin'));
  assert.ok(asNxtMusic.permissions.includes('ministry.manage'));
  ok(await w.admin.post('/auth/view-as/stop'));

  // 4. Conflicting ministry (NXTGEN) + life stage (Elevate) is refused.
  expectError(
    await w.admin.post('/auth/view-as', {
      roleId: null,
      branchId: w.main.id,
      limit: { ministryId: nxtgenMin.id, lifeStageId: elevate.id },
    }),
    'VALIDATION_FAILED',
  );

  // 5. Supporting permissions: limited roles can search by name and NxtGen Lead limited to NXTGEN keeps attendee.minors.
  const target = ok(await w.admin.post('/attendees', person({ firstName: 'Zephaniah', lastName: 'Lim' })));
  const foundByHead = ok(await nxtMusicHead.get('/attendee-lookup?q=Zephaniah')) as { id: string }[];
  assert.ok(foundByHead.some((p) => p.id === target.id));
  const { client: limitedNxtLead } = await limited('NxtGen Lead', { lifeStageId: nxtgen.id });
  const child = ok(await w.admin.post('/attendees', person({ birthDate: '2019-06-06', guardian })));
  ok(await limitedNxtLead.get(`/attendees/${child.id}`));

  // 6. Satellite Administrator can assign NxtGen Lead (holds attendee.minors).
  const satAdmin = await w.staff('Satellite Administrator');
  const freshPerson = ok(await w.admin.post('/attendees', person({ branchId: w.main.id })));
  ok(
    await satAdmin.client.post('/users', {
      email: 'nxtlead-by-sat@example.test',
      attendeeId: freshPerson.id,
      roles: [
        { roleId: await roleId('NxtGen Lead'), branchId: w.main.id, limit: { lifeStageId: nxtgen.id } },
      ],
    }),
  );
});

test('heading a ministry of a life stage puts someone on the core team of that life stage only', async () => {
  const elevate = await stage('Elevate');
  const b1g = await stage('B1G');
  const band = ok(
    await w.admin.post('/ministries', {
      name: 'Elevate Band',
      roles: ['Elevate Band Vocals'],
      branchId: w.main.id,
      lifeStageId: elevate.id,
    }),
  );
  const head = await w.staff('Volunteer');
  ok(
    await w.admin.send('PUT', `/ministries/${band.id}/members`, {
      attendeeId: head.attendeeId,
      roles: [],
      isHead: true,
    }),
  );
  const elevateEvent = await w.event(w.admin, { name: 'Elevate Core', lifeStageId: elevate.id });
  const b1gEvent = await w.event(w.admin, { name: 'B1G Core', lifeStageId: b1g.id });
  const mine = ok(await head.client.get(`/events/${elevateEvent.id}`)).may as string[];
  assert.ok(mine.includes('event.all'));
  assert.ok(mine.includes('volunteer.manage'));
  assert.deepEqual(ok(await head.client.get(`/events/${b1gEvent.id}`)).may, []);
});

test('an event without check-in gets a head count by hand, for dates that have started', async () => {
  const service = await w.event(w.admin, {
    name: 'Sunday Service',
    sessions: [{ startsAt: inHours(-1), endsAt: inHours(2) }],
    regClosesAt: inHours(1),
  });
  const options = { registration: false, checkin: false, checkout: false };
  const session = ok(await w.admin.get(`/events/${service.id}`)).sessions[0].id as string;
  const path = `/events/${service.id}/sessions/${session}/headcount`;
  const counted = {
    male: 40,
    female: 55,
    firstTimersMale: 3,
    firstTimersFemale: 5,
    newBelievers: 2,
    notes: 'Rainy morning',
  };
  // With check-in on, people are counted by it.
  expectError(await w.admin.send('PUT', path, counted), 'VALIDATION_FAILED');
  ok(await w.admin.send('PUT', `/events/${service.id}/options`, options));

  const desk = await w.staff('Check-in Personnel');
  ok(await desk.client.send('PUT', path, counted));
  // First-timers are among the people counted.
  expectError(await desk.client.send('PUT', path, { ...counted, firstTimersMale: 41 }), 'VALIDATION_FAILED');
  const [saved] = ok(await w.admin.get(`/events/${service.id}/headcounts`));
  assert.deepEqual(
    [saved.male, saved.female, saved.firstTimersMale, saved.firstTimersFemale],
    [40, 55, 3, 5],
  );
  assert.equal(saved.notes, 'Rainy morning');
  // Counting again corrects it.
  ok(await desk.client.send('PUT', path, { ...counted, male: 42 }));
  assert.equal(ok(await w.admin.get(`/events/${service.id}/headcounts`))[0].male, 42);

  // It shows in the reports.
  const summary = ok(await w.admin.get(`/events/${service.id}/reports/summary?session=${session}`));
  assert.deepEqual([summary.attended.total, summary.attended.male, summary.firstTimers.total], [97, 42, 8]);
  assert.equal(ok(await w.admin.get(`/events/${service.id}/reports/dates`))[0].attended, 97);

  // Someone with no part in the event cannot count, and a date that has not started cannot be counted.
  const plain = await w.staff('Volunteer');
  assert.ok([403, 404].includes((await plain.client.send('PUT', path, counted)).status));
  const later = await w.event(w.admin, { name: 'Next week' });
  await w.admin.send('PUT', `/events/${later.id}/options`, options);
  const next = ok(await w.admin.get(`/events/${later.id}`)).sessions[0].id as string;
  expectError(
    await w.admin.send('PUT', `/events/${later.id}/sessions/${next}/headcount`, counted),
    'VALIDATION_FAILED',
  );
});

/** Like {@link limited}, at any place, and with the person's record. */
async function limitedAt(role: string, branchId: string, limit?: object, home = branchId) {
  const email = `scoped${Math.random().toString(36).slice(2)}@example.test`;
  const record = ok(await w.admin.post('/attendees', person({ branchId: home })));
  const link = ok(
    await w.admin.post('/users', {
      email,
      attendeeId: record.id,
      roles: [{ roleId: await roleId(role), branchId, limit }],
    }),
  );
  const client = w.anon();
  ok(await client.post('/auth/password/set', { token: link.token, password: PASSWORD }));
  ok(await client.login(email));
  const [{ full_name: name }] = (await w.owner.query('SELECT full_name FROM users WHERE id = $1', [link.id]))
    .rows;
  return { client, id: link.id as string, attendeeId: record.id as string, name: name as string };
}

test('the satellite report goes only to pastors who see the whole satellite', async () => {
  const { id: music } = ok(
    await w.admin.post('/ministries', {
      name: 'Report Music',
      roles: ['Report Singer'],
      branchId: w.main.id,
    }),
  );
  const scoped = await limitedAt('Pastor', w.main.id, { ministryId: music });
  expectError(await scoped.client.get('/analytics/reports'), 'FORBIDDEN');
  const removed = await limitedAt('Pastor', w.main.id);
  ok(
    await w.admin.post(`/users/${removed.id}/exceptions`, {
      permission: 'analytics.view',
      branchId: w.main.id,
      allow: false,
    }),
  );
  const whole = await limitedAt('Pastor', w.main.id);
  const reports = ok(await w.admin.get('/analytics/reports')) as { id: string; recipients: string[] }[];
  const to = reports.find((r) => r.id === w.main.id)!.recipients;
  assert.ok(to.includes(whole.name));
  assert.ok(!to.includes(scoped.name));
  assert.ok(!to.includes(removed.name));
});

test('a Core Team member cannot make themselves, or anyone, head of a life stage ministry', async () => {
  const elevate = await stage('Elevate');
  const { id: band } = ok(
    await w.admin.post('/ministries', {
      name: 'Core Band',
      roles: ['Core Singer'],
      branchId: w.main.id,
      lifeStageId: elevate.id,
    }),
  );
  const core = await limitedAt('Core Team', w.main.id, { ministryId: band });
  const friend = await w.staff('Volunteer');
  for (const attendeeId of [core.attendeeId, friend.attendeeId])
    expectError(
      await core.client.send('PUT', `/ministries/${band}/members`, { attendeeId, roles: [], isHead: true }),
      'FORBIDDEN',
    );
  // The page offers neither choosing heads nor deleting it, nor a new ministry.
  const shown = ok(await core.client.get(`/ministries/${band}`));
  assert.deepEqual([shown.manages, shown.deletable], [false, false]);
  const me = ok(await core.client.get('/auth/me'));
  assert.equal(me.places.find((p: { id: string }) => p.id === w.main.id)?.makesMinistries, false);
  assert.ok(ok(await w.admin.get(`/ministries/${band}`)).deletable);
  // Adding members stays theirs.
  ok(
    await core.client.send('PUT', `/ministries/${band}/members`, {
      attendeeId: friend.attendeeId,
      roles: ['Core Singer'],
    }),
  );
});

test('a role given at a hub for one ministry reaches only that ministry’s satellite', async () => {
  const elevate = await stage('Elevate');
  const hub = await w.place('Scoped Hub', 'SHB', 'hub');
  const one = await w.place('Scoped One', 'SCO', 'satellite', hub);
  const two = await w.place('Scoped Two', 'SCT', 'satellite', hub);
  const { id: youth } = ok(
    await w.admin.post('/ministries', {
      name: 'One Youth',
      roles: ['One Usher'],
      branchId: one,
      lifeStageId: elevate.id,
    }),
  );
  const here = await w.event(w.admin, { name: 'One Elevate', lifeStageId: elevate.id, branchId: one });
  const there = await w.event(w.admin, { name: 'Two Elevate', lifeStageId: elevate.id, branchId: two });
  const { client } = await limitedAt('Check-in Personnel', hub, { ministryId: youth }, one);
  assert.ok((ok(await client.get(`/events/${here.id}`)).may as string[]).includes('checkin.perform'));
  const elsewhere = await client.get(`/events/${there.id}`);
  assert.ok(elsewhere.status === 404 || !(elsewhere.body.may as string[]).includes('checkin.perform'));
});

test('editing an event keeps its life stage for someone heading ministries of two life stages', async () => {
  const elevate = await stage('Elevate');
  const kids = await stage('NXTGEN');
  const head = await w.staff('Volunteer');
  for (const [name, lifeStageId] of [
    ['Two Stage Youth', elevate.id],
    ['Two Stage Kids', kids.id],
  ]) {
    const { id } = ok(
      await w.admin.post('/ministries', { name, roles: [`${name} Usher`], branchId: w.main.id, lifeStageId }),
    );
    ok(
      await w.admin.send('PUT', `/ministries/${id}/members`, {
        attendeeId: head.attendeeId,
        roles: [],
        isHead: true,
      }),
    );
  }
  for (const lifeStageId of [elevate.id, kids.id]) {
    const event = await w.event(head.client, { name: 'Their Night', lifeStageId });
    const saved = ok(await head.client.get(`/events/${event.id}`));
    ok(await head.client.send('PATCH', `/events/${event.id}`, { ...saved, name: 'Their Night, renamed' }));
    const [row] = (await w.owner.query('SELECT life_stage_id FROM events WHERE id = $1', [event.id])).rows;
    assert.equal(row.life_stage_id, lifeStageId);
  }
});
