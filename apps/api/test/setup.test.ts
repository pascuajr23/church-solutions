import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, inHours, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

const sessionsOf = async (id: string) =>
  ok(await w.admin.get(`/events/${id}`)).sessions.map((s: { id: string }) => s.id) as string[];

test("a satellite's team shows in each of its events and goes on their dates", async () => {
  const first = await w.event(w.admin, { name: 'Youth Night' });
  const second = await w.event(w.admin, { name: 'Worship Night' });
  const [singer, drummer] = [
    ok(await w.admin.post('/attendees', person())),
    ok(await w.admin.post('/attendees', person())),
  ];
  const { id } = ok(
    await w.admin.post(`/events/${first.id}/teams`, {
      name: 'Music band',
      shared: true,
      members: [
        { attendeeId: singer.id, role: 'Vocals' },
        { attendeeId: drummer.id, role: 'Drums' },
      ],
    }),
  );
  ok(await w.admin.post(`/events/${first.id}/teams`, { name: 'Only here', members: [] }));

  const there = ok(await w.admin.get(`/events/${second.id}/teams`));
  assert.deepEqual(
    there.map((t: { name: string; shared: boolean }) => [t.name, t.shared]),
    [['Music band', true]],
  );
  const result = ok(
    await w.admin.post(`/events/${second.id}/teams/${id}/apply`, { sessionIds: await sessionsOf(second.id) }),
  );
  assert.deepEqual(result, { assigned: 2, skipped: [] });

  // Keeping it for this event only takes it away from the others.
  ok(await w.admin.send('PUT', `/events/${second.id}/teams/${id}`, { name: 'Music band', members: [] }));
  assert.deepEqual(ok(await w.admin.get(`/events/${first.id}/teams`)).length, 1);
  assert.equal(ok(await w.admin.get(`/events/${second.id}/volunteers`)).length, 2, 'who serves stays');
});

test('a copy brings its teams, reminders and needs, and leaves registrations behind', async () => {
  const from = await w.event(w.admin, {
    name: 'Retreat',
    sessions: [1, 2].map((d) => ({ startsAt: inHours(24 * d), endsAt: inHours(24 * d + 4) })),
    regClosesAt: inHours(20),
  });
  const member = ok(await w.admin.post('/attendees', person()));
  ok(
    await w.admin.post(`/events/${from.id}/teams`, {
      name: 'Kitchen',
      members: [{ attendeeId: member.id, role: 'Cook' }],
    }),
  );
  ok(
    await w.admin.post(`/events/${from.id}/reminders`, {
      title: 'Bring a jacket',
      public: true,
      image: null,
    }),
  );
  ok(
    await w.admin.send('PUT', `/events/${from.id}/volunteer-needs`, {
      needs: [{ role: 'Usher', needed: 2 }],
    }),
  );
  ok(await w.admin.post(`/events/${from.id}/registrations`, { attendeeId: member.id }));

  const { id } = await w.event(
    w.admin,
    {
      name: 'Retreat next year',
      copyFrom: from.id,
      sessions: [366, 367].map((d) => ({ startsAt: inHours(24 * d), endsAt: inHours(24 * d + 4) })),
      regClosesAt: inHours(24 * 365),
    },
    false,
  );
  const [team] = ok(await w.admin.get(`/events/${id}/teams`));
  assert.equal(team.name, 'Kitchen');
  assert.deepEqual(
    team.members.map((m: { attendeeId: string }) => m.attendeeId),
    [member.id],
  );
  assert.deepEqual(
    ok(await w.admin.get(`/events/${id}/reminders`)).reminders.map((r: { title: string }) => r.title),
    ['Bring a jacket'],
  );
  const copy = ok(await w.admin.get(`/events/${id}`));
  assert.equal(copy.registeredCount, 0);
  assert.equal(copy.status, 'draft');
  assert.deepEqual(
    ok(await w.admin.get(`/events/${id}/volunteer-needs`)).map((n: { role: string }) => n.role),
    ['Usher'],
  );
});

test('an event kept as a template is offered until it is dropped', async () => {
  const { id } = await w.event(w.admin, { name: 'Camp template' }, false);
  const names = async () =>
    ok(await w.admin.get('/event-templates')).map((t: { name: string }) => t.name) as string[];
  assert.ok(!(await names()).includes('Camp template'));
  ok(await w.admin.post(`/events/${id}/template`, { template: true }));
  assert.ok((await names()).includes('Camp template'));
  assert.equal(ok(await w.admin.get(`/events/${id}`)).template, true);
  ok(await w.admin.post(`/events/${id}/template`, { template: false }));
  assert.ok(!(await names()).includes('Camp template'));
  // Someone who cannot make events sees none.
  const volunteer = await w.staff('Volunteer');
  assert.equal((await volunteer.client.get('/event-templates')).status, 403);
});

test('a session in a room of its own books that room and stops at its own limit', async () => {
  const { id: locationId } = ok(
    await w.admin.post('/locations', { branchId: w.main.id, name: 'Breakout A', isActive: true }),
  );
  const { id } = await w.event(w.admin, {
    sessions: [
      { name: 'Plenary', startsAt: inHours(1), endsAt: inHours(2) },
      { name: 'Breakout', startsAt: inHours(2), endsAt: inHours(3), locationId, capacity: 1 },
    ],
  });
  const [plenary, breakout] = ok(await w.admin.get(`/events/${id}`)).sessions;
  assert.deepEqual([plenary.capacity, breakout.capacity, breakout.locationName], [null, 1, 'Breakout A']);
  const booked = ok(await w.admin.get(`/location-bookings?from=${inHours(0)}&to=${inHours(4)}`));
  assert.deepEqual(
    booked
      .filter((b: { locationId: string }) => b.locationId === locationId)
      .map((b: { sessionName: string }) => b.sessionName),
    ['Breakout'],
  );

  const [first, second] = [
    ok(await w.admin.post('/attendees', person())),
    ok(await w.admin.post('/attendees', person())),
  ];
  for (const p of [first, second])
    ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: p.id }));
  const enter = (credential: string, sessionId: string) =>
    w.admin.post(`/events/${id}/check-ins`, { method: 'qr', credential, sessionId });
  ok(await enter(first.token, breakout.id));
  expectError(await enter(second.token, breakout.id), 'EVENT_FULL');
  expectError(await enter(first.token, breakout.id), 'DUPLICATE_CHECKIN');
  ok(await enter(second.token, plenary.id));
});
