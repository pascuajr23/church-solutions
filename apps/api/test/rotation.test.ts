import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createWorld, expectError, inHours, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

test('a month is filled fairly, each volunteer says yes or no, and they can swap', async () => {
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const month = next.toISOString().slice(0, 7);
  const sunday = (day: number) => `${month}-${String(day).padStart(2, '0')}T02:00:00.000Z`;
  const until = (day: number) => `${month}-${String(day).padStart(2, '0')}T04:00:00.000Z`;
  const { id } = await w.event(w.admin, {
    name: 'Sundays',
    sessions: [5, 12, 19].map((d) => ({ startsAt: sunday(d), endsAt: until(d) })),
  });
  ok(await w.admin.send('PUT', `/events/${id}/volunteer-needs`, { needs: [{ role: 'Usher', needed: 1 }] }));
  const { rows } = await w.owner.query(`SELECT id FROM ministries WHERE name = 'Ushers' AND branch_id = $1`, [
    w.main.id,
  ]);
  const people = [await w.staff('Volunteer'), await w.staff('Volunteer'), await w.staff('Volunteer')];
  for (const p of people)
    await w.owner.query(`INSERT INTO ministry_members VALUES ($1, $2, '{Usher}')`, [
      rows[0].id,
      p.attendeeId,
    ]);

  expectError(await people[0]!.client.post(`/events/${id}/rotation`, { month }), 'FORBIDDEN');
  const result = ok(await w.admin.post(`/events/${id}/rotation`, { month }));
  assert.deepEqual(result, { assigned: 3, short: [] });
  const slotOf = async (p: (typeof people)[number]) =>
    ok(await p.client.get('/my/volunteering')).assignments.filter(
      (a: { eventId: string }) => a.eventId === id,
    );
  const mine = await Promise.all(people.map(slotOf));
  assert.deepEqual(
    mine.map((m) => m.map((a: any) => a.answer)),
    [['pending'], ['pending'], ['pending']],
    'one Sunday each',
  );
  // Filling again adds nobody: every slot has someone.
  assert.deepEqual(ok(await w.admin.post(`/events/${id}/rotation`, { month })), { assigned: 0, short: [] });

  const [first, second, third] = mine.map((m) => m[0].sessionId as string);
  ok(await people[1]!.client.post(`/my/volunteering/${second}/answer`, { accept: true }));
  ok(await people[0]!.client.post(`/my/volunteering/${first}/answer`, { accept: false }));
  expectError(
    await people[0]!.client.post(`/my/volunteering/${first}/answer`, { accept: true }),
    'NOT_FOUND',
  );
  assert.match(ok(await w.admin.get('/my/notifications'))[0]?.title ?? '', /cannot serve/);
  // The slot is open again, and filling the month gives it to whoever has the fewest, here the one who said no has none.
  const again = ok(await w.admin.post(`/events/${id}/rotation`, { month }));
  assert.equal(again.assigned, 1);

  // Swapping: the third asks the second, who is free that Sunday.
  const candidates = ok(await people[2]!.client.get(`/my/volunteering/${third}/swap`));
  assert.ok(candidates.some((c: { attendeeId: string }) => c.attendeeId === people[1]!.attendeeId));
  ok(await people[2]!.client.post(`/my/volunteering/${third}/swap`, { attendeeId: people[1]!.attendeeId }));
  const [offer] = ok(await people[1]!.client.get('/my/swaps'));
  assert.equal(offer.incoming, true);
  ok(await people[1]!.client.post(`/my/swaps/${offer.id}`, { accept: true }));
  const after2 = (await slotOf(people[1]!)).map((a: any) => a.sessionId).sort();
  assert.deepEqual(after2, [second, third].sort());
  assert.deepEqual(await slotOf(people[2]!), []);
  assert.match(ok(await people[2]!.client.get('/my/notifications'))[0].title, /was taken/);
});

test('a saved team goes on any dates in one go, and deleting it keeps who serves', async () => {
  const event = await w.event(w.admin, {
    sessions: [1, 2, 3].map((d) => ({ startsAt: inHours(24 * d), endsAt: inHours(24 * d + 2) })),
  });
  const sessions = ok(await w.admin.get(`/events/${event.id}`)).sessions.map((s: { id: string }) => s.id);
  const p1 = ok(await w.admin.post('/attendees', person()));
  const p2 = ok(await w.admin.post('/attendees', person()));
  const { id } = ok(
    await w.admin.post(`/events/${event.id}/teams`, {
      name: 'Music team',
      members: [
        { attendeeId: p1.id, role: 'Vocals' },
        { attendeeId: p2.id, role: 'Drums' },
      ],
    }),
  );
  expectError(
    await w.admin.post(`/events/${event.id}/teams`, { name: 'music TEAM', members: [] }),
    'CONFLICT',
  );
  const result = ok(await w.admin.post(`/events/${event.id}/teams/${id}/apply`, { sessionIds: sessions }));
  assert.deepEqual(result, { assigned: 2, skipped: [] });
  const serving = async () => (ok(await w.admin.get(`/events/${event.id}/volunteers`)) as unknown[]).length;
  assert.equal(await serving(), 6);
  const [team] = ok(await w.admin.get(`/events/${event.id}/teams`));
  assert.deepEqual(
    team.members.map((m: { role: string }) => m.role),
    ['Drums', 'Vocals'],
  );
  ok(await w.admin.post(`/events/${event.id}/teams/${id}/delete`));
  assert.deepEqual(ok(await w.admin.get(`/events/${event.id}/teams`)), []);
  assert.equal(await serving(), 6);
});
