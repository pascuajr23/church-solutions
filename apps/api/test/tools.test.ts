import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

test('a check-in just made can be undone at the scanner, only by whoever made it', async () => {
  const { id } = await w.event(w.admin, { name: 'Undo night' });
  const guest = ok(await w.admin.post('/attendees', person()));
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: guest.id }));
  const done = ok(await w.admin.post(`/events/${id}/check-ins`, { method: 'manual', attendeeId: guest.id }));
  assert.ok(done.attendanceId);
  const door = await w.staff('Check-in Lead');
  expectError(await door.client.post(`/events/${id}/check-ins/${done.attendanceId}/undo`), 'NOT_FOUND');
  ok(await w.admin.post(`/events/${id}/check-ins/${done.attendanceId}/undo`));
  expectError(await w.admin.post(`/events/${id}/check-ins/${done.attendanceId}/undo`), 'NOT_FOUND');
  // Taken back, so the right scan checks them in again.
  ok(await w.admin.post(`/events/${id}/check-ins`, { method: 'manual', attendeeId: guest.id }));
  await w.owner.query(
    `UPDATE attendance_records SET checked_in_at = now() - interval '5 minutes' WHERE event_id = $1`,
    [id],
  );
  const [late] = (
    await w.owner.query(`SELECT id FROM attendance_records WHERE event_id = $1 AND status = 'valid'`, [id])
  ).rows;
  expectError(await w.admin.post(`/events/${id}/check-ins/${late.id}/undo`), 'UNDO_TOO_LATE');
});

test("people check themselves in with their own phone from the door's QR code, when the event allows it", async () => {
  const { id } = await w.event(w.admin, { name: 'Phone night' });
  const member = await w.staff('Volunteer');
  ok(await w.admin.post(`/events/${id}/registrations`, { attendeeId: member.attendeeId }));
  expectError(await w.admin.get(`/events/${id}/phone-code`), 'NOT_FOUND');
  ok(
    await w.admin.send('PUT', `/events/${id}/options`, {
      registration: true,
      checkin: true,
      checkout: false,
      phoneCheckin: true,
    }),
  );
  assert.equal(ok(await w.admin.get(`/events/${id}`)).phoneCheckin, true);
  const { path } = ok(await w.admin.get(`/events/${id}/phone-code`));
  const code = new URL(path, 'http://x').searchParams.get('c')!;
  expectError(await member.client.post(`/my/check-in/${id}`, { code: 'wrong' }), 'NOT_FOUND');
  assert.equal(ok(await member.client.post(`/my/check-in/${id}`, { code })).status, 'CHECKED_IN');
  expectError(await member.client.post(`/my/check-in/${id}`, { code }), 'DUPLICATE_CHECKIN');
  // Turning check-in off turns phone check-in off with it.
  ok(
    await w.admin.send('PUT', `/events/${id}/options`, {
      registration: true,
      checkin: false,
      checkout: false,
    }),
  );
  assert.equal(ok(await w.admin.get(`/events/${id}`)).phoneCheckin, false);
});

test('people can be marked inactive one by one, and details to fix are listed', async () => {
  const twin = person({ firstName: 'Twinny', lastName: 'Same' });
  const a = ok(await w.admin.post('/attendees', twin));
  ok(await w.admin.post('/attendees', { ...twin, phone: '09170009999', forceReason: 'Testing duplicates' }));
  const dupes = ok(await w.admin.get('/attendees?show=duplicates')).items as { id: string }[];
  assert.ok(dupes.some((p) => p.id === a.id));
  const noPhone = ok(await w.admin.post('/attendees', person({ phone: null })));
  assert.ok(
    (ok(await w.admin.get('/attendees?show=no-phone')).items as { id: string }[]).some(
      (p) => p.id === noPhone.id,
    ),
  );
  ok(await w.admin.send('PUT', `/attendees/${a.id}/status`, { status: 'inactive' }));
  assert.equal(ok(await w.admin.get(`/attendees/${a.id}`)).status, 'inactive');
  const volunteer = await w.staff('Volunteer');
  assert.equal(
    (await volunteer.client.send('PUT', `/attendees/${a.id}/status`, { status: 'active' })).status,
    403,
  );
});

test('a copied event brings its roles needed; events filter by life stage', async () => {
  const from = await w.event(w.admin, { name: 'Original' });
  await w.owner.query(`INSERT INTO volunteer_needs (event_id, role, needed) VALUES ($1, 'Usher', 3)`, [
    from.id,
  ]);
  const copy = await w.event(w.admin, { name: 'Copy', copyFrom: from.id });
  const { rows } = await w.owner.query('SELECT role, needed FROM volunteer_needs WHERE event_id = $1', [
    copy.id,
  ]);
  assert.deepEqual(rows, [{ role: 'Usher', needed: 3 }]);

  const b1g = (ok(await w.admin.get('/life-stages')) as { id: string; name: string }[]).find(
    (s) => s.name === 'B1G',
  )!;
  const tagged = await w.event(w.admin, { name: 'Staged', lifeStageId: b1g.id });
  const names = (ok(await w.admin.get(`/events?lifeStage=${b1g.id}`)).items as { id: string }[]).map(
    (e) => e.id,
  );
  assert.deepEqual(names, [tagged.id]);
});

test('errors from screens are listed for administrators only', async () => {
  const volunteer = await w.staff('Volunteer');
  ok(await volunteer.client.post('/errors', { message: 'Camera failed', page: '/checkin/x' }));
  const list = ok(await w.admin.get('/errors')) as { what: string; where: string }[];
  assert.ok(list.some((e) => e.what === 'Camera failed' && e.where === 'screen'));
  assert.equal((await volunteer.client.get('/errors')).status, 403);
});
