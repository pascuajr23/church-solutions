import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { AnalyticsService } from '../src/analytics/analytics.service.js';
import { layout } from '../src/lib/email.js';
import { createWorld, expectError, ok, person, type World } from './harness.js';

type Staff = Awaited<ReturnType<World['staff']>>;

let w: World;
/** Delta has a pastor; Echo has nobody to email. */
let delta: string, echo: string;
let pastor: Staff;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

before(async () => {
  w = await createWorld();
  delta = await w.place('Delta', 'DLT');
  echo = await w.place('Echo', 'ECH');
  pastor = await w.staff('Pastor', { home: delta });
  const elevate = (ok(await w.admin.get('/life-stages')) as { id: string; name: string }[]).find(
    (s) => s.name === 'Elevate',
  )!;
  const service = await w.event(w.admin, { name: 'Sunday Service', branchId: delta });
  await w.owner.query(`UPDATE events SET kind = 'service' WHERE id = $1`, [service.id]);
  const youth = await w.event(w.admin, { name: 'Youth Night', branchId: delta, lifeStageId: elevate.id });
  const people: string[] = [];
  for (let i = 0; i < 5; i++)
    people.push(ok(await w.admin.post('/attendees', person({ branchId: delta }))).id);
  const came = (event: string, who: string, at: Date) =>
    w.owner.query(
      `INSERT INTO attendance_records (id, event_id, session_id, attendee_id, checked_in_at, method, override_reason)
       SELECT $1, $2, s.id, $3, $4, 'staff_override', 'test' FROM event_sessions s WHERE s.event_id = $2 LIMIT 1`,
      [randomUUID(), event, who, at],
    );
  // Services on three weeks, three people the latest; Elevate once, five weeks ago.
  for (const who of people.slice(0, 3)) await came(service.id, who, daysAgo(1));
  await came(service.id, people[3]!, daysAgo(8));
  await came(service.id, people[4]!, daysAgo(15));
  await came(youth.id, people[2]!, daysAgo(35));
  // Hand counts: a service nobody checked in to, two days ago, and a count lower than the check-ins, which adds nothing.
  const counted = await w.event(w.admin, { name: 'Counted Service', branchId: delta });
  await w.owner.query(`UPDATE events SET kind = 'service' WHERE id = $1`, [counted.id]);
  await w.owner.query(
    `UPDATE event_sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '2 hours' WHERE event_id = $1`,
    [counted.id, daysAgo(2)],
  );
  const handCount = (event: string, male: number, female: number, firstMale: number, firstFemale: number) =>
    w.owner.query(
      `INSERT INTO session_headcounts (session_id, event_id, male, female, first_timers_male, first_timers_female)
       SELECT s.id, $1, $2, $3, $4, $5 FROM event_sessions s WHERE s.event_id = $1`,
      [event, male, female, firstMale, firstFemale],
    );
  await handCount(counted.id, 50, 60, 3, 2);
  await handCount(service.id, 1, 1, 0, 0);
});
after(() => w.close());

test('the report has Sunday services and every life stage, each with its latest figures', async () => {
  const data = await w.app.get(AnalyticsService).reportData(delta);
  assert.equal(data.satellite, 'Delta');
  const stages = (ok(await w.admin.get('/life-stages')) as { name: string }[]).length;
  assert.equal(data.groups.length, stages + 1);
  const services = data.groups.find((g) => g.name === 'Sunday services')!;
  assert.deepEqual(
    services.gatherings.map((g) => g.count),
    [1, 1, 110, 3],
  );
  assert.equal(services.gatherings[2]!.firstTimers, 5);
  // Elevate does not meet weekly here: its one gathering still shows, with its date.
  const elevate = data.groups.find((g) => g.name === 'Elevate')!;
  assert.equal(elevate.gatherings.length, 1);
  assert.equal(
    elevate.gatherings[0]!.day,
    daysAgo(35).toLocaleDateString('sv-SE', { timeZone: 'Asia/Manila' }),
  );
  assert.deepEqual(data.groups.find((g) => g.name === 'B1G')!.gatherings, []);
});

test('the Analytics page counts a hand count where it is higher than the check-ins', async () => {
  const a = ok(await pastor.client.get('/analytics?months=1'));
  // Five service check-ins, plus 110 counted by hand; the low count on the checked-in service adds nothing.
  assert.equal(a.satellites[0].attendance, 115);
  assert.equal(
    a.weekly.reduce((n: number, x: { attendance: number }) => n + x.attendance, 0),
    115,
  );
  assert.ok(a.satellites[0].firstTimers >= 5);
});

test('a pastor lists, downloads and emails only their own satellite’s report', async () => {
  const list = ok(await pastor.client.get('/analytics/reports')) as { id: string; recipients: string[] }[];
  assert.deepEqual(
    list.map((s) => s.id),
    [delta],
  );
  assert.equal(list[0]!.recipients.length, 1);

  const pdf = await pastor.client.get(`/analytics/reports/${delta}/report.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(
    pdf.headers.get('content-disposition')!,
    /attachment; filename="Delta-report-\d{4}-\d\d-\d\d\.pdf"/,
  );
  assert.ok(pdf.text.startsWith('%PDF-'));
  // Sent as bytes, not text: the whole file arrives and ends where a PDF ends.
  const bytes = Buffer.from(
    await (
      await fetch(`${w.origin}/api/v1/analytics/reports/${delta}/report.pdf`, {
        headers: { cookie: pastor.client.cookie },
      })
    ).arrayBuffer(),
  );
  assert.equal(bytes.length, Number(pdf.headers.get('content-length')));
  assert.match(bytes.subarray(-6).toString('latin1'), /%%EOF\s*$/);

  expectError(await pastor.client.get(`/analytics/reports/${echo}/report.pdf`), 'NOT_FOUND');
  expectError(await pastor.client.post(`/analytics/reports/${echo}/email`), 'NOT_FOUND');
  // Tests have no mail account, so the send itself fails, and says so.
  expectError(await pastor.client.post(`/analytics/reports/${delta}/email`), 'EMAIL_FAILED');
  expectError(await w.admin.post(`/analytics/reports/${echo}/email`), 'NO_RECIPIENTS');
  expectError(await w.admin.post(`/analytics/reports/${w.church.id}/email`), 'NOT_FOUND');
});

test('the Monday report goes once, from 8 in the morning Manila time, and a failed send is tried again', async () => {
  const weekly = (id: string, on: boolean) => w.admin.send('PUT', `/analytics/reports/${id}/weekly`, { on });
  ok(await weekly(delta, true));
  ok(await weekly(echo, true));
  expectError(await weekly(w.church.id, true), 'NOT_FOUND');
  assert.equal((ok(await pastor.client.get('/analytics/reports')) as { weekly: boolean }[])[0]!.weekly, true);

  const service = w.app.get(AnalyticsService);
  const sentOn = async (id: string) =>
    (
      await w.owner.query(
        `SELECT to_char(weekly_report_sent_on, 'YYYY-MM-DD') AS d FROM branches WHERE id = $1`,
        [id],
      )
    ).rows[0].d as string | null;
  // Monday 4 January 2027: 7:59 is too early, 8:00 is due. Sunday is never due.
  assert.deepEqual(await service.sendWeekly(new Date('2027-01-03T23:59:00Z')), []);
  assert.deepEqual(await service.sendWeekly(new Date('2027-01-03T01:00:00Z')), []);
  assert.equal(await sentOn(echo), null);
  await service.sendWeekly(new Date('2027-01-04T00:00:00Z'));
  // Echo has nobody to send to, so it counts as done; Delta's send failed, so it is free to try again.
  assert.equal(await sentOn(echo), '2027-01-04');
  assert.equal(await sentOn(delta), null);
  ok(await weekly(delta, false));
  await service.sendWeekly(new Date('2027-01-04T02:00:00Z'));
  assert.equal(await sentOn(delta), null);
});

test('email layout escapes what people typed', () => {
  const html = layout('Hi', '<b>Alpha & Omega</b>', '');
  assert.ok(html.includes('&#60;b&#62;Alpha &#38; Omega&#60;/b&#62;'));
  assert.ok(!html.includes('<b>'));
});
