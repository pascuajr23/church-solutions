import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, guardian, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

const issue = async (changes = {}) => ok(await w.admin.post('/attendees', person(changes)));
const kid = () => issue({ birthDate: '2021-03-03', guardian });

test('a full kids room points to the next one; ratios, care notes, the pickup log and the report', async () => {
  const parent = await issue({ phone: '09171112222' });
  const stranger = await issue();
  const [first, second] = [await kid(), await kid()];
  for (const c of [first, second])
    ok(await w.admin.post(`/attendees/${c.id}/guardian`, { churchId: parent.churchId }));

  const event = await w.event(w.admin);
  await w.owner.query(
    `UPDATE event_sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '1 hour' WHERE event_id = $1`,
    [event.id],
  );
  ok(
    await w.admin.send('PUT', `/events/${event.id}/options`, {
      registration: true,
      checkin: true,
      checkout: true,
    }),
  );
  const room = { capacity: null, perAdult: null, minAge: null, maxAge: null };
  expectError(
    await w.admin.send('PUT', `/events/${event.id}/kid-rooms`, {
      rooms: [
        { ...room, name: 'Toddlers' },
        { ...room, name: 'toddlers' },
      ],
    }),
    'VALIDATION_FAILED',
  );
  ok(
    await w.admin.send('PUT', `/events/${event.id}/kid-rooms`, {
      rooms: [
        { ...room, name: 'Toddlers', capacity: 1, perAdult: 4, maxAge: 5 },
        { ...room, name: 'Big kids', minAge: 6 },
        { ...room, name: 'Preschool', maxAge: 6 },
      ],
    }),
  );
  ok(
    await w.admin.send('PUT', `/attendees/${first.id}/care`, {
      allergies: 'Peanuts',
      medical: null,
      custody: 'Only the mother picks up',
    }),
  );

  const desk = await w.staff('NxtGen Personnel');
  const base = `/events/${event.id}/nxtgen`;
  const drop = (childIds: string[], name = 'Toddlers') =>
    desk.client.post(`${base}/drop-off`, { credential: parent.churchId, room: name, childIds });
  ok(await drop([first.id]));
  // Full: it names the next room that fits a five-year-old, skipping Big kids.
  const full = await drop([second.id]);
  expectError(full, 'ROOM_FULL');
  assert.match(full.body.title, /Toddlers is full.*Preschool has room/);
  ok(await drop([second.id], 'Preschool'));

  const board = ok(await desk.client.get(`${base}/board`));
  assert.ok(board.session);
  const toddlers = board.rooms.find((r: { name: string }) => r.name === 'Toddlers');
  assert.equal(toddlers.children, 1);
  assert.equal(toddlers.adults, null);
  ok(await desk.client.post(`${base}/adults`, { sessionId: board.session.id, room: 'Toddlers', adults: 0 }));
  assert.equal(
    ok(await desk.client.get(`${base}/board`)).rooms.find((r: { name: string }) => r.name === 'Toddlers')
      .adults,
    0,
  );
  assert.equal(ok(await desk.client.get(`${base}/care/${first.id}`)).allergies, 'Peanuts');
  expectError(await desk.client.get(`${base}/care/${stranger.id}`), 'NOT_FOUND');

  // Turned away, and logged even though nothing changed.
  expectError(
    await desk.client.post(`${base}/pick-up`, { credential: stranger.token, childIds: [first.id] }),
    'NOT_A_PICKUP',
  );
  ok(
    await desk.client.post(`${base}/pick-up`, {
      credential: parent.token,
      childIds: [first.id],
      stationLabel: 'Door 2',
    }),
  );
  const log = ok(await desk.client.get(`${base}/log`));
  const refused = log.find((l: { kind: string }) => l.kind === 'refused');
  assert.equal(refused.childId, first.id);
  assert.ok(refused.by);
  const picked = log.find(
    (l: { kind: string; childId: string }) => l.kind === 'pickup' && l.childId === first.id,
  );
  assert.equal(picked.station, 'Door 2');
  assert.ok(picked.by && picked.by !== refused.by);
  assert.equal(ok(await w.admin.get(`/attendees/${first.id}/pickups-log`)).length, 2);

  assert.equal(ok(await w.admin.get(`/attendees/${first.id}/care`)).custody, 'Only the mother picks up');

  // After the session ends, whoever is still inside is listed with their guardian's number.
  await w.owner.query(
    `UPDATE event_sessions SET ends_at = now() - interval '1 minute', starts_at = now() - interval '2 hours' WHERE event_id = $1`,
    [event.id],
  );
  const [still] = ok(await desk.client.get(`${base}/board`)).stillHere;
  assert.equal(still.childId, second.id);
  assert.equal(still.guardianPhone, '09171112222');

  const { kids } = ok(await w.admin.get(`/events/${event.id}/reports/summary`));
  assert.equal(kids.children, 2);
  assert.equal(kids.pickedUp, 1);
  assert.equal(kids.refused, 1);
  // One toddler, no adults counted in: a breach.
  assert.equal(kids.breaches, 1);
  // Nobody outside kids staff reads the notes.
  const volunteer = await w.staff('Volunteer');
  expectError(await volunteer.client.get(`/attendees/${first.id}/care`), 'FORBIDDEN');
});
