import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { PastoralService } from '../src/care/pastoral.service.js';
import { dgroupLate } from '../src/lib/people.js';
import { createWorld, expectError, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

const someone = async (changes = {}) => ok(await w.admin.post('/attendees', person(changes))).id as string;

/**
 * A D-group that met each of the last 20 weeks; each member came to the meetings the listed weeks ago.
 * Members joined 30 weeks ago unless `joined` says how many weeks ago.
 */
async function dgroup(
  came: Record<string, number[]>,
  leaderId: string | null = null,
  joined: Record<string, number> = {},
) {
  const { rows } = await w.owner.query(
    `INSERT INTO dgroups (id, name, branch_id, leader_attendee_id) VALUES (gen_random_uuid(), 'Test group', $1, $2) RETURNING id`,
    [w.main.id, leaderId],
  );
  const id = rows[0].id as string;
  await w.owner.query(
    `INSERT INTO dgroup_meetings (id, dgroup_id, met_at, topic)
     SELECT gen_random_uuid(), $1, now() - n * interval '7 days', 'Study' FROM generate_series(1, 20) n`,
    [id],
  );
  for (const [attendee, ago] of Object.entries(came)) {
    await w.owner.query(
      `INSERT INTO dgroup_members (attendee_id, dgroup_id, joined_at) VALUES ($1, $2, now() - $3 * interval '7 days')`,
      [attendee, id, joined[attendee] ?? 30],
    );
    await w.owner.query(
      `INSERT INTO dgroup_meeting_people (meeting_id, attendee_id)
       SELECT t.id, $2 FROM dgroup_meetings t
       WHERE t.dgroup_id = $1 AND round(extract(epoch FROM now() - t.met_at) / 604800) = ANY($3::int[])`,
      [id, attendee, ago],
    );
  }
  return id;
}

test('each person has a pattern, and the care list shows who slips away and who cares for them', async () => {
  const [regular, slipping, away, back, fresh, once] = [
    await someone(),
    await someone(),
    await someone(),
    await someone(),
    await someone(),
    await someone(),
  ];
  await dgroup(
    {
      [regular]: [1, 2, 3, 5],
      [slipping]: [3, 4, 5, 7], // missed the last 2 meetings
      [away]: [6, 7, 8, 9],
      [back]: [1, 6, 7, 8],
      [fresh]: [1],
      [once]: [15], // one meeting long ago is not someone who used to come
    },
    null, // no leader to tell, so they go straight to the pastors
    { [fresh]: 2 },
  );
  await w.app.get(PastoralService).followUps();
  const pattern = async (id: string) => ok(await w.admin.get(`/attendees/${id}/pattern`)).pattern;
  assert.equal(await pattern(regular), 'regular');
  assert.equal(await pattern(slipping), 'slipping');
  assert.equal(await pattern(away), 'away');
  assert.equal(await pattern(back), 'back');
  assert.equal(await pattern(fresh), 'new');
  assert.equal(await pattern(await someone()), 'none');

  const carer = await w.staff('Care Team');
  const list = ok(await carer.client.get('/care/list'));
  const ids = list.people.map((p: { attendeeId: string }) => p.attendeeId);
  assert.ok(ids.includes(slipping) && ids.includes(away));
  assert.ok(!ids.includes(regular) && !ids.includes(once) && !ids.includes(back));
  assert.ok(list.carers.some((c: { id: string }) => c.id === carer.id));
  assert.equal(
    list.places.find((b: { branchId: string }) => b.branchId === w.main.id).counts.slipping >= 1,
    true,
  );
  assert.ok(
    ok(await carer.client.get('/care/list?pattern=back')).people.some(
      (p: { attendeeId: string }) => p.attendeeId === back,
    ),
  );

  // Given to the carer, reached, and still there until they come back.
  expectError(await carer.client.post(`/care/list/${slipping}/reached`), 'NOT_FOUND');
  const stranger = await w.staff('Volunteer');
  expectError(await carer.client.send('PUT', `/care/list/${slipping}`, { userId: stranger.id }), 'FORBIDDEN');
  ok(await carer.client.send('PUT', `/care/list/${slipping}`, { userId: carer.id }));
  ok(await carer.client.post(`/care/list/${slipping}/reached`));
  const row = ok(await carer.client.get('/care/list')).people.find(
    (p: { attendeeId: string }) => p.attendeeId === slipping,
  );
  assert.equal(row.assignedTo.id, carer.id);
  assert.ok(row.reachedAt);
  expectError(await stranger.client.get('/care/list'), 'FORBIDDEN');
});

test('a slipping member goes to their D-group leader first, and to the pastors only after a month', async () => {
  const leader = await w.staff('Volunteer');
  const [keen, gone, quiet] = [await someone(), await someone(), await someone()];
  const group = await dgroup(
    { [keen]: [1, 2, 3, 4], [gone]: [8, 9, 10], [quiet]: [3, 4, 5] },
    leader.attendeeId,
  );
  assert.ok((await w.app.get(PastoralService).followUps()) >= 2);
  const told = await w.owner.query(`SELECT title FROM notifications WHERE attendee_id = $1 ORDER BY title`, [
    leader.attendeeId,
  ]);
  assert.equal(told.rows.length, 2);
  assert.match(told.rows[0].title, /missed the last \d+ meetings of Test group/);
  await w.app.get(PastoralService).followUps(); // told once only
  assert.equal(
    (
      await w.owner.query(`SELECT count(*)::int AS n FROM notifications WHERE attendee_id = $1`, [
        leader.attendeeId,
      ])
    ).rows[0].n,
    2,
  );

  const mine = ok(await leader.client.get('/my/dgroup-care')).groups[0];
  const of = (id: string) => mine.members.find((m: { attendeeId: string }) => m.attendeeId === id);
  assert.equal(of(gone).pattern, 'away');
  assert.equal(of(quiet).pattern, 'slipping');
  assert.equal(of(gone).needsVisit, true);
  assert.equal(of(keen).needsVisit, false);

  // The leader has a month: not on the pastors' list yet.
  const onList = async () =>
    ok(await w.admin.get('/care/list')).people.map((p: { attendeeId: string }) => p.attendeeId) as string[];
  assert.ok(!(await onList()).includes(gone));
  ok(await leader.client.post(`/my/dgroup-care/${quiet}/reached`));
  expectError(await leader.client.post(`/my/dgroup-care/${keen}/reached`), 'NOT_FOUND');
  await w.owner.query(`UPDATE leader_followups SET notified_at = now() - interval '31 days'`);
  const later = await onList();
  assert.ok(later.includes(gone) && !later.includes(quiet));
  assert.equal(
    ok(await w.admin.get('/care/list')).people.find((p: { attendeeId: string }) => p.attendeeId === gone)
      .leader.told,
    true,
  );

  // Assigning a volunteer who is missing meetings flags them.
  const { rows } = await w.owner.query(
    `SELECT ${dgroupLate('a')} AS late FROM attendees a WHERE a.id = ANY($1) ORDER BY a.id = $2 DESC`,
    [[gone, keen], gone],
  );
  assert.deepEqual(
    rows.map((r) => r.late),
    [true, false],
  );

  const health = ok(await w.admin.get('/dgroup-health')).find((g: { id: string }) => g.id === group);
  assert.deepEqual([health.members, health.quiet], [3, false]);
  expectError(await leader.client.get('/dgroup-health'), 'FORBIDDEN');
});

test('texts, notices and report emails can each be turned off; password emails cannot', async () => {
  const pastor = await w.staff('Pastor');
  assert.deepEqual(ok(await pastor.client.get('/my/messages')), {
    texts: true,
    notices: true,
    reports: true,
  });
  ok(await pastor.client.send('PATCH', '/my/messages', { texts: false, notices: false }));
  const phone = (
    await w.owner.query('SELECT phone_normalized FROM attendees WHERE id = $1', [pastor.attendeeId])
  ).rows[0].phone_normalized;
  assert.equal(
    (await w.owner.query('SELECT source FROM sms_opt_outs WHERE phone = $1', [phone])).rows[0].source,
    'person',
  );

  // A notice for someone who turned them off is not shown, but the log says so.
  const { notify } = await import('../src/lib/notify.js');
  const q = ((sql: string, params: unknown[]) => w.owner.query(sql, params).then((r) => r.rows)) as never;
  await notify(q, pastor.attendeeId, 'You serve on Sunday');
  const shown = (
    await w.owner.query('SELECT count(*)::int AS n FROM notifications WHERE attendee_id = $1', [
      pastor.attendeeId,
    ])
  ).rows[0].n;
  const logged = (
    await w.owner.query(`SELECT status FROM message_log WHERE attendee_id = $1 AND channel = 'notice'`, [
      pastor.attendeeId,
    ])
  ).rows;
  assert.equal(shown, 0);
  assert.deepEqual(
    logged.map((r) => r.status),
    ['opted_out'],
  );

  // Those who manage people can set it for someone who asked, report emails too when they have an account.
  ok(await w.admin.send('PATCH', `/attendees/${pastor.attendeeId}/messages`, { reports: false }));
  assert.equal(ok(await pastor.client.get('/my/messages')).reports, false);
  ok(await w.admin.send('PATCH', `/attendees/${pastor.attendeeId}/messages`, { reports: true }));
  const door = await w.staff('Check-in Personnel');
  expectError(
    await door.client.send('PATCH', `/attendees/${pastor.attendeeId}/messages`, { texts: false }),
    'FORBIDDEN',
  );
  const guest = await someone();
  ok(await w.admin.send('PATCH', `/attendees/${guest}/messages`, { texts: false }));
  assert.equal(ok(await w.admin.get(`/attendees/${guest}/messages`)).texts, false);
  ok(await w.admin.send('PATCH', `/attendees/${guest}/messages`, { texts: true }));
  assert.equal(ok(await w.admin.get(`/attendees/${guest}/messages`)).texts, true);

  // The signed Stop link in a report email works without signing in; a made-up one does not.
  const { unsubscribeToken } = await import('../src/lib/unsubscribe.js');
  process.env.APP_SECRET = 'test-secret-'.repeat(4);
  ok(await w.anon().post(`/public/unsubscribe/${unsubscribeToken(pastor.id)}`));
  assert.equal(ok(await pastor.client.get('/my/messages')).reports, false);
  expectError(await w.anon().post(`/public/unsubscribe/${pastor.id}.forged`), 'LINK_EXPIRED');
});

test('a rotation rests volunteers after four weeks in a row', async () => {
  const { weeksInARow } = await import('../src/volunteers/volunteers.service.js');
  const tired = await someone();
  const { id } = await w.event(w.admin);
  await w.owner.query(
    `WITH s AS (INSERT INTO event_sessions (id, event_id, starts_at, ends_at)
       SELECT gen_random_uuid(), $1, date_trunc('week', now()) - n * interval '7 days' + interval '2 days',
              date_trunc('week', now()) - n * interval '7 days' + interval '2 days 1 hour'
       FROM generate_series(1, 4) n RETURNING id)
     INSERT INTO session_volunteers (session_id, attendee_id, role) SELECT id, $2, 'Usher' FROM s`,
    [id, tired],
  );
  const { rows } = await w.owner.query(`SELECT ${weeksInARow('$1::uuid', 'now()')} AS n`, [tired]);
  assert.equal(rows[0].n, 4);
});

test('notices that reach nobody go on the care team list to call, until someone calls', async () => {
  const { notify } = await import('../src/lib/notify.js');
  const q = ((sql: string, params: unknown[]) => w.owner.query(sql, params).then((r) => r.rows)) as never;
  const noAccount = await someone();
  const withAccount = await w.staff('Volunteer');
  await notify(q, noAccount, 'Your child was picked up');
  await notify(q, withAccount.attendeeId, 'You serve on Sunday'); // they can read it in the app
  const carer = await w.staff('Care Team');
  const list = ok(await carer.client.get('/care/to-call'));
  const row = list.find((p: { attendeeId: string }) => p.attendeeId === noAccount);
  assert.equal(row.reason, 'no_account');
  assert.equal(row.notices[0].title, 'Your child was picked up');
  assert.ok(!list.some((p: { attendeeId: string }) => p.attendeeId === withAccount.attendeeId));
  ok(await carer.client.post(`/care/to-call/${noAccount}/called`));
  assert.ok(
    !ok(await carer.client.get('/care/to-call')).some(
      (p: { attendeeId: string }) => p.attendeeId === noAccount,
    ),
  );
  expectError(await carer.client.post(`/care/to-call/${noAccount}/called`), 'NOT_FOUND');
});
