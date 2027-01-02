import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createWorld, expectError, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

test('stations report in, offline refusals wait for one review, and staff see the status', async () => {
  const event = await w.event(w.admin);
  await w.owner.query(
    `UPDATE event_sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '1 hour' WHERE event_id = $1`,
    [event.id],
  );
  ok(
    await w.admin.send('PUT', `/events/${event.id}/options`, {
      registration: false,
      checkin: true,
      checkout: false,
    }),
  );
  const door = await w.staff('Check-in Personnel');
  const [front, side] = [randomUUID(), randomUUID()];
  const beat = (deviceId: string, changes = {}) =>
    door.client.post(`/events/${event.id}/stations`, {
      deviceId,
      label: 'Front door',
      waiting: 0,
      lastSyncAt: null,
      online: true,
      ...changes,
    });
  ok(await beat(front));
  ok(await beat(side, { label: 'Side door', waiting: 3, online: false }));
  // Heard from long ago: silent, whatever it said then.
  ok(await beat(randomUUID(), { label: 'Old tablet' }));
  await w.owner.query(
    `UPDATE check_in_stations SET seen_at = now() - interval '10 minutes' WHERE label = 'Old tablet'`,
  );

  const stations = ok(await w.admin.get('/stations'));
  const state = (label: string) => stations.find((s: { label: string }) => s.label === label)?.state;
  assert.equal(state('Front door'), 'connected');
  assert.equal(state('Side door'), 'offline');
  assert.equal(state('Old tablet'), 'silent');
  assert.equal(stations[0].label, 'Side door', 'scans waiting come first');
  expectError(await door.client.get('/stations'), 'FORBIDDEN');

  // Scanned offline, sent twice: the second is already in, and kept for review.
  const issued = ok(await w.admin.post('/attendees', person()));
  const queued = {
    method: 'qr',
    credential: issued.token,
    queuedAt: new Date().toISOString(),
    deviceId: side,
  };
  ok(await door.client.post(`/events/${event.id}/check-ins`, queued));
  expectError(await door.client.post(`/events/${event.id}/check-ins`, queued), 'DUPLICATE_CHECKIN');
  // Refused live at the door is answered there, not kept.
  expectError(
    await door.client.post(`/events/${event.id}/check-ins`, { method: 'qr', credential: issued.token }),
    'DUPLICATE_CHECKIN',
  );
  const [conflict, ...rest] = ok(await w.admin.get('/sync-conflicts'));
  assert.equal(rest.length, 0);
  assert.equal(conflict.code, 'DUPLICATE_CHECKIN');
  assert.equal(conflict.attendeeId, issued.id);

  const status = ok(await door.client.get('/status'));
  assert.equal(status.stations.waiting, 3);
  assert.equal(status.conflictsToReview, 1);
  assert.ok(['live', 'degraded'].includes(status.state));

  ok(await w.admin.post(`/sync-conflicts/${conflict.id}/review`, {}));
  expectError(await w.admin.post(`/sync-conflicts/${conflict.id}/review`, {}), 'NOT_FOUND');
  assert.equal(ok(await w.admin.get('/sync-conflicts')).length, 0);
  assert.ok(ok(await w.admin.get('/sync-conflicts?all=1'))[0].reviewedBy);
});
