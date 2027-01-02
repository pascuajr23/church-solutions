import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { type Client, createWorld, ok, person, type World } from './harness.js';

let w: World;
before(async () => {
  w = await createWorld();
});
after(() => w.close());

const soon = (ms: number) => new Date(Date.now() + ms).toISOString();
const eventBody = (branchId: string) => ({
  name: 'Try',
  description: null,
  locationText: 'Hall',
  sessions: [{ startsAt: soon(9e6), endsAt: soon(1e7) }],
  regOpensAt: soon(-1e6),
  regClosesAt: soon(8e6),
  capacity: null,
  branchId,
});

/** Every role tries the same things from satellite A, under hub H with satellite B. Prints who may do what. */
test('roles: each satellite on its own, pastors and administrators may bring in others', async () => {
  const hub = await w.place('Hub H', 'HH', 'hub');
  const a = await w.place('Satellite A', 'SA', 'satellite', hub);
  const b = await w.place('Satellite B', 'SB', 'satellite', hub);
  const roles: { id: string; name: string }[] = ok(await w.admin.get('/roles'));
  const checkIn = roles.find((r) => r.name === 'Check-in Personnel')!.id;
  let n = 0;
  const at = async (place: string, last = `Fresh${++n}`) =>
    ok(await w.admin.post('/attendees', person({ branchId: place, lastName: last }))).id as string;
  const [personA, personB] = [await at(a, 'Aquino'), await at(b, 'Bautista')];
  const eventOf = async (by: Client, place: string) => {
    const made = await by.post('/events', eventBody(place));
    if (made.status >= 300) return null;
    return {
      id: made.body.id as string,
      session: ok(await by.get(`/events/${made.body.id}`)).sessions[0].id,
    };
  };
  const [eventA, eventB] = [(await eventOf(w.admin, a))!, (await eventOf(w.admin, b))!];
  const assign = async (by: Client, event: { id: string; session: string }, place: string) =>
    by.post(`/events/${event.id}/volunteers`, {
      attendeeId: await at(place),
      role: 'Parking',
      sessionIds: [event.session],
    });
  const actions: Record<string, (c: Client) => Promise<{ status: number; body: any }>> = {
    'see A person': (c) => c.get(`/attendees/${personA}`),
    'see B person': (c) => c.get(`/attendees/${personB}`),
    'find B by name': async (c) => {
      const r = await c.get('/attendees?q=Bautista');
      return { ...r, status: r.status === 200 && !r.body.items.length ? 404 : r.status };
    },
    'see B event': (c) => c.get(`/events/${eventB.id}`),
    'make A event': (c) => c.post('/events', eventBody(a)),
    'assign A person': (c) => assign(c, eventA, a),
    'assign B person': (c) => assign(c, eventA, b),
    'own event: A person': async (c) => {
      const mine = await eventOf(c, a);
      return mine ? assign(c, mine, a) : { status: 403, body: null };
    },
    'own event: B person': async (c) => {
      const mine = await eventOf(c, a);
      return mine ? assign(c, mine, b) : { status: 403, body: null };
    },
    'give role at A': async (c) =>
      c.post('/users', {
        email: `grant${++n}@example.test`,
        attendeeId: await at(a),
        roles: [{ roleId: checkIn, branchId: a }],
      }),
    'give role at B': async (c) =>
      c.post('/users', {
        email: `grant${++n}@example.test`,
        attendeeId: await at(b),
        roles: [{ roleId: checkIn, branchId: b }],
      }),
    analytics: (c) => c.get('/analytics'),
  };
  const actors: [string, Client][] = [['System Administrator', w.admin]];
  actors.push(['Hub Administrator', (await w.staff('Hub Administrator', { home: a, at: hub })).client]);
  for (const role of roles.map((r) => r.name).filter((r) => !/System|Hub/.test(r)))
    actors.push([role, (await w.staff(role, { home: a, at: a })).client]);
  const rows: Record<string, Record<string, string>> = {};
  for (const [name, client] of actors) {
    rows[name] = {};
    for (const [action, run] of Object.entries(actions)) {
      const r = await run(client);
      rows[name]![action] = r.status < 300 ? 'yes' : [403, 404].includes(r.status) ? 'no' : String(r.status);
    }
  }
  console.log('ROLE-MATRIX ' + JSON.stringify(rows));
  const who = (action: string) =>
    Object.keys(rows)
      .filter((r) => rows[r]![action] === 'yes')
      .sort();
  // Each satellite works on its own: nobody at A sees B, only the places above both do.
  for (const action of ['see B person', 'find B by name', 'see B event', 'give role at B'])
    assert.deepEqual(who(action), ['Hub Administrator', 'System Administrator'], action);
  // A ministry head, life stage head or coordinator serves with their own people; pastors and administrators may bring in others.
  assert.deepEqual(who('own event: A person'), [
    'Hub Administrator',
    'Life Stage Head',
    'Ministry Head',
    'Pastor',
    'Satellite Administrator',
    'System Administrator',
  ]);
  assert.deepEqual(who('assign B person'), [
    'Hub Administrator',
    'Pastor',
    'Satellite Administrator',
    'System Administrator',
  ]);
  assert.deepEqual(who('own event: B person'), [
    'Hub Administrator',
    'Pastor',
    'Satellite Administrator',
    'System Administrator',
  ]);
  // Only administrators hand out roles.
  assert.deepEqual(who('give role at A'), [
    'Hub Administrator',
    'Satellite Administrator',
    'System Administrator',
  ]);
  assert.deepEqual(who('analytics'), [
    'Hub Administrator',
    'Pastor',
    'Satellite Administrator',
    'System Administrator',
  ]);
});

test('asking to join a ministry waits for its head, and a pastor there may answer too', async () => {
  const { rows } = await w.owner.query(
    `SELECT id, branch_id FROM ministries WHERE name = 'Ushers' AND branch_id = $1`,
    [w.main.id],
  );
  const ushers = rows[0].id as string;
  const [member, head, pastor, other] = [
    await w.staff('Volunteer'),
    await w.staff('Volunteer'),
    await w.staff('Pastor'),
    await w.staff('Volunteer'),
  ];
  await w.owner.query(
    `INSERT INTO ministry_members (ministry_id, attendee_id, roles, is_head) VALUES ($1, $2, '{}', true)`,
    [ushers, head.attendeeId],
  );
  const listed = ok(await member.client.get('/ministry-directory')).find(
    (m: { id: string }) => m.id === ushers,
  );
  assert.deepEqual([listed.joined, listed.requested], [false, false]);
  ok(await member.client.post(`/ministries/${ushers}/join`, { roles: ['Usher'], message: 'I can help' }));
  ok(await other.client.post(`/ministries/${ushers}/join`, { roles: [] }));
  assert.equal(
    ok(await member.client.get('/ministry-directory')).find((m: any) => m.id === ushers).requested,
    true,
  );
  assert.match(ok(await head.client.get('/my/notifications'))[0].title, /asked to join Ushers/);
  const pending = (by: typeof head) =>
    by.client.get('/join-requests').then((r) =>
      ok(r)
        .map((x: any) => x.attendeeId)
        .sort(),
    );
  assert.deepEqual(await pending(head), [member.attendeeId, other.attendeeId].sort());
  assert.deepEqual(await pending(pastor), [member.attendeeId, other.attendeeId].sort());
  assert.deepEqual(await pending(other), []);
  const idOf = async (by: typeof head, who: string) =>
    ok(await by.client.get('/join-requests')).find((r: any) => r.attendeeId === who).id;
  ok(
    await head.client.post(`/join-requests/${await idOf(head, member.attendeeId)}/decision`, {
      approve: true,
    }),
  );
  ok(
    await pastor.client.post(`/join-requests/${await idOf(pastor, other.attendeeId)}/decision`, {
      approve: false,
    }),
  );
  const { rows: members } = await w.owner.query(
    'SELECT attendee_id, roles FROM ministry_members WHERE ministry_id = $1 AND NOT is_head',
    [ushers],
  );
  assert.deepEqual(members, [{ attendee_id: member.attendeeId, roles: ['Usher'] }]);
  assert.match(ok(await other.client.get('/my/notifications'))[0].title, /was declined/);
  // Taking a request back.
  const again = await w.staff('Volunteer');
  ok(await again.client.post(`/ministries/${ushers}/join`, { roles: [] }));
  const [mine] = ok(await again.client.get('/my/join-requests'));
  ok(await again.client.post(`/my/join-requests/${mine.id}/cancel`));
  assert.deepEqual(ok(await again.client.get('/my/join-requests')), []);
});

test("a ministry head's events take its life stage and logo, and anyone who edits the event can change it", async () => {
  const stages = async (c = w.admin) =>
    ok(await c.get('/life-stages')) as { id: string; name: string; mine: boolean }[];
  const nxtgen = (await stages()).find((s) => s.name === 'NXTGEN')!;
  const b1g = (await stages()).find((s) => s.name === 'B1G')!;
  const { rows } = await w.owner.query(
    `SELECT id, life_stage_id FROM ministries WHERE name = 'NXTGEN' AND branch_id = $1`,
    [w.main.id],
  );
  assert.equal(rows[0].life_stage_id, nxtgen.id);
  const head = await w.staff('Volunteer');
  await w.owner.query(
    `INSERT INTO ministry_members (ministry_id, attendee_id, roles, is_head) VALUES ($1, $2, '{}', true)`,
    [rows[0].id, head.attendeeId],
  );
  assert.equal((await stages(head.client)).find((s) => s.id === nxtgen.id)!.mine, true);

  // A small PNG: the logo is told from its bytes.
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5c80000000049454e44ae426082',
    'hex',
  );
  assert.equal(
    (await head.client.send('PUT', `/life-stages/${nxtgen.id}/logo`, { image: png.toString('base64') }))
      .status,
    403,
  );
  ok(await w.admin.send('PUT', `/life-stages/${nxtgen.id}/logo`, { image: png.toString('base64') }));
  const logo = await w.anon().get(`/public/life-stages/${nxtgen.id}/logo`);
  assert.equal(logo.headers.get('content-type'), 'image/png');

  const made = await w.event(head.client, { name: 'Kids fun day' }, true);
  const event = ok(await head.client.get(`/events/${made.id}`));
  assert.equal(event.lifeStage.id, nxtgen.id);
  assert.ok(event.lifeStage.logoVersion);
  const shown = ok(await w.anon().get(`/public/events/${made.code}`));
  assert.equal(shown.lifeStage.name, 'NXTGEN');

  // A satellite admin changes it, and adds a notice.
  ok(
    await w.admin.send('PATCH', `/events/${made.id}`, {
      ...(await editable(made.id)),
      lifeStageId: b1g.id,
      notice: 'Now at 10 AM',
    }),
  );
  const changed = ok(await w.admin.get(`/events/${made.id}`));
  assert.equal(changed.lifeStage.id, b1g.id);
  assert.equal(changed.notice, 'Now at 10 AM');
  assert.ok(changed.noticeAt);
  // Left out, both stay as they are.
  ok(await w.admin.send('PATCH', `/events/${made.id}`, await editable(made.id)));
  assert.equal(ok(await w.admin.get(`/events/${made.id}`)).lifeStage.id, b1g.id);

  ok(await w.admin.post(`/life-stages/${b1g.id}/delete`));
  assert.equal(ok(await w.admin.get(`/events/${made.id}`)).lifeStage, null);
});

/** What the event form sends back, without the new fields. */
async function editable(id: string) {
  const e = ok(await w.admin.get(`/events/${id}`));
  return {
    name: e.name,
    description: e.description,
    locationText: e.locationText,
    sessions: e.sessions.map((s: any) => ({
      id: s.id,
      name: s.name,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
    })),
    regOpensAt: e.regOpensAt,
    regClosesAt: e.regClosesAt,
    capacity: e.capacity,
    version: e.version,
  };
}
