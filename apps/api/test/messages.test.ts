import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { FirstTimersService } from '../src/care/first-timers.service.js';
import { firstNumber, firstTimerText, ONE_TEXT, passwordText, plain } from '../src/lib/sms.js';
import { createWorld, expectError, ok, person, type World } from './harness.js';

// A stand-in for PhilSMS, so no real text goes out.
const sent: { recipient: string; sender_id: string; message: string }[] = [];
const fake = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/balance')
      return res.end(JSON.stringify({ status: 'success', data: { remaining_unit: '86' } }));
    sent.push(JSON.parse(body));
    res.end(JSON.stringify({ status: 'success', data: {} }));
  });
});
let w: World;
before(async () => {
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    PHILSMS_TOKEN: 'test-token',
    PHILSMS_SENDER: 'CCF',
    PHILSMS_URL: `${base}/send`,
    PHILSMS_BALANCE_URL: `${base}/balance`,
    SMS_DAILY_LIMIT: '3',
  });
  w = await createWorld();
});
after(async () => {
  await w.close();
  fake.close();
  for (const k of [
    'PHILSMS_TOKEN',
    'PHILSMS_SENDER',
    'PHILSMS_URL',
    'PHILSMS_BALANCE_URL',
    'SMS_DAILY_LIMIT',
  ])
    delete process.env[k];
});

const noon = new Date('2027-01-04T04:00:00Z'); // 12 PM in Manila
const log = async (channel: string) =>
  (await w.owner.query(`SELECT * FROM message_log WHERE channel = $1 ORDER BY created_at`, [channel])).rows;

test('phone and email, when given, must be real', async () => {
  for (const phone of ['12345', '0917123', 'call me', '+63 2 1', '0917 123 4567 8'])
    expectError(await w.admin.post('/attendees', person({ phone })), 'VALIDATION_FAILED');
  for (const phone of [
    '0917 222 0001',
    '+63 917 222 0002',
    '639172220003',
    '(02) 8123 4567',
    '+1 415 555 0134',
  ])
    ok(await w.admin.post('/attendees', person({ phone })));
  expectError(await w.admin.post('/attendees', person({ email: 'not-an-email' })), 'VALIDATION_FAILED');
  ok(await w.admin.post('/attendees', person({ phone: null, email: '' }))); // still optional
});

test('one thank-you text to each adult first-timer, in the day, within the cap', async () => {
  const event = await w.event(w.admin);
  const checkIn = async (changes: Record<string, unknown>, hoursAgo = 4) => {
    const p = ok(await w.admin.post('/attendees', person({ firstVisit: true, ...changes })));
    await w.owner.query(
      `INSERT INTO attendance_records (id, event_id, session_id, attendee_id, checked_in_at, method)
       SELECT gen_random_uuid(), $1, (SELECT id FROM event_sessions WHERE event_id = $1 LIMIT 1), $2, now() - make_interval(hours => $3), 'manual_search'`,
      [event.id, p.id, hoursAgo],
    );
    return p;
  };
  const due = await checkIn({ firstName: 'Maria' });
  await checkIn({}, 1); // too soon
  await checkIn({ phone: '+44 20 7946 0958' }); // not a Philippine mobile
  await checkIn({ birthDate: '2015-01-01', guardian: { name: 'G', phone: '09180000001', consent: true } }); // a child
  await checkIn({ firstVisit: false });

  const job = w.app.get(FirstTimersService);
  assert.equal(await job.run(new Date('2027-01-04T14:00:00Z')), 0, 'not at 10 PM in Manila');
  assert.equal(await job.run(noon), 1);
  assert.equal(await job.run(noon), 0, 'never twice');
  assert.equal(sent.length, 1);
  assert.match(sent[0]!.recipient, /^639\d{9}$/);
  assert.equal(sent[0]!.sender_id, 'CCF');
  assert.match(sent[0]!.message, /^Hi Maria! Thank you/);
  const [row] = await log('sms');
  assert.equal(row.attendee_id, due.id);
  assert.equal(row.purpose, 'first_timer');
  assert.equal(row.status, 'sent');
});

test('the reset link goes by text on the third ask in a day, once, and the log never keeps it', async () => {
  const s = await w.staff('Check-in Personnel');
  const ask = () => w.anon().post('/auth/password/forgot', { email: s.email });
  const texts = () => sent.filter((t) => t.message.includes('password link')).length;
  ok(await ask());
  ok(await ask());
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(texts(), 0, 'email first');
  ok(await ask());
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(texts(), 1);
  assert.match(sent.at(-1)!.message, /\/set-password#\S{20,}/);
  const rows = (await log('sms')).filter((r) => r.purpose === 'password_reset');
  assert.equal(rows.length, 1);
  assert.doesNotMatch(rows[0].body, /#\S{20,}/, 'the link is not kept');
  // Every email is logged too, tried or not (tests have no Gmail).
  const emails = (await log('email')).filter(
    (r) => r.recipient === s.email && r.purpose === 'password_reset',
  );
  assert.equal(emails.length, 3);
  assert.equal(emails[0].status, 'failed');
});

test('the daily cap holds, notices are logged, and only a system admin sees the units left', async () => {
  // The cap of 3: two texts went already today.
  const event = await w.event(w.admin);
  for (let i = 0; i < 3; i++) {
    const p = ok(await w.admin.post('/attendees', person({ firstVisit: true })));
    await w.owner.query(
      `INSERT INTO attendance_records (id, event_id, session_id, attendee_id, checked_in_at, method)
       SELECT gen_random_uuid(), $1, (SELECT id FROM event_sessions WHERE event_id = $1 LIMIT 1), $2, now() - interval '5 hours', 'manual_search'`,
      [event.id, p.id],
    );
  }
  assert.equal(await w.app.get(FirstTimersService).run(noon), 1, 'one left under the cap');

  const status = ok(await w.admin.get('/status'));
  assert.deepEqual(status.texts, { today: 3, limit: 3, on: true, unitsLeft: 86 });
  assert.ok(status.reasons.some((r: string) => /86 SMS units left/.test(r)));
  const door = await w.staff('Check-in Personnel');
  assert.equal(ok(await door.client.get('/status')).texts.unitsLeft, null);

  const page = ok(await w.admin.get('/message-log?channel=sms'));
  assert.equal(page.length, 3);
  expectError(await door.client.get('/message-log'), 'FORBIDDEN');

  assert.equal(firstNumber('1,234'), 1234);
  assert.equal(firstNumber({ remaining_balance: '\u20b1286', expired_on: '2nd Jan 28' }), 286);
  assert.equal(firstNumber({ used_unit: 5, remaining_unit: 9 }), 9);
  assert.equal(firstNumber(null), null);
});

test('every text is plain and fits one SMS unit', () => {
  const long = firstTimerText(
    'Maria Clara Santos',
    'Christ\u2019s Commission Fellowship',
    'Bonifacio Global City Satellite',
  );
  assert.ok(long.length <= ONE_TEXT && long === plain(long));
  assert.match(long, /^Hi Maria! .*Reply STOP to opt out\.$/);
  assert.doesNotMatch(long, /Bonifacio/, 'the satellite gives way when it does not fit');
  assert.equal(plain('Jos\u00e9 \u201cJoe\u201d \u2014 ok\u2026 \ud83d\ude4f'), 'Jose "Joe" - ok...');
  const link = 'https://cs.solcredio.net/set-password#' + 'x'.repeat(43);
  assert.ok(passwordText(link).endsWith(link) && passwordText(link).length <= ONE_TEXT);
});
