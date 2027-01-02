import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { ReportsService } from '../src/reports/reports.service.js';
import { createWorld, expectError, guardian, inHours, ok, person, type World } from './harness.js';

let w: World;
before(async () => void (w = await createWorld()));
after(() => w.close());

test('register once, reuse the ID, check in, and get an accurate report', async () => {
  const minister = await w.staff('Ministry Head');
  const first = await w.event(minister.client);
  const anon = w.anon();
  assert.equal(ok(await anon.get(`/public/events/${first.code}`)).availability, 'open');

  const p = person({ lastName: 'Dela Cruz' });
  const { issued } = ok(await anon.post(`/public/events/${first.code}/registrations/new`, p));
  assert.match(issued.churchId, /^CH-[0-9A-Z]{5}-[0-9A-Z]{5}-[0-9A-Z]$/);
  assert.match(issued.token, /^CHV1:/);
  assert.equal(ok(await anon.post('/public/digital-id', { token: issued.token })).churchId, issued.churchId);
  expectError(await anon.post('/public/digital-id', { token: issued.churchId }), 'ID_NOT_FOUND');

  const second = await w.event(minister.client, { name: 'Sunday Service' });
  const path = `/public/events/${second.code}/registrations/returning`;
  expectError(await anon.post(path, { credential: issued.churchId, confirm: false }), 'SCAN_REQUIRED');
  const look = ok(await anon.post(path, { credential: issued.token, confirm: false }));
  assert.equal(look.status, 'confirm');
  assert.doesNotMatch(look.displayName, /Dela|Test/);
  assert.equal(ok(await anon.post(path, { credential: issued.token, confirm: true })).status, 'registered');
  expectError(await anon.post(path, { credential: issued.token, confirm: true }), 'ALREADY_REGISTERED');

  const absent = ok(await anon.post(`/public/events/${second.code}/registrations/new`, person())).issued;
  const done = ok(
    await minister.client.post(`/events/${second.id}/check-ins`, { method: 'qr', credential: issued.token }),
  );
  assert.equal(done.status, 'CHECKED_IN');
  assert.deepEqual(Object.keys(done).sort(), [
    'attendanceId',
    'checkedInAt',
    'displayName',
    'status',
    'streak',
    'volunteerRole',
  ]);
  const again = await minister.client.post(`/events/${second.id}/check-ins`, {
    method: 'barcode',
    credential: issued.churchId,
  });
  expectError(again, 'DUPLICATE_CHECKIN');
  assert.equal(again.body.checkedInAt, done.checkedInAt);
  assert.equal(again.body.checkedOutAt, undefined);
  // Scanned again on the way out: checked out, still counted; and back in if they return.
  const leaving = `/events/${second.id}/check-outs/${again.body.attendeeId}`;
  assert.ok(ok(await minister.client.post(leaving, {})).checkedOutAt);
  const out = await minister.client.post(`/events/${second.id}/check-ins`, {
    method: 'qr',
    credential: issued.token,
  });
  expectError(out, 'DUPLICATE_CHECKIN');
  assert.ok(out.body.checkedOutAt);
  assert.equal(ok(await minister.client.post(leaving, { back: true })).checkedOutAt, null);

  const totals = ok(await minister.client.get(`/events/${second.id}/dashboard`));
  assert.deepEqual(totals, {
    registered: 2,
    attendedRegistered: 1,
    notAttended: 1,
    attendedUnregistered: 0,
    attendancePercent: 50,
    pendingRequests: 0,
    satellites: [],
    kids: null,
  });
  const missing = ok(await minister.client.get(`/events/${second.id}/registrations?show=missing`)).items;
  assert.deepEqual(
    missing.map((m: { churchId: string }) => m.churchId),
    [absent.churchId],
  );
  const csv = await minister.client.get(`/events/${second.id}/reports/attendance.csv`);
  assert.equal(csv.text.trim().split('\r\n').length, 3);
  assert.match(csv.text, new RegExp(`${issued.churchId},Dela Cruz,.*,Yes,.*,Yes,`));
  const profile = ok(await w.admin.get(`/attendees/${issued.id}`));
  assert.equal(profile.history.length, 2);

  // A first-timer at a self check-in station signs up there and is checked in at once, with their new ID.
  const walkIn = { ...person(), consent: true, sex: 'female', firstVisit: true };
  const walker = ok(await minister.client.post(`/events/${second.id}/self-check-in/new`, walkIn));
  assert.equal(walker.status, 'CHECKED_IN');
  assert.ok(walker.issued.token.startsWith('CHV1:'));
  expectError(
    await minister.client.post(`/events/${second.id}/check-ins`, {
      method: 'qr',
      credential: walker.issued.token,
    }),
    'DUPLICATE_CHECKIN',
  );
  // The same person again is asked to scan the card they now have.
  expectError(
    await minister.client.post(`/events/${second.id}/self-check-in/new`, walkIn),
    'DUPLICATE_ATTENDEE_CANDIDATES',
  );

  // Head counts: she said it was her first time and was never checked in before; the earlier person left it blank.
  const sum = ok(await minister.client.get(`/events/${second.id}/reports/summary`));
  assert.equal(sum.attended.female, 1);
  assert.equal(sum.firstTimers.total, 1);
  assert.equal(sum.firstTimers.female, 1);
  assert.equal(sum.attended.unknown, sum.attended.total - 1);
  const dates = ok(await minister.client.get(`/events/${second.id}/reports/dates`));
  assert.ok(
    dates.length >= 1 &&
      dates.every((d: { attended: number; volunteers: number }) => d.attended + d.volunteers > 0),
  );
  const one = ok(
    await minister.client.get(`/events/${second.id}/reports/summary?session=${dates[0].sessionId}`),
  );
  assert.equal(one.firstTimers.female, 1);
  // Ages add up to everyone, and trends count her as a first-timer in her week.
  assert.equal(sum.ageGroups.length, 6);
  assert.equal(
    sum.ageGroups.reduce((n: number, g: { total: number }) => n + g.total, 0),
    sum.attended.total,
  );
  const trends = ok(await w.admin.get('/analytics?months=1'));
  assert.ok(trends.weekly.reduce((n: number, x: { firstTimers: number }) => n + x.firstTimers, 0) >= 1);
  assert.ok(
    trends.ageGroups.reduce((n: number, g: { total: number }) => n + g.total, 0) >= sum.attended.total,
  );
  expectError(await w.admin.get('/analytics?lifeStage=nope'), 'VALIDATION_FAILED');
});

test('duplicate people are offered a match instead of a second record', async () => {
  const { code } = await w.event(w.admin);
  const next = await w.event(w.admin);
  const anon = w.anon();
  const p = person();
  ok(await anon.post(`/public/events/${code}/registrations/new`, p));

  const same = await anon.post(`/public/events/${next.code}/registrations/new`, {
    ...p,
    firstName: p.firstName.toUpperCase(),
    notMe: true,
  });
  expectError(same, 'DUPLICATE_ATTENDEE_CANDIDATES');
  assert.equal(same.body.canCreate, false);
  assert.doesNotMatch(same.text, /Person|CH-|"id"/);
  // Someone else's details never register them, and say nothing about them.
  assert.equal(same.body.candidates, undefined);

  const sibling = person({ phone: p.phone });
  const shared = await anon.post(`/public/events/${next.code}/registrations/new`, sibling);
  expectError(shared, 'DUPLICATE_ATTENDEE_CANDIDATES');
  assert.equal(shared.body.canCreate, true);
  ok(await anon.post(`/public/events/${next.code}/registrations/new`, { ...sibling, notMe: true }));

  expectError(await w.admin.post('/attendees', p), 'DUPLICATE_ATTENDEE_CANDIDATES');
  ok(await w.admin.post('/attendees', { ...p, forceReason: 'Twins with the same name' }));
});

test('minors need a consenting guardian, and stay unnamed in public', async () => {
  const { id, code } = await w.event(w.admin);
  const anon = w.anon();
  const child = person({ birthDate: '2015-01-01' });
  const path = `/public/events/${code}/registrations`;
  expectError(await anon.post(`${path}/new`, child), 'GUARDIAN_REQUIRED');
  expectError(
    await anon.post(`${path}/new`, { ...child, guardian: { ...guardian, consent: false } }),
    'VALIDATION_FAILED',
  );
  const { issued } = ok(await anon.post(`${path}/new`, { ...child, guardian }));
  const saved = ok(await w.admin.get(`/attendees/${issued.id}`));
  assert.equal(saved.guardian.consentBy, 'self_declared');
  assert.equal(saved.guardian.verifiedAt, null);
  ok(await w.admin.post(`/attendees/${issued.id}/guardian-consent/verify`));
  assert.ok(ok(await w.admin.get(`/attendees/${issued.id}`)).guardian.verifiedAt);

  const other = await w.event(w.admin);
  const look = ok(
    await anon.post(`/public/events/${other.code}/registrations/returning`, {
      credential: issued.token,
      confirm: false,
    }),
  );
  assert.equal(look.displayName, null);

  const leader = await w.staff('Registration Personnel');
  expectError(
    await leader.client.post('/attendees', person({ birthDate: '2014-01-01' })),
    'GUARDIAN_REQUIRED',
  );
  const kid = ok(
    await leader.client.post('/attendees', person({ birthDate: '2014-01-01', phone: null, guardian })),
  );
  ok(await leader.client.post(`/events/${id}/registrations`, { attendeeId: kid.id }));
  assert.equal(ok(await w.admin.get(`/attendees/${kid.id}`)).guardian.consentBy, 'staff');
});

test('someone not registered is admitted only after the ministry head approves', async () => {
  const minister = await w.staff('Ministry Head');
  const scanner = await w.staff('Volunteer');
  const { id } = await w.event(minister.client);
  const [session] = ok(await minister.client.get(`/events/${id}`)).sessions;
  const duty = { attendeeId: scanner.attendeeId, role: 'Check-in', sessionIds: [session.id] };
  ok(await minister.client.post(`/events/${id}/volunteers`, duty));
  const visitor = ok(await w.admin.post('/attendees', person()));

  const scan = await scanner.client.post(`/events/${id}/check-ins`, {
    method: 'qr',
    credential: visitor.token,
  });
  expectError(scan, 'NOT_REGISTERED');
  assert.equal(scan.body.attendeeId, visitor.id);
  expectError(
    await scanner.client.post(`/events/${id}/check-ins`, {
      method: 'qr',
      credential: visitor.token,
      overrideReason: 'let me in',
    }),
    'FORBIDDEN',
  );
  const request = ok(
    await scanner.client.post(`/events/${id}/check-in-requests`, {
      attendeeId: visitor.id,
      reason: 'Guest of a member',
    }),
  );
  expectError(
    await scanner.client.post(`/events/${id}/check-in-requests`, { attendeeId: visitor.id, reason: 'again' }),
    'REQUEST_PENDING',
  );
  assert.equal(ok(await minister.client.get(`/events/${id}/dashboard`)).attendedUnregistered, 0);
  expectError(
    await scanner.client.post(`/events/${id}/check-in-requests/${request.id}/decision`, { approve: true }),
    'FORBIDDEN',
  );
  ok(await minister.client.post(`/events/${id}/check-in-requests/${request.id}/decision`, { approve: true }));
  expectError(
    await minister.client.post(`/events/${id}/check-in-requests/${request.id}/decision`, { approve: false }),
    'ALREADY_DECIDED',
  );
  const totals = ok(await minister.client.get(`/events/${id}/dashboard`));
  assert.equal(totals.attendedUnregistered, 1);
  assert.equal(totals.attendancePercent, 0);
  expectError(
    await scanner.client.post(`/events/${id}/check-ins`, { method: 'qr', credential: visitor.token }),
    'DUPLICATE_CHECKIN',
  );
});

test('check-in window follows the default and only some roles can move it', async () => {
  const minister = await w.staff('Ministry Head');
  const later = { sessions: [{ startsAt: inHours(48), endsAt: inHours(50) }], regClosesAt: inHours(47) };
  const { id } = await w.event(minister.client, later);
  const p = ok(await w.admin.post('/attendees', person()));
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }));
  expectError(
    await minister.client.post(`/events/${id}/check-ins`, { method: 'qr', credential: p.token }),
    'CHECKIN_NOT_OPEN',
  );

  const event = ok(await minister.client.get(`/events/${id}`));
  assert.equal(event.checkinOpensMinutesBefore, 1440);
  assert.equal(event.checkinClosesMinutesAfter, 120);
  const change = { ...event, checkinOpensMinutesBefore: 4320 };
  expectError(await minister.client.send('PATCH', `/events/${id}`, change), 'FORBIDDEN');
  ok(await w.admin.send('PATCH', `/events/${id}`, change));
  expectError(await w.admin.send('PATCH', `/events/${id}`, change), 'CONFLICT');
  ok(await minister.client.post(`/events/${id}/check-ins`, { method: 'qr', credential: p.token }));
});

test('closed and full events refuse the public but staff can override with a reason', async () => {
  const { id, code } = await w.event(w.admin, { capacity: 1 });
  const anon = w.anon();
  ok(await anon.post(`/public/events/${code}/registrations/new`, person()));
  const late = person();
  expectError(await anon.post(`/public/events/${code}/registrations/new`, late), 'EVENT_FULL');
  const left = await w.owner.query('SELECT 1 FROM attendees WHERE first_name = $1', [late.firstName]);
  assert.equal(left.rowCount, 0, 'a refused registration leaves no attendee record behind');
  const helper = await w.staff('Registration Personnel');
  const p = ok(await helper.client.post('/attendees', late));
  expectError(await helper.client.post(`/events/${id}/registrations`, { attendeeId: p.id }), 'EVENT_FULL');
  expectError(
    await helper.client.post(`/events/${id}/registrations`, { attendeeId: p.id, overrideReason: 'please' }),
    'FORBIDDEN',
  );
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id, overrideReason: 'Speaker' }));
  const event = ok(await w.admin.get(`/events/${id}`));
  // One over the limit: other details can still be saved, and only lowering the limit is refused.
  ok(await w.admin.send('PATCH', `/events/${id}`, event));
  const roomy = { ...event, capacity: 2, version: event.version + 1 };
  ok(await w.admin.send('PATCH', `/events/${id}`, roomy));
  expectError(
    await w.admin.send('PATCH', `/events/${id}`, { ...event, version: event.version + 2 }),
    'CAPACITY_TOO_LOW',
  );
  expectError(await w.admin.post(`/events/${id}/actions`, { action: 'archive' }), 'INVALID_TRANSITION');
  ok(await w.admin.post(`/events/${id}/actions`, { action: 'cancel' }));
  expectError(
    await w.admin.post(`/events/${id}/check-ins`, { method: 'qr', credential: p.token }),
    'EVENT_CANCELLED',
  );
});

test('voiding keeps the original record and its reason, then allows a new check-in', async () => {
  const { id } = await w.event(w.admin);
  const p = ok(await w.admin.post('/attendees', person()));
  const { id: registrationId } = ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }));
  ok(await w.admin.post(`/events/${id}/check-ins`, { method: 'manual', attendeeId: p.id }));
  expectError(await w.admin.post(`/events/${id}/registrations/${registrationId}/cancel`), 'CONFLICT');
  const [record] = ok(await w.admin.get(`/events/${id}/attendance`));
  expectError(
    await w.admin.post(`/events/${id}/attendance/${record.id}/void`, { reason: ' ' }),
    'VALIDATION_FAILED',
  );
  ok(await w.admin.post(`/events/${id}/attendance/${record.id}/void`, { reason: 'Wrong person' }));
  ok(await w.admin.post(`/events/${id}/check-ins`, { method: 'manual', attendeeId: p.id }));
  const all = ok(await w.admin.get(`/events/${id}/attendance`));
  assert.deepEqual(all.map((a: { status: string }) => a.status).sort(), ['valid', 'voided']);
  assert.equal(ok(await w.admin.get(`/audit-logs?action=attendance.voided`)).items[0].reason, 'Wrong person');
});

test('a finished event is archived once, stays in the database, and can be downloaded', async () => {
  const { id, code } = await w.event(w.admin);
  ok(await w.anon().post(`/public/events/${code}/registrations/new`, person()));
  await w.owner.query(
    `UPDATE events SET reg_opens_at = now() - interval '9 days', reg_closes_at = now() - interval '8 days', starts_at = now() - interval '8 days', ends_at = now() - interval '7 days' WHERE id = $1`,
    [id],
  );
  const reports = w.app.get(ReportsService);
  await reports.archiveFinishedEvents();
  await reports.archiveFinishedEvents();
  const archives = ok(await w.admin.get(`/events/${id}/archives`));
  assert.equal(archives.length, 1);
  assert.equal(archives[0].automatic, true);
  const file = await w.admin.get(`/events/${id}/archives/${archives[0].id}`);
  assert.match(file.headers.get('content-disposition') ?? '', new RegExp(`${code}-.*csv`));
  assert.match(file.text, /Person/);
  assert.equal(ok(await w.admin.get(`/events/${id}/registrations`)).items.length, 1);
});

test('satellites get their own Church ID prefix', async () => {
  const branchId = await w.place('North satellite', 'chn');
  const again = { name: 'Another', code: 'CHN', kind: 'satellite', parentId: w.church.id };
  expectError(await w.admin.post('/branches', again), 'CODE_TAKEN');
  const p = ok(await w.admin.post('/attendees', person({ branchId })));
  assert.match(p.churchId, /^CHN-/);
  const { code } = await w.event(w.admin, { branchId });
  const { issued } = ok(await w.anon().post(`/public/events/${code}/registrations/new`, person()));
  assert.match(issued.churchId, /^CHN-/);
});

test('erasing a person removes their details everywhere but keeps event totals', async () => {
  const past = await w.event(w.admin);
  const next = await w.event(w.admin, { capacity: 1 });
  const p = person({
    firstName: 'Zyxwen "Zed"',
    lastName: 'Quillfeather, Jr',
    email: 'zyxwen@example.test',
    phone: '09995550123',
    birthDate: '2015-02-03',
    guardian: { ...guardian, name: 'Guardian Quillfeather' },
  });
  const anon = w.anon();
  const { issued } = ok(await anon.post(`/public/events/${past.code}/registrations/new`, p));
  const other = ok(await anon.post(`/public/events/${past.code}/registrations/new`, person())).issued;
  ok(await w.admin.post(`/events/${next.id}/registrations`, { attendeeId: issued.id }));
  const { consent, ...edit } = p as Record<string, unknown>;
  void consent;
  const { branchId } = ok(await w.admin.get(`/attendees/${issued.id}`));
  ok(await w.admin.send('PATCH', `/attendees/${issued.id}`, { ...edit, status: 'active', branchId }));

  // Checked in, voided, then admitted without a registration, each with a reason that names the person.
  const enter = (extra: object) =>
    w.admin.post(`/events/${past.id}/check-ins`, { method: 'qr', credential: issued.token, ...extra });
  ok(await enter({}));
  ok(await w.admin.post(`/events/${past.id}/check-ins`, { method: 'qr', credential: other.token }));
  const seen = ok(await w.admin.get(`/events/${past.id}/attendance`));
  const record = (seen.items ?? seen).find((r: { attendeeId: string }) => r.attendeeId === issued.id);
  ok(await w.admin.post(`/events/${past.id}/attendance/${record.id}/void`, { reason: 'Not Quillfeather' }));
  const [reg] = (
    await w.owner.query('SELECT id FROM event_registrations WHERE event_id = $1 AND attendee_id = $2', [
      past.id,
      issued.id,
    ])
  ).rows;
  await w.owner.query(`UPDATE event_registrations SET status = 'cancelled' WHERE id = $1`, [reg.id]);
  ok(await enter({ overrideReason: 'Quillfeather, "late",\nwith family' }));
  await w.owner.query(
    `UPDATE events SET starts_at = now() - interval '1 hour', reg_closes_at = now() - interval '2 hours' WHERE id = $1`,
    [past.id],
  );
  ok(await w.admin.post(`/events/${past.id}/archives`));

  const totals = () => w.admin.get(`/events/${past.id}/dashboard`).then(ok);
  const saved = async () =>
    (await w.owner.query('SELECT content FROM event_archives WHERE event_id = $1', [past.id])).rows[0]
      .content as string;
  const before = await totals();
  const report = await saved();
  assert.match(report, /Quillfeather/);
  const everything = async () => {
    let text = '';
    const { rows } = await w.owner.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    for (const { table_name } of rows)
      text += JSON.stringify((await w.owner.query(`SELECT * FROM "${table_name}"`)).rows);
    return text;
  };
  const traces = /Zyxwen|Quillfeather|9995550123|2015-02-0/i;
  assert.match(await everything(), traces);

  const path = `/attendees/${issued.id}/erase`;
  const registrar = await w.staff('Registration Personnel');
  expectError(await registrar.client.post(path, { churchId: issued.churchId, reason: 'x' }), 'FORBIDDEN');
  expectError(await w.admin.post(path, { churchId: other.churchId, reason: 'x' }), 'VALIDATION_FAILED');
  assert.match(await everything(), traces);
  ok(await w.admin.post(path, { churchId: issued.churchId, reason: 'Asked by the family' }));

  assert.doesNotMatch(await everything(), traces);
  assert.deepEqual(await totals(), before);
  // Only this person's line changed, and only the name and reason in it.
  const line = report.slice(report.indexOf(issued.churchId), report.indexOf('\r\n', report.indexOf('late')));
  const cleaned = await saved();
  assert.match(
    cleaned,
    new RegExp(`\n${issued.churchId},person,Removed,,[^,]*,[^,]*,No,,Yes,[^,]+,staff override,\r\n`),
  );
  assert.equal(
    cleaned.replace(new RegExp(`${issued.churchId}[^\r]*`), () => line),
    report,
  );

  expectError(await w.admin.post(path, { churchId: issued.churchId, reason: 'x' }), 'NOT_FOUND');
  expectError(await w.admin.post(`/attendees/${issued.id}/qr/rotate`), 'NOT_FOUND');
  expectError(
    await w.admin.send('PATCH', `/attendees/${issued.id}`, { ...edit, status: 'active', branchId }),
    'NOT_FOUND',
  );
  expectError(await anon.post('/public/digital-id', { token: issued.token }), 'ID_NOT_FOUND');
  assert.equal(ok(await w.admin.get('/attendees?q=Removed')).items.length, 0);
  assert.equal(ok(await w.admin.get(`/attendees?q=${issued.churchId}`)).items[0].status, 'erased');
  const log = await w.owner.query(`SELECT reason FROM audit_logs WHERE action = 'attendee.erased'`);
  assert.deepEqual(log.rows, [{ reason: 'Asked by the family' }]);
  // Their place at the full upcoming event is free, and they can start again as a new person.
  const again = ok(await anon.post(`/public/events/${next.code}/registrations/new`, p));
  assert.notEqual(again.issued.churchId, issued.churchId);
});

test('an assigned volunteer is admitted without registering, and shows as checked in', async () => {
  const minister = await w.staff('Ministry Head');
  const usher = await w.staff('Volunteer');
  const { id } = await w.event(minister.client);
  const [session] = ok(await minister.client.get(`/events/${id}`)).sessions;
  ok(
    await minister.client.post(`/events/${id}/volunteers`, {
      attendeeId: usher.attendeeId,
      role: 'Usher',
      sessionIds: [session.id],
    }),
  );
  const mine = async () =>
    (
      ok(await w.admin.get(`/events/${id}/volunteers`)) as { attendeeId: string; checkedIn: boolean | null }[]
    ).find((v) => v.attendeeId === usher.attendeeId)!;
  assert.equal((await mine()).checkedIn, false);
  const done = ok(
    await w.admin.post(`/events/${id}/check-ins`, { method: 'manual', attendeeId: usher.attendeeId }),
  );
  assert.equal(done.volunteerRole, 'Usher');
  assert.equal(done.streak, 0); // not a recurring event
  assert.equal((await mine()).checkedIn, true);
});
