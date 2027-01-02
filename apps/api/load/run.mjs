// Many people using a local copy at the same time. Fill the database with load/seed.mjs and start the API on it first.
//   DATABASE_URL=postgresql://postgres@127.0.0.1:5432/church_load node load/run.mjs --users 100 --seconds 30
// Each user sends the next request as soon as the last one is answered. --think 2000 waits up to that many ms in between.
// Before each release: --sunday puts every satellite's morning service on now and sends the door scans to all of them
// at once, then passes or fails on the marks (p95 in ms, errors in %); it exits with 1 on a fail.
//   node load/run.mjs --sunday --users 400 --think 3000 --seconds 60
import { createHash, randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import pg from 'pg';
import { BIG_EVENTS, HUBS, id, KIND, localOnly, PEOPLE, SATELLITES } from './target.mjs';

const { values } = parseArgs({
  options: {
    users: { type: 'string', default: '100' },
    seconds: { type: 'string', default: '30' },
    think: { type: 'string', default: '0' },
    url: { type: 'string', default: 'http://127.0.0.1:3000' },
    sunday: { type: 'boolean', default: false },
    'scan-p95': { type: 'string', default: '1000' },
    'page-p95': { type: 'string', default: '1500' },
    'max-errors': { type: 'string', default: '1' },
  },
});
if (!['127.0.0.1', 'localhost'].includes(new URL(values.url).hostname)) {
  console.error('Refused. The website has to run on 127.0.0.1.');
  process.exit(1);
}
const db = new pg.Pool({ connectionString: localOnly(process.env.DATABASE_URL), max: 5 });

const any = (n) => Math.floor(Math.random() * n);
const pick = (list) => list[any(list.length)];
const satellite = () => any(SATELLITES);
const address = () => `10.${any(250)}.${any(250)}.${1 + any(250)}`;

// Signing in is slow on purpose, so the sessions are put in the database directly.
async function signIn(number) {
  const token = randomBytes(24).toString('base64url');
  const csrf = randomBytes(24).toString('base64url');
  await db.query('INSERT INTO sessions (token_hash, user_id, csrf_token) VALUES ($1, $2, $3)', [
    createHash('sha256').update(token).digest('hex'),
    id(KIND.user, number),
    csrf,
  ]);
  return { number, headers: { cookie: `church_session=${token}`, 'x-csrf-token': csrf } };
}
const some = (first, last, count = 40) =>
  Promise.all(Array.from({ length: count }, () => signIn(satellite() * 100 + first + any(last - first + 1))));
const accounts = {
  head: await some(1, 7),
  volunteer: await some(8, 14),
  admin: await some(15, 15),
  glc: await some(16, 16),
  dgroup: await some(17, 17),
  door: await some(18, 21),
  // Check-in Personnel only: registration staff do not scan at weekly services, which have no sign-up.
  scanner: await some(20, 21),
  // Finding someone by name needs checkin.by_name, which the registration desk has.
  desk: await some(18, 19),
  hub: await Promise.all(Array.from({ length: HUBS }, (_, h) => signIn(90000 + h))),
  system: [await signIn(99999)],
};
// This Sunday's morning service of every satellite, moved to now, as numbered in seed.mjs.
const SERVICE = 10_000;
const morning = (s) => id(KIND.event, SERVICE + s * 3);
if (values.sunday)
  await db.query(
    `UPDATE event_sessions SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '110 minutes'
     WHERE id = ANY($1)`,
    [Array.from({ length: SATELLITES }, (_, s) => id(KIND.session, 1_000_000 + s * 3 * 100 + 13))],
  );
await db.end();

const NAMES = ['Maria', 'Santos', 'Joshua Cruz', 'gra', 'Delos', 'Tan', 'Paolo Reyes', 'Bautista', 'vin'];
const big = id(KIND.event, 30_000);
const satelliteEvent = (account) => 20_000 + Math.floor(account.number / 100) * 5 + 2;
const month = () => {
  const from = new Date(Date.now() - any(30) * 86_400_000);
  return `from=${from.toISOString()}&to=${new Date(+from + 31 * 86_400_000).toISOString()}`;
};
const card = (n) => `CHV1:load-${n}`;
const get = (label, path) => ({ label: `GET ${label}`, path });
const post = (label, path, body) => ({ label: `POST ${label}`, path, body });
let visitor = 0;

/** [how often, who, what they ask for] */
const MIX = [
  [10, null, () => get('/public/events', '/public/events')],
  [
    10,
    null,
    () => get('/public/events?satellite=', `/public/events?satellite=${id(KIND.branch, satellite())}`),
  ],
  [4, null, () => get('/public/settings', '/public/settings')],
  [
    8,
    null,
    () =>
      get(
        '/public/events/:code',
        `/public/events/ev${pick([30_000, 30_000 + any(BIG_EVENTS), 20_002 + satellite() * 5])}`,
      ),
  ],
  [
    8,
    null,
    () =>
      post('/public/…/returning', '/public/events/ev30000/registrations/returning', {
        credential: card(1 + any(PEOPLE)),
        confirm: true,
      }),
  ],
  [
    3,
    null,
    () =>
      post('/public/…/new', '/public/events/ev30001/registrations/new', {
        firstName: `Visitor${process.pid}`,
        lastName: `Number${++visitor}`,
        birthDate: '1990-05-05',
        phone:
          '0999' + String(process.pid % 1000).padStart(3, '0') + String(visitor % 10_000).padStart(4, '0'),
        consent: true,
        branchId: id(KIND.branch, satellite()),
      }),
  ],
  [
    12,
    'door',
    () =>
      post('/events/:id/check-ins', `/events/${big}/check-ins`, {
        method: 'qr',
        credential: card(15 * (1 + any(PEOPLE / 15))),
      }),
  ],
  [
    3,
    'desk',
    (a) =>
      get(
        '/events/:id/check-in-search',
        `/events/${id(KIND.event, satelliteEvent(a))}/check-in-search?q=${pick(NAMES)}`,
      ),
  ],
  [8, 'admin', () => get('/attendees?q=', `/attendees?q=${encodeURIComponent(pick(NAMES))}`)],
  [2, 'system', () => get('/attendees?q= (church)', `/attendees?q=${encodeURIComponent(pick(NAMES))}`)],
  [4, 'head', () => get('/attendee-lookup', `/attendee-lookup?q=${encodeURIComponent(pick(NAMES))}`)],
  [6, 'admin', () => get('/events', '/events')],
  [2, 'system', () => get('/events (church)', '/events')],
  [2, 'hub', () => get('/events (hub)', '/events')],
  [8, 'volunteer', () => get('/auth/me', '/auth/me')],
  [6, 'volunteer', () => get('/my/volunteering', '/my/volunteering')],
  [3, 'volunteer', () => get('/my/registrations', '/my/registrations')],
  [3, 'head', () => get('/ministries', '/ministries')],
  [3, 'head', () => get('/event-calendar', `/event-calendar?${month()}`)],
  [4, 'admin', () => get('/location-bookings', `/location-bookings?${month()}`)],
  [3, 'dgroup', () => get('/attendees?show=dgroup-late', '/attendees?show=dgroup-late')],
  [2, 'system', () => get('/events/:id/dashboard (church)', `/events/${big}/dashboard`)],
  [3, 'admin', (a) => get('/events/:id/dashboard', `/events/${id(KIND.event, satelliteEvent(a))}/dashboard`)],
  [3, 'glc', () => get('/glc/classes', '/glc/classes')],
  [
    2,
    'glc',
    (a) => get('/glc/classes/:id', `/glc/classes/${id('a', Math.floor(a.number / 100) * 3 + any(3))}`),
  ],
  [2, 'volunteer', () => get('/my/glc', '/my/glc')],
];
// A Sunday: most of it is the door, at every satellite at once, and people opening the app on their phones.
const SUNDAY = [
  [
    40,
    'scanner',
    (a) =>
      post('/events/:id/check-ins (Sunday)', `/events/${morning(Math.floor(a.number / 100))}/check-ins`, {
        method: 'qr',
        credential: card(1 + any(PEOPLE)),
      }),
  ],
  [4, 'scanner', (a) => get('/events/:id (Sunday)', `/events/${morning(Math.floor(a.number / 100))}`)],
  ...MIX,
];
const deck = (values.sunday ? SUNDAY : MIX).flatMap(([times, who, what]) => Array(times).fill([who, what]));
/** Normal answers when a card is shown twice or a person is already registered. */
const EXPECTED = ['ALREADY_REGISTERED', 'DUPLICATE_CHECKIN'];

const results = new Map();
const problems = new Map();
const end = performance.now() + Number(values.seconds) * 1000;

async function user() {
  while (performance.now() < end) {
    const [who, what] = pick(deck);
    const account = who && pick(accounts[who]);
    const { label, path, body } = what(account);
    const at = performance.now();
    let problem = '';
    try {
      const res = await fetch(`${values.url}/api/v1${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': address(), ...account?.headers },
        body: body && JSON.stringify(body),
      });
      const text = await res.text();
      if (!res.ok) {
        const code = text.startsWith('{') ? JSON.parse(text).code : '';
        if (!EXPECTED.includes(code)) problem = `${res.status} ${code}`;
      }
    } catch (e) {
      problem = e.cause?.code ?? e.message;
    }
    const took = results.get(label) ?? [];
    took.push(performance.now() - at);
    results.set(label, took);
    if (problem) {
      const seen = problems.get(label) ?? new Map();
      problems.set(label, seen.set(problem, (seen.get(problem) ?? 0) + 1));
    }
    if (values.think !== '0') await new Promise((r) => setTimeout(r, any(Number(values.think))));
  }
}

const began = performance.now();
await Promise.all(Array.from({ length: Number(values.users) }, user));
const seconds = (performance.now() - began) / 1000;

const row = (label, times) => {
  times.sort((a, b) => a - b);
  const at = (part) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * part))]);
  const errors = [...(problems.get(label) ?? [])].map(([code, n]) => `${n}x ${code}`).join(', ');
  return {
    route: label,
    count: times.length,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
    max: at(1),
    errors,
  };
};
const rows = [...results].map(([label, times]) => row(label, times)).sort((a, b) => b.p95 - a.p95);
const all = [...results.values()].flat();
console.table([...rows, row('ALL', all)]);
const failed = [...problems.values()].flatMap((m) => [...m.values()]).reduce((a, b) => a + b, 0);
const marks = () => {
  const p95 = (rows) => Math.max(0, ...rows.map((r) => r.p95));
  const scans = rows.filter((r) => r.route.includes('check-ins'));
  const pages = rows.filter((r) => r.route.startsWith('GET'));
  const errorRate = (failed / all.length) * 100;
  return [
    ['Scan answer, p95', p95(scans), Number(values['scan-p95']), 'ms'],
    ['Page load, p95', p95(pages), Number(values['page-p95']), 'ms'],
    ['Errors', Number(errorRate.toFixed(2)), Number(values['max-errors']), '%'],
  ].map(([what, got, most, unit]) => ({
    what,
    got: `${got} ${unit}`,
    mark: `${most} ${unit}`,
    pass: got <= most,
  }));
};
console.log(
  `${values.users} users, ${Math.round(all.length / seconds)} requests a second, ${failed} errors (${((failed / all.length) * 100).toFixed(2)}%). Times are in ms.`,
);
if (values.sunday) {
  const result = marks();
  console.table(result);
  const passed = result.every((m) => m.pass);
  console.log(
    passed ? 'PASS: the Sunday peak is within every mark.' : 'FAIL: do not release until it passes.',
  );
  process.exit(passed ? 0 : 1);
}
