import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { ChurchEvent, EventSession } from '@church/api-contract';
import { EventsService } from '../src/events/events.service.js';
import { ReportsService } from '../src/reports/reports.service.js';
import { createWorld, expectError, inHours, ok, person, type World } from './harness.js';

let w: World;
before(async () => void (w = await createWorld()));
after(() => w.close());

const twoSessions = [
  { name: 'Morning', startsAt: inHours(3), endsAt: inHours(5) },
  { name: 'Evening', startsAt: inHours(7), endsAt: inHours(9) },
];
/** What the daily job does. */
const replan = () => {
  const events = w.app.get(EventsService);
  Object.assign(events, { plannedOn: '' });
  return events.keepPlanned();
};
const get = async (id: string): Promise<ChurchEvent> => ok(await w.admin.get(`/events/${id}`));

test('one person checks in once per session of the same event', async () => {
  const { id, code } = await w.event(w.admin, { sessions: twoSessions });
  const event = await get(id);
  assert.equal(event.startsAt, twoSessions[0]!.startsAt);
  assert.equal(event.endsAt, twoSessions[1]!.endsAt);
  const [morning, evening] = event.sessions as [EventSession, EventSession];
  assert.deepEqual([morning.name, evening.name], ['Morning', 'Evening']);
  assert.equal(ok(await w.anon().get(`/public/events/${code}`)).sessions.length, 2);

  const p = ok(await w.admin.post('/attendees', person()));
  const absent = ok(await w.admin.post('/attendees', person()));
  const guest = ok(await w.admin.post('/attendees', person()));
  for (const { id: attendeeId } of [p, absent])
    ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId }));
  const enter = (credential: string, sessionId?: string) =>
    w.admin.post(`/events/${id}/check-ins`, { method: 'qr', credential, sessionId });
  const other = await get((await w.event(w.admin)).id);
  expectError(await enter(p.token), 'SESSION_REQUIRED');
  expectError(await enter(p.token, other.sessions[0]!.id), 'NOT_FOUND');
  ok(await enter(p.token, morning.id));
  expectError(await enter(p.token, morning.id), 'DUPLICATE_CHECKIN');
  const search = async (sessionId: string) =>
    ok(
      await w.admin.get(
        `/events/${id}/check-in-search?q=${p.displayName.split(' ')[0]}&session=${sessionId}`,
      ),
    );
  assert.ok((await search(morning.id))[0].checkedInAt);
  assert.equal((await search(evening.id))[0].checkedInAt, null);
  ok(await enter(p.token, evening.id));

  const ask = (sessionId?: string) =>
    w.admin.post(`/events/${id}/check-in-requests`, { attendeeId: guest.id, reason: 'Guest', sessionId });
  expectError(await ask(), 'SESSION_REQUIRED');
  const request = ok(await ask(evening.id));
  ok(await w.admin.post(`/events/${id}/check-in-requests/${request.id}/decision`, { approve: true }));
  const records = ok(await w.admin.get(`/events/${id}/attendance`));
  assert.equal(records.find((r: { attendeeId: string }) => r.attendeeId === guest.id).sessionId, evening.id);

  const seen = await get(id);
  assert.equal(seen.checkedInCount, 2);
  assert.deepEqual(
    seen.sessions.map((s) => s.checkedInCount),
    [1, 2],
  );
  const totals = ok(await w.admin.get(`/events/${id}/dashboard`));
  assert.deepEqual([totals.attendedRegistered, totals.notAttended, totals.attendedUnregistered], [1, 1, 1]);
  assert.equal(ok(await w.admin.get(`/events/${id}/registrations`)).items.length, 2);
  const { text } = await w.admin.get(`/events/${id}/reports/attendance.csv`);
  const lines = (churchId: string) => text.split('\r\n').filter((l) => l.includes(churchId));
  assert.match(text, /First name,Sex,First time,Session,Registered/);
  assert.match(
    lines(p.churchId).join(),
    /\d{4}-\d\d-\d\d \d\d:\d\d:\d\d Morning,Yes,.*,Yes,.*Evening,Yes,.*,Yes,/,
  );
  assert.match(lines(absent.churchId).join(), /Morning,Yes,.*,No,.*Evening,Yes,.*,No,/);
  assert.equal(lines(guest.churchId).length, 1);
  ok(await w.admin.post(`/events/${id}/archives`));
  assert.equal(ok(await w.admin.get(`/events/${id}/archives`))[0].rowCount, 3);
});

test('the check-in window belongs to each session', async () => {
  const { id } = await w.event(w.admin, {
    sessions: [...twoSessions, { name: 'Next week', startsAt: inHours(170), endsAt: inHours(172) }],
  });
  const p = ok(await w.admin.post('/attendees', person()));
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }));
  const late = (await get(id)).sessions[2]!;
  expectError(
    await w.admin.post(`/events/${id}/check-ins`, {
      method: 'qr',
      credential: p.token,
      sessionId: late.id,
    }),
    'CHECKIN_NOT_OPEN',
  );
});

test('sessions can be changed, but not removed once someone checked in', async () => {
  const { id } = await w.event(w.admin, { sessions: twoSessions });
  const p = ok(await w.admin.post('/attendees', person()));
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }));
  const event = await get(id);
  const [morning, evening] = event.sessions as [EventSession, EventSession];
  ok(
    await w.admin.post(`/events/${id}/check-ins`, {
      method: 'qr',
      credential: p.token,
      sessionId: morning.id,
    }),
  );
  const save = (sessions: object[], version = event.version) =>
    w.admin.send('PATCH', `/events/${id}`, { ...event, sessions, version });
  expectError(await save([evening]), 'SESSION_IN_USE');
  const other = await get((await w.event(w.admin)).id);
  expectError(await save([morning, other.sessions[0]!]), 'NOT_FOUND');
  ok(
    await save([
      { ...morning, name: 'Early' },
      { startsAt: inHours(10), endsAt: inHours(12) },
    ]),
  );
  const saved = await get(id);
  assert.equal(saved.sessions[0]!.id, morning.id);
  assert.deepEqual(
    saved.sessions.map((s) => s.name),
    ['Early', null],
  );
  assert.notEqual(saved.sessions[1]!.id, evening.id);
  assert.equal(saved.endsAt, saved.sessions[1]!.endsAt);
});

test('recurring events plan their weeks ahead and keep volunteers when a time moves', async () => {
  const sunday = (name: string, startTime: string, endTime: string) => ({
    name,
    weekday: 0,
    startTime,
    endTime,
  });
  const body = {
    name: 'Weekly services',
    weeklyTimes: [
      sunday('First', '08:00', '09:30'),
      sunday('Second', '10:00', '11:30'),
      sunday('Third', '17:00', '18:30'),
      { name: 'Youth', weekday: 5, startTime: '19:00', endTime: '21:00' },
    ],
  };
  const { id } = ok(await w.admin.post('/recurring-events', body));
  const event = await get(id);
  assert.equal(event.status, 'published');
  assert.equal(event.recurring, true);
  assert.equal(event.regOpensAt, null);
  assert.equal(event.startsAt, event.sessions[0]!.startsAt);
  const local = (s: EventSession) =>
    new Date(s.startsAt).toLocaleString('en-GB', {
      timeZone: 'Asia/Manila',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  const named = (e: ChurchEvent, name: string) => e.sessions.filter((s) => s.name === name);
  for (const name of ['First', 'Second', 'Third', 'Youth'])
    assert.ok([26, 27].includes(named(event, name).length), `${name}: ${named(event, name).length}`);
  assert.match(local(named(event, 'First')[0]!), /Sun.*08:00/);
  assert.match(local(named(event, 'Youth')[0]!), /Fri.*19:00/);
  await replan();
  assert.equal((await get(id)).sessions.length, event.sessions.length);
  assert.ok(ok(await w.admin.get('/events?q=weekly')).items.some((e: ChurchEvent) => e.id === id));

  const p = ok(await w.admin.post('/attendees', person()));
  const serve = (s: EventSession) =>
    w.owner.query(`INSERT INTO session_volunteers (session_id, attendee_id, role) VALUES ($1, $2, 'Usher')`, [
      s.id,
      p.id,
    ]);
  const first = named(event, 'First')[1]!;
  await serve(first);
  await serve(named(event, 'Youth')[1]!);
  const past = await w.owner.query(
    `INSERT INTO event_sessions (id, event_id, weekly_time_id, service_date, name, starts_at, ends_at)
     SELECT gen_random_uuid(), event_id, id, current_date - 14, 'Past youth', now() - interval '14 days', now() - interval '13 days'
     FROM weekly_times WHERE event_id = $1 AND name = 'Youth' RETURNING id`,
    [id],
  );
  const weeklyTimes = event.weeklyTimes
    .filter((t) => t.name !== 'Third')
    .map((t) =>
      t.name === 'First'
        ? { ...t, name: 'Early', startTime: '07:30' }
        : t.name === 'Youth'
          ? { ...t, weekday: 6 }
          : t,
    );
  const save = (version: number) =>
    w.admin.send('PATCH', `/recurring-events/${id}`, { ...body, weeklyTimes, version });
  ok(await save(event.version));
  expectError(await save(event.version), 'CONFLICT');
  const changed = await get(id);
  assert.equal(named(changed, 'Third').length, 0);
  assert.equal(named(changed, 'Early')[1]!.id, first.id);
  assert.match(local(named(changed, 'Early')[1]!), /Sun.*07:30/);
  assert.ok(named(changed, 'Youth').every((s) => /Sat/.test(local(s))));
  assert.ok(changed.sessions.some((s) => s.id === past.rows[0].id));
  const serving = await w.owner.query('SELECT session_id FROM session_volunteers WHERE attendee_id = $1', [
    p.id,
  ]);
  assert.deepEqual(serving.rows, [{ session_id: first.id }]);

  // No registration, check-in, public page, one-time edit or automatic report.
  expectError(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }), 'NOT_FOUND');
  expectError(
    await w.admin.post(`/events/${id}/check-ins`, { method: 'qr', credential: p.token, sessionId: first.id }),
    'CHECKIN_NOT_OPEN',
  );
  expectError(await w.anon().get(`/public/events/${event.eventCode}`), 'NOT_FOUND');
  const oneTime = await get((await w.event(w.admin)).id);
  expectError(await w.admin.send('PATCH', `/events/${id}`, oneTime), 'NOT_FOUND');
  expectError(
    await w.admin.send('PATCH', `/recurring-events/${oneTime.id}`, { ...body, version: oneTime.version }),
    'NOT_FOUND',
  );
  expectError(await w.admin.post(`/events/${id}/actions`, { action: 'close' }), 'INVALID_TRANSITION');
  ok(await w.admin.post(`/events/${id}/actions`, { action: 'cancel' }));
  await w.owner.query(
    `UPDATE events SET starts_at = now() - interval '9 days', ends_at = now() - interval '8 days' WHERE id = $1`,
    [id],
  );
  await w.app.get(ReportsService).archiveFinishedEvents();
  assert.equal(ok(await w.admin.get(`/events/${id}/archives`)).length, 0);
  assert.ok(!ok(await w.admin.get('/events?q=weekly')).items.some((e: ChurchEvent) => e.id === id));
  assert.ok(ok(await w.admin.get('/events?when=past')).items.some((e: ChurchEvent) => e.id === id));
});

test('an event takes its place from the list of locations and follows its changes', async () => {
  const hall = { name: 'Grace Hall', address: '1 Main St', isActive: true, branchId: w.main.id };
  const { id: locationId } = ok(await w.admin.post('/locations', hall));
  expectError(await w.admin.post('/locations', hall), 'LOCATION_EXISTS');
  const head = await w.staff('Ministry Head');
  expectError(await head.client.post('/locations', { ...hall, name: 'Other' }), 'FORBIDDEN');
  assert.equal(ok(await head.client.get('/locations')).length, 1);
  const { id, code } = await w.event(head.client, { locationId, locationText: 'ignored' });
  const event = ok(await head.client.get(`/events/${id}`));
  assert.equal(event.locationText, 'Grace Hall, 1 Main St');
  assert.equal(event.locationId, locationId);

  ok(await w.admin.send('PATCH', `/locations/${locationId}`, { ...hall, name: 'New Hall', isActive: false }));
  assert.equal(ok(await w.anon().get(`/public/events/${code}`)).locationText, 'New Hall, 1 Main St');
  // No longer offered, but an event already there can still be edited.
  ok(await head.client.send('PATCH', `/events/${id}`, event));
  const { version } = ok(await head.client.get(`/events/${id}`));
  const typed = { ...event, version, locationId: null, locationText: 'The park' };
  ok(await head.client.send('PATCH', `/events/${id}`, typed));
  assert.equal(ok(await head.client.get(`/events/${id}`)).locationText, 'The park');
  const weekly = {
    name: 'Prayer',
    locationId,
    weeklyTimes: [{ weekday: 3, startTime: '19:00', endTime: '20:00' }],
  };
  expectError(await head.client.post('/recurring-events', weekly), 'NOT_FOUND');
});

test('bookings show when a location is taken, for weekly services on any date', async () => {
  const { id: locationId } = ok(
    await w.admin.post('/locations', { branchId: w.main.id, name: 'Room 1', isActive: true }),
  );
  const head = await w.staff('Ministry Head');
  const other = await w.staff('Ministry Head');
  const far = 24 * 120;
  const later = {
    sessions: [{ name: 'Talk', startsAt: inHours(far), endsAt: inHours(far + 1) }],
    regClosesAt: inHours(1),
  };
  const draft = await w.event(head.client, { ...later, locationId }, false);
  await w.event(head.client, { ...later, locationText: 'The beach' });
  const cancelled = await w.event(head.client, { ...later, locationId });
  ok(await head.client.post(`/events/${cancelled.id}/actions`, { action: 'cancel' }));
  const path = (from: number, to: number) => `/location-bookings?from=${inHours(from)}&to=${inHours(to)}`;
  const day = path(far - 1, far + 2);
  const seen = ok(await head.client.get(day));
  assert.deepEqual(
    seen.map((b: { eventId: string; eventName: string }) => [b.eventId, b.eventName]),
    [[draft.id, 'Youth Night']],
  );
  const [hidden] = ok(await other.client.get(day));
  assert.deepEqual([hidden.eventName, hidden.sessionName], [null, null], 'a draft stays private');

  ok(
    await head.client.post('/recurring-events', {
      name: 'Prayer',
      locationId,
      weeklyTimes: [{ weekday: 3, startTime: '19:00', endTime: '20:00' }],
    }),
  );
  const week = ok(await other.client.get(path(24 * 200, 24 * 207)));
  assert.equal(week.length, 1);
  assert.equal(week[0].eventName, 'Prayer');
  assert.equal(new Date(week[0].startsAt).getUTCHours(), 11);
  expectError(await head.client.get('/location-bookings'), 'VALIDATION_FAILED');
  expectError(await head.client.get(path(0, 24 * 401)), 'VALIDATION_FAILED');
});

test('the seats of a location limit how many can register', async () => {
  const { id: locationId } = ok(
    await w.admin.post('/locations', { branchId: w.main.id, name: 'Room 2', seats: 2, isActive: true }),
  );
  const { id, code } = await w.event(w.admin, { locationId });
  const event = ok(await w.admin.get(`/events/${id}`));
  assert.equal(event.capacity, 2);
  const tooMany = await w.admin.send('PATCH', `/events/${id}`, { ...event, capacity: 3 });
  expectError(tooMany, 'VALIDATION_FAILED');
  assert.match(tooMany.body.fields.capacity, /2 seats/);
  const join = () => w.anon().post(`/public/events/${code}/registrations/new`, person());
  ok(await join());
  ok(await join());
  expectError(await join(), 'EVENT_FULL');
});

test('services repeat every two weeks or monthly, and one date can be left out or moved', async () => {
  const day = 86_400_000;
  const coming = (weekday: number, n: number) => {
    const today = Date.parse(new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10));
    const days = Array.from({ length: 28 }, (_, i) => new Date(today + (i + 1) * day));
    return days
      .filter((d) => d.getUTCDay() === weekday)
      [n]!.toISOString()
      .slice(0, 10);
  };
  const time = (name: string, repeats: string, weekday = 0) => ({
    name,
    weekday,
    startTime: '09:00',
    endTime: '10:00',
    repeats,
  });
  const { id: locationId } = ok(
    await w.admin.post('/locations', { branchId: w.main.id, name: 'Room 9', isActive: true }),
  );
  const body = {
    name: 'Family service',
    locationId,
    weeklyTimes: [
      { ...time('Two', 'biweekly'), firstDate: coming(0, 1) },
      time('First', 'first'),
      time('Third', 'third', 6),
      time('Last', 'last', 3),
    ],
  };
  const wrong = { ...body, weeklyTimes: [{ ...time('Two', 'biweekly'), firstDate: coming(1, 0) }] };
  expectError(await w.admin.post('/recurring-events', wrong), 'VALIDATION_FAILED');
  const { id } = ok(await w.admin.post('/recurring-events', body));
  const dates = async (name: string) =>
    (await get(id)).sessions.filter((s) => s.name === name).map((s) => s.serviceDate!);
  const two = await dates('Two');
  assert.equal(two[0], coming(0, 1));
  assert.ok(two.slice(1).every((d, i) => Date.parse(d) - Date.parse(two[i]!) === 14 * day));
  const monthly = async (name: string, fits: (d: Date) => boolean) => {
    const list = await dates(name);
    assert.ok([5, 6, 7].includes(list.length), `${name}: ${list}`);
    assert.equal(new Set(list.map((d) => d.slice(0, 7))).size, list.length, 'once a month');
    assert.ok(
      list.every((d) => fits(new Date(d))),
      `${name}: ${list}`,
    );
  };
  await monthly('First', (d) => d.getUTCDate() <= 7);
  await monthly('Third', (d) => d.getUTCDate() > 14 && d.getUTCDate() <= 21);
  await monthly('Last', (d) => new Date(d.getTime() + 7 * day).getUTCMonth() !== d.getUTCMonth());

  const v = await w.staff('Volunteer');
  const event = await get(id);
  const [first, second] = event.sessions.filter((s) => s.name === 'Two');
  for (const s of [first!, second!])
    await w.owner.query(
      `INSERT INTO session_volunteers (session_id, attendee_id, role) VALUES ($1, $2, 'Usher')`,
      [s.id, v.attendeeId],
    );
  const change = (serviceDate: string, what: object, by = w.admin) =>
    by.post(`/recurring-events/${id}/dates`, {
      weeklyTimeId: first!.weeklyTimeId,
      serviceDate,
      ...what,
    });
  expectError(await change(two[0]!, { change: 'skip' }, v.client), 'FORBIDDEN');
  expectError(await change(two[0]!, { change: 'restore' }), 'NOT_FOUND');
  ok(await change(two[0]!, { change: 'skip' }));
  expectError(await change(two[0]!, { change: 'skip' }), 'NOT_FOUND');
  // The week after, at another hour.
  const later = (hours: number) =>
    new Date(Date.parse(second!.startsAt) + 7 * day + hours * 3_600_000).toISOString();
  expectError(
    await change(two[1]!, { change: 'move', startsAt: inHours(-5), endsAt: inHours(-4) }),
    'VALIDATION_FAILED',
  );
  ok(await change(two[1]!, { change: 'move', startsAt: later(2), endsAt: later(3) }));
  await replan();
  let now = await get(id);
  assert.ok(!(await dates('Two')).includes(two[0]!));
  assert.deepEqual(
    now.skippedDates.map((d) => d.serviceDate),
    [two[0]],
  );
  const moved = now.sessions.find((s) => s.id === second!.id)!;
  assert.deepEqual([moved.startsAt, moved.movedFrom], [later(2), second!.startsAt]);
  const booked = async () =>
    ok(
      await w.admin.get(
        `/location-bookings?from=${new Date(Date.parse(first!.startsAt) - 1).toISOString()}&to=${later(4)}`,
      ),
    )
      .filter((b: { sessionName: string }) => b.sessionName === 'Two')
      .map((b: { startsAt: string }) => new Date(b.startsAt).toISOString());
  assert.deepEqual(await booked(), [later(2)]);
  const notices = ok(await v.client.get('/my/volunteering')).notices;
  assert.deepEqual(
    notices
      .map((n: { kind: string; startsAt: string }) => [n.kind, new Date(n.startsAt).toISOString()])
      .sort(),
    [
      ['cancelled', first!.startsAt],
      ['moved', later(2)],
    ],
  );

  // Editing the hours keeps the changed dates as they are.
  const weeklyTimes = now.weeklyTimes.map((t) => ({ ...t, startTime: '08:00' }));
  ok(await w.admin.send('PATCH', `/recurring-events/${id}`, { ...body, weeklyTimes, version: now.version }));
  now = await get(id);
  assert.equal(now.sessions.find((s) => s.id === second!.id)!.startsAt, later(2));
  assert.equal(now.skippedDates.length, 1);

  ok(await change(two[0]!, { change: 'restore' }));
  ok(await change(two[1]!, { change: 'restore' }));
  assert.deepEqual(await dates('Two'), two);
  now = await get(id);
  assert.equal(now.sessions.find((s) => s.id === second!.id)!.movedFrom, null);
  assert.equal(
    Date.parse(now.sessions.find((s) => s.id === second!.id)!.startsAt),
    Date.parse(second!.startsAt) - 3_600_000,
  );

  // Every week again: the dates already planned stay, with their volunteers.
  const weekly = now.weeklyTimes.map((t) => (t.name === 'Two' ? { ...t, repeats: 'weekly' } : t));
  ok(
    await w.admin.send('PATCH', `/recurring-events/${id}`, {
      ...body,
      weeklyTimes: weekly,
      version: now.version,
    }),
  );
  now = await get(id);
  assert.ok(now.sessions.some((s) => s.id === second!.id));
  assert.ok((await dates('Two')).length > 24);
  const listed = ok(await w.anon().get(`/public/events?satellite=${w.main.id}`)).weekly.find(
    (x: { name: string }) => x.name === 'Family service',
  );
  assert.ok(listed.times.every((t: { nextAt: string }) => Date.parse(t.nextAt) > Date.now()));
});

test('services are planned further ahead before they run out, and the next date moves on', async () => {
  const { id } = ok(
    await w.admin.post('/recurring-events', {
      name: 'Daybreak',
      branchId: w.main.id,
      weeklyTimes: [{ weekday: 2, startTime: '05:00', endTime: '06:00' }],
    }),
  );
  const planned = (await get(id)).sessions;
  await w.owner.query(
    `WITH gone AS (DELETE FROM event_sessions WHERE event_id = $1 AND starts_at > now() + interval '10 weeks'),
       over AS (UPDATE event_sessions SET starts_at = starts_at - interval '7 days', ends_at = ends_at - interval '7 days' WHERE id = $2)
     UPDATE events SET starts_at = now() - interval '7 days', ends_at = now() + interval '10 weeks' WHERE id = $1`,
    [id, planned[0]!.id],
  );
  await replan();
  const after = await get(id);
  assert.equal(after.sessions.length, planned.length);
  assert.equal(after.endsAt, planned.at(-1)!.endsAt);
  assert.equal(after.startsAt, planned[1]!.startsAt);
});

test('registration can stay open until the event ends, and volunteers hear about changes to it', async () => {
  const sessions = [
    { name: 'Day 1', startsAt: inHours(-2), endsAt: inHours(1) },
    { name: 'Day 2', startsAt: inHours(20), endsAt: inHours(22) },
    { name: 'Day 3', startsAt: inHours(44), endsAt: inHours(46) },
  ];
  const { id, code } = await w.event(w.admin, { sessions, regClosesAt: sessions[2]!.endsAt });
  assert.equal(ok(await w.anon().get(`/public/events/${code}`)).availability, 'open');
  const { issued } = ok(await w.anon().post(`/public/events/${code}/registrations/new`, person()));
  const event = await get(id);
  const [one, two, three] = event.sessions as [EventSession, EventSession, EventSession];
  const enter = { method: 'qr', credential: issued.token, sessionId: one.id };
  ok(await w.admin.post(`/events/${id}/check-ins`, enter));

  const v = await w.staff('Volunteer');
  const sessionIds = [two.id, three.id];
  ok(await w.admin.post(`/events/${id}/volunteers`, { attendeeId: v.attendeeId, role: 'Usher', sessionIds }));
  const moved = { ...two, startsAt: inHours(21) };
  ok(
    await w.admin.send('PATCH', `/events/${id}`, {
      ...event,
      sessions: [one, moved],
      regClosesAt: moved.endsAt,
    }),
  );
  const kinds = async () =>
    ok(await v.client.get('/my/volunteering'))
      .notices.map((n: { kind: string }) => n.kind)
      .sort();
  assert.deepEqual(await kinds(), ['assigned', 'cancelled', 'moved']);
  ok(await w.admin.post(`/events/${id}/actions`, { action: 'cancel' }));
  assert.deepEqual(await kinds(), ['cancelled', 'cancelled']);
});
