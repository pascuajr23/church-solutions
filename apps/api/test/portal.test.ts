import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, guardian, inHours, ok, PASSWORD, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

const issue = async (changes = {}) => ok(await w.admin.post('/attendees', person(changes)));
const kid = () => issue({ birthDate: '2019-03-03', guardian });

/** Like any account: an administrator makes it, without a role, and the person sets a password from the link. */
async function member(attendeeId: string) {
  const email = `member${attendeeId.slice(-8)}@example.test`;
  const link = ok(await w.admin.post('/users', { email, attendeeId, roles: [] }));
  const client = w.anon();
  ok(await client.post('/auth/password/set', { token: link.token, password: PASSWORD }));
  ok(await client.login(email));
  return client;
}

test('members sign in like staff and keep their own details', async () => {
  const me = await issue();
  // Nobody makes their own account.
  expectError(await w.anon().post('/public/account', { token: me.token }), 'NOT_FOUND');
  const anon = await member(me.id);
  assert.deepEqual(ok(await anon.get('/my/notifications')), []);
  const profile = ok(
    await anon.send('PATCH', '/my/profile', { phone: '09171234567', email: 'new@example.test' }),
  );
  assert.equal(profile.email, 'new@example.test');
  assert.equal(profile.churchId, me.churchId);
  // A member without roles cannot reach staff lists.
  expectError(await anon.get('/attendees'), 'FORBIDDEN');
  expectError(await anon.get('/analytics'), 'FORBIDDEN');
});

test('only parents and the people they name pick children up, by scanning their own ID', async () => {
  const parent = await issue();
  const brother = await issue();
  const stranger = await issue();
  const child = await kid();
  ok(await w.admin.post(`/attendees/${child.id}/guardian`, { churchId: parent.churchId }));
  const record = ok(await w.admin.get(`/attendees/${child.id}`));
  assert.equal(record.guardian.record.id, parent.id);

  const portal = await member(parent.id);
  assert.match(ok(await portal.get('/my/notifications'))[0].title, /is now linked to you$/);
  const [mine] = ok(await portal.get('/my/family'));
  assert.equal(mine.id, child.id);
  ok(
    await portal.post(`/my/family/${child.id}/pickups`, { churchId: brother.churchId, relation: 'Brother' }),
  );
  // Too young by default; the church can lower the age, and it is checked when someone is authorized.
  const sister = await issue({ birthDate: '2015-01-01', guardian });
  const asSister = { churchId: sister.churchId, relation: 'Sister' };
  expectError(await portal.post(`/my/family/${child.id}/pickups`, asSister), 'TOO_YOUNG');
  const settings = ok(await w.admin.get('/public/settings'));
  assert.equal(settings.pickupMinAge, 16);
  ok(await w.admin.send('PUT', '/settings', { ...settings, pickupMinAge: 12 }));
  ok(await portal.post(`/my/family/${child.id}/pickups`, asSister));
  ok(await w.admin.send('PUT', '/settings', { ...settings, pickupMinAge: 16 }));
  assert.equal(ok(await portal.get('/my/family'))[0].pickups.length, 2);
  // Nobody adds pickups for a child who is not theirs.
  expectError(
    await portal.post(`/my/family/${brother.id}/pickups`, { churchId: stranger.churchId, relation: 'X' }),
    'NOT_FOUND',
  );

  const event = await w.event(w.admin);
  await w.owner.query(
    `UPDATE event_sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '1 hour' WHERE event_id = $1`,
    [event.id],
  );
  const desk = await w.staff('NxtGen Personnel');
  const base = `/events/${event.id}/nxtgen`;
  // Drop-off needs kids drop-off turned on for the event.
  expectError(
    await desk.client.post(`${base}/drop-off`, {
      credential: parent.token,
      room: 'Kids',
      childIds: [child.id],
    }),
    'CHECKIN_NOT_OPEN',
  );
  const options = { registration: true, checkin: true, checkout: true };
  expectError(await desk.client.send('PUT', `/events/${event.id}/options`, options), 'FORBIDDEN');
  // Check-out is done at the check-in scanner, so it turns check-in on.
  ok(await w.admin.send('PUT', `/events/${event.id}/options`, { ...options, checkin: false }));
  assert.equal(ok(await w.admin.get(`/events/${event.id}`)).checkin, true);

  const found = ok(await desk.client.post(`${base}/lookup`, { credential: brother.churchId }));
  assert.equal(found.children[0].relation, 'Brother');
  expectError(
    await desk.client.post(`${base}/drop-off`, {
      credential: stranger.token,
      room: 'Kids',
      childIds: [child.id],
    }),
    'NOT_A_PICKUP',
  );
  ok(
    await desk.client.post(`${base}/drop-off`, {
      credential: parent.churchId,
      room: 'Kids',
      childIds: [child.id],
    }),
  );
  expectError(
    await desk.client.post(`${base}/drop-off`, {
      credential: parent.token,
      room: 'Kids',
      childIds: [child.id],
    }),
    'ALREADY_DROPPED_OFF',
  );
  assert.equal(ok(await desk.client.get(base))[0].childId, child.id);

  expectError(
    await desk.client.post(`${base}/pick-up`, { credential: stranger.token, childIds: [child.id] }),
    'NOT_A_PICKUP',
  );
  expectError(
    await desk.client.post(`${base}/pick-up`, { credential: brother.churchId, childIds: [child.id] }),
    'SCAN_REQUIRED',
  );
  ok(await desk.client.post(`${base}/pick-up`, { credential: brother.token, childIds: [child.id] }));
  assert.ok(ok(await desk.client.get(base))[0].pickedAt, 'checked out, still in today’s attendance');
  expectError(
    await desk.client.post(`${base}/pick-up`, { credential: brother.token, childIds: [child.id] }),
    'NOT_DROPPED_OFF',
  );

  const titles = ok(await portal.get('/my/notifications')).map((n: { title: string }) => n.title);
  assert.ok(titles.some((t: string) => t.endsWith('was checked out')));

  // The ordinary scanner: one scan checks a child in; scanning again offers check-out, done by scanning an adult.
  ok(
    await w.admin.send('PUT', `/events/${event.id}/options`, {
      registration: false,
      checkin: true,
      checkout: true,
    }),
  );
  const scan = { method: 'manual', attendeeId: child.id, stationLabel: 'Kids' };
  ok(await w.admin.post(`/events/${event.id}/check-ins`, scan));
  const again = await w.admin.post(`/events/${event.id}/check-ins`, scan);
  expectError(again, 'DUPLICATE_CHECKIN');
  assert.equal((again.body as { inRoom?: boolean }).inRoom, true);
  expectError(
    await desk.client.post(`${base}/pick-up`, { credential: stranger.token, childIds: [child.id] }),
    'NOT_A_PICKUP',
  );
  // NxtGen personnel see who may take the child, as a hint of whose card to scan, but may not choose one:
  // without a card, only staff trusted with it choose the adult by name.
  assert.equal(ok(await desk.client.get(`${base}/pickers/${child.id}`))[0].id, parent.id);
  expectError(
    await desk.client.post(`${base}/pick-up`, { adultId: parent.id, childIds: [child.id] }),
    'FORBIDDEN',
  );
  const pickers = ok(await w.admin.get(`${base}/pickers/${child.id}`));
  assert.equal(pickers[0].id, parent.id);
  expectError(
    await w.admin.post(`${base}/pick-up`, { adultId: stranger.id, childIds: [child.id] }),
    'NOT_A_PICKUP',
  );
  ok(await w.admin.post(`${base}/pick-up`, { adultId: parent.id, childIds: [child.id] }));
  // Checked out, so the list is no way to look the family up any more.
  assert.deepEqual(ok(await w.admin.get(`${base}/pickers/${child.id}`)), []);
  const after = await w.admin.post(`/events/${event.id}/check-ins`, scan);
  assert.equal((after.body as { inRoom?: boolean }).inRoom, false);
  assert.ok(titles.some((t: string) => t.includes('checked in to Kids')));

  // Past the rules only with the right, or a card of someone who has it at this event, scanned with a reason.
  const late = await kid();
  ok(await w.admin.post(`/events/${event.id}/check-ins`, { ...scan, attendeeId: late.id }));
  const card = async (role: string) =>
    ok(await w.admin.post(`/attendees/${(await w.staff(role)).attendeeId}/qr/rotate`)).token as string;
  const out = { credential: stranger.token, childIds: [late.id], overrideReason: 'Aunt, the parent phoned' };
  expectError(await desk.client.post(`${base}/pick-up`, out), 'FORBIDDEN');
  expectError(
    await desk.client.post(`${base}/pick-up`, { ...out, approvedBy: stranger.token }),
    'NOT_AN_APPROVER',
  );
  expectError(
    await desk.client.post(`${base}/pick-up`, { ...out, approvedBy: stranger.churchId }),
    'SCAN_REQUIRED',
  );
  // A ministry head with nothing to do with this event cannot allow things at it.
  expectError(
    await desk.client.post(`${base}/pick-up`, { ...out, approvedBy: await card('Ministry Head') }),
    'NOT_AN_APPROVER',
  );
  const off = { registration: false, checkin: true, checkout: false };
  expectError(await w.admin.send('PUT', `/events/${event.id}/options`, off), 'VALIDATION_FAILED');
  ok(
    await desk.client.post(`${base}/pick-up`, { ...out, approvedBy: await card('Satellite Administrator') }),
  );
  const row = ok(await desk.client.get(base)).find((k: { childId: string }) => k.childId === late.id);
  assert.equal(row.releaseReason, 'Aunt, the parent phoned');
  // Left behind after the service: staff with the right check them out, with a reason.
  const left = await kid();
  ok(await w.admin.post(`/events/${event.id}/check-ins`, { ...scan, attendeeId: left.id }));
  const release = { childIds: [left.id], reason: 'End of service, parent called' };
  expectError(await desk.client.post(`${base}/release`, release), 'FORBIDDEN');
  assert.deepEqual(ok(await w.admin.post(`${base}/release`, release)), { released: 1 });
  expectError(await w.admin.post(`${base}/release`, release), 'NOT_DROPPED_OFF');
  // Someone with the right needs no card: a reason is enough, and nobody need be named.
  const alone = await kid();
  ok(await w.admin.post(`/events/${event.id}/check-ins`, { ...scan, attendeeId: alone.id }));
  // Still in a room: the plain check-out never lets a child go.
  expectError(await w.admin.post(`/events/${event.id}/check-outs/${alone.id}`, {}), 'NOT_A_PICKUP');
  ok(await w.admin.post(`${base}/pick-up`, { childIds: [alone.id], overrideReason: 'Parent phoned' }));

  ok(await portal.post(`/my/family/${child.id}/pickups/remove`, { attendeeId: brother.id }));
  assert.equal(
    ok(await desk.client.post(`${base}/lookup`, { credential: brother.token })).children.length,
    0,
  );
});

test('rooms are booked without clashing with events or other bookings', async () => {
  const room = ok(
    await w.admin.post('/locations', { name: 'Room 1', isActive: true, branchId: w.main.id }),
  ).id;
  const member = await w.staff('Volunteer');
  const [start, end] = [inHours(48), inHours(50)];
  const asked = ok(
    await member.client.post(`/rooms/${room}/bookings`, {
      title: 'Prayer meeting',
      startsAt: start,
      endsAt: end,
    }),
  );
  assert.equal(ok(await member.client.get('/my/bookings'))[0].status, 'requested');
  // A request holds nothing, so the manager can still book over it, and then approving it clashes.
  ok(
    await w.admin.post(`/rooms/${room}/bookings`, {
      title: 'Board',
      startsAt: inHours(49),
      endsAt: inHours(51),
    }),
  );
  expectError(await w.admin.post(`/bookings/${asked.id}/decision`, { approve: true }), 'ROOM_TAKEN');
  expectError(await member.client.post(`/bookings/${asked.id}/decision`, { approve: true }), 'FORBIDDEN');
  ok(await w.admin.post(`/bookings/${asked.id}/decision`, { approve: false }));
  expectError(await w.admin.post(`/bookings/${asked.id}/decision`, { approve: true }), 'ALREADY_DECIDED');

  await w.event(w.admin, {
    locationId: room,
    sessions: [{ startsAt: inHours(72), endsAt: inHours(74) }],
    regClosesAt: inHours(70),
  });
  expectError(
    await member.client.post(`/rooms/${room}/bookings`, {
      title: 'Clash',
      startsAt: inHours(73),
      endsAt: inHours(75),
    }),
    'ROOM_TAKEN',
  );
  const later = ok(
    await member.client.post(`/rooms/${room}/bookings`, {
      title: 'Later',
      startsAt: inHours(80),
      endsAt: inHours(81),
    }),
  );
  ok(await member.client.post(`/bookings/${later.id}/cancel`));
  assert.ok(
    ok(await member.client.get('/my/notifications')).some((n: { title: string }) =>
      n.title.includes('declined'),
    ),
  );
});

test('analytics are for administrators, over their own satellites', async () => {
  const far = await w.place('CCF Far', 'FR');
  await issue({ branchId: far });
  const farAdmin = await w.staff('Satellite Administrator', { home: far });
  const mine = ok(await farAdmin.client.get('/analytics?months=3'));
  assert.equal(mine.months, 3);
  assert.deepEqual(
    mine.satellites.map((s: { name: string }) => s.name),
    ['CCF Far'],
  );
  assert.ok(mine.weekly.length >= 12);
  const all = ok(await w.admin.get('/analytics'));
  assert.ok(all.totals.people > mine.totals.people);
  expectError(await (await w.staff('Check-in Personnel')).client.get('/analytics'), 'FORBIDDEN');
});

test('each event chooses registration, check-in and check-out', async () => {
  const visitor = await issue();
  const service = ok(
    await w.admin.post('/recurring-events', {
      name: 'Sunday NxtGen',
      description: null,
      locationText: null,
      weeklyTimes: [{ weekday: 0, startTime: '09:00', endTime: '11:00' }],
      branchId: w.main.id,
    }),
  );
  const options = `/events/${service.id}/options`;
  const shown = ok(await w.admin.get(`/events/${service.id}`));
  assert.deepEqual([shown.registration, shown.checkin, shown.checkout], [false, false, false]);
  expectError(
    await w.admin.send('PUT', options, { registration: true, checkin: true, checkout: true }),
    'VALIDATION_FAILED',
  );
  const [session] = (
    await w.owner.query(
      `UPDATE event_sessions SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '1 hour'
     WHERE id = (SELECT id FROM event_sessions WHERE event_id = $1 ORDER BY starts_at LIMIT 1) RETURNING id`,
      [service.id],
    )
  ).rows;
  const scan = { method: 'qr', credential: visitor.token, sessionId: session.id };
  expectError(await w.admin.post(`/events/${service.id}/check-ins`, scan), 'CHECKIN_NOT_OPEN');
  ok(await w.admin.send('PUT', options, { registration: false, checkin: true, checkout: true }));
  // Attendance without registration: whoever comes is checked in.
  assert.equal(ok(await w.admin.post(`/events/${service.id}/check-ins`, scan)).status, 'CHECKED_IN');
  const name = ok(await w.admin.get(`/attendees/${visitor.id}`)).firstName;
  const found = ok(
    await w.admin.get(`/events/${service.id}/check-in-search?q=${name}&session=${session.id}`),
  );
  assert.ok(
    found.some(
      (m: { attendeeId: string; checkedInAt: string }) => m.attendeeId === visitor.id && m.checkedInAt,
    ),
  );

  const open = await w.event(w.admin);
  ok(
    await w.admin.send('PUT', `/events/${open.id}/options`, {
      registration: false,
      checkin: true,
      checkout: false,
    }),
  );
  expectError(await w.anon().get(`/public/events/${open.code}`), 'NOT_FOUND');
});
