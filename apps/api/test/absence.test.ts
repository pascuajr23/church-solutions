import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

const someone = async () => ok(await w.admin.post('/attendees', person())).id as string;

test('leaders and staff see who has been away from services and from their D-group', async () => {
  const leader = await w.staff('Volunteer');
  const [away, regular, skipper] = [await someone(), await someone(), await someone()];
  // A weekly service with one session a week for ten weeks. Away came in weeks 4 to 9 ago, regular also last week.
  const { id: eventId } = await w.event(w.admin);
  await w.owner.query(
    'UPDATE events SET recurring = true, registration = false, checkin = true, reg_opens_at = NULL, reg_closes_at = NULL WHERE id = $1',
    [eventId],
  );
  await w.owner.query(
    `WITH s AS (INSERT INTO event_sessions (id, event_id, starts_at, ends_at)
                SELECT gen_random_uuid(), $1, now() - n * interval '7 days', now() - n * interval '7 days' + interval '1 hour'
                FROM generate_series(1, 9) n RETURNING id, starts_at)
     INSERT INTO attendance_records (id, event_id, session_id, attendee_id, checked_in_at, method)
     SELECT gen_random_uuid(), $1, s.id, p.id, s.starts_at, 'qr' FROM s, unnest($2::uuid[]) p(id)
     WHERE s.starts_at < now() - interval '22 days' OR p.id = $3`,
    [eventId, [away, regular], regular],
  );
  // A D-group with three meetings since everyone joined. Skipper came to none of them.
  await w.owner.query(
    `WITH g AS (INSERT INTO dgroups (id, name, branch_id, leader_attendee_id) VALUES (gen_random_uuid(), 'Reach', $1, $2) RETURNING id),
       j AS (INSERT INTO dgroup_members (attendee_id, dgroup_id, joined_at) SELECT p, g.id, now() - interval '90 days' FROM g, unnest($3::uuid[]) p),
       m AS (INSERT INTO dgroup_meetings (id, dgroup_id, met_at, topic)
             SELECT gen_random_uuid(), g.id, now() - n * interval '7 days', 'Grace' FROM g, generate_series(1, 3) n RETURNING id)
     INSERT INTO dgroup_meeting_people SELECT m.id, p FROM m, unnest($4::uuid[]) p`,
    [w.main.id, leader.attendeeId, [away, regular, skipper], [away, regular]],
  );

  const missing = ok(await leader.client.get('/my/missing'));
  const by = Object.fromEntries(missing.map((m: any) => [m.id, [m.missedServices, m.missedDgroup]]));
  assert.deepEqual(by, { [away]: [true, false], [skipper]: [false, true] });

  const shown = async (show: string) =>
    ok(await w.admin.get(`/attendees?show=${show}`)).items.map((a: { id: string }) => a.id);
  assert.deepEqual(await shown('missed-services'), [away]);
  assert.deepEqual(await shown('missed-dgroup'), [skipper]);
  // Someone who leads nothing sees nobody.
  assert.deepEqual(ok(await (await w.staff('Volunteer')).client.get('/my/missing')), []);
});

test('checking in at a recurring event tells the streak of sessions in a row', async () => {
  const regular = await someone();
  const { id: eventId } = await w.event(w.admin);
  await w.owner.query(
    'UPDATE events SET recurring = true, registration = false, checkin = true, reg_opens_at = NULL, reg_closes_at = NULL WHERE id = $1',
    [eventId],
  );
  // Sessions 1 to 3 weeks ago; they came the last two weeks but missed the third.
  await w.owner.query(
    `WITH s AS (INSERT INTO event_sessions (id, event_id, starts_at, ends_at)
                SELECT gen_random_uuid(), $1, now() - n * interval '7 days', now() - n * interval '7 days' + interval '1 hour'
                FROM generate_series(1, 3) n RETURNING id, starts_at)
     INSERT INTO attendance_records (id, event_id, session_id, attendee_id, checked_in_at, method)
     SELECT gen_random_uuid(), $1, s.id, $2, s.starts_at, 'qr' FROM s WHERE s.starts_at > now() - interval '15 days'`,
    [eventId, regular],
  );
  const done = ok(
    await w.admin.post(`/events/${eventId}/check-ins`, { method: 'manual', attendeeId: regular }),
  );
  assert.equal(done.streak, 3);
});
