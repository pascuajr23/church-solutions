// Fills a local database like the whole church using the system: 141 satellites and 300,000 people.
//   DATABASE_URL=postgresql://postgres@127.0.0.1:5432/church_load node load/seed.mjs
// Build the API first. The database is created when it is missing, and has to be empty.
import pg from 'pg';
import { newIdBody } from '../dist/src/lib/church-id.js';
import { migrate } from '../dist/src/migrate.js';
import { BIG_EVENTS, HUBS, KIND, localOnly, PEOPLE, SATELLITES } from './target.mjs';

const url = localOnly(process.env.DATABASE_URL);
const started = performance.now();
const name = new URL(url).pathname.slice(1);
const root = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: '/postgres' }).href });
await root.connect();
if (!(await root.query('SELECT 1 FROM pg_database WHERE datname = $1', [name])).rowCount)
  await root.query(`CREATE DATABASE ${root.escapeIdentifier(name)}`);
await root.end();
await migrate(url, 'app-test');

const db = new pg.Client({ connectionString: url });
await db.connect();
if ((await db.query('SELECT 1 FROM attendees LIMIT 1')).rowCount) {
  console.error(`${name} already has people in it. Remove it first: dropdb ${name}`);
  process.exit(1);
}
await db.query('SET synchronous_commit = off');
await db.query('BEGIN');

/** Same as id() in target.mjs, for a number worked out in SQL. */
const id = (kind, n) => `('0000000${kind}-0000-7000-8000-' || lpad(to_hex((${n})::bigint), 12, '0'))::uuid`;
const { branch, person, user, event, session, dgroup } = KIND;
const [LOCATION, MEETING, WEEKLY, CLASS] = [6, 8, 9, 'a'];
const CLASS_SESSION = 'b';
const SERVICE = 10_000; // numbers of the recurring events
const SERVICE_DATE = 1_000_000; // and of their dates
const ONE_TIME = 20_000;
const BIG = 30_000;
const HUB = 1000; // numbers of the hubs

async function step(label, sql, params) {
  const at = performance.now();
  const { rowCount } = await db.query(sql, params);
  console.log(`${label}: ${rowCount ?? ''} (${((performance.now() - at) / 1000).toFixed(1)}s)`);
}

const church = (await db.query(`SELECT id FROM branches WHERE kind = 'church'`)).rows[0].id;
// The first satellite and its ministries come from the normal setup. Here every satellite gets a numbered ID instead.
await db.query('DELETE FROM ministries');
await db.query(`DELETE FROM branches WHERE kind = 'satellite'`);
await step(
  'hubs',
  `INSERT INTO branches (id, code, name, kind, parent_id) SELECT ${id(branch, `${HUB} + n`)}, 'HUB' || chr(65 + n), 'Hub ' || n + 1, 'hub', $1 FROM generate_series(0, ${HUBS - 1}) n`,
  [church],
);
await step(
  'satellites',
  `INSERT INTO branches (id, code, name, parent_id, address) SELECT ${id(branch, 'n')}, 'S' || chr(65 + n / 26) || chr(65 + n % 26), 'Satellite ' || n + 1, ${id(branch, `${HUB} + n % ${HUBS}`)}, n + 1 || ' Test Street'
   FROM generate_series(0, ${SATELLITES - 1}) n`,
);
await step('ministries', `SELECT add_default_ministries(id) FROM branches WHERE kind = 'satellite'`);

// Which satellite each person belongs to, and their number there. A few satellites are large and most are small.
await db.query(
  `CREATE TEMP TABLE p AS SELECT n, sat, row_number() OVER (PARTITION BY sat ORDER BY n)::int AS k, body FROM (
  SELECT n::int, floor(${SATELLITES} * power((n * 0.61803398875) % 1, 2))::int AS sat, body FROM unnest($1::text[]) WITH ORDINALITY x(body, n)) x`,
  [Array.from({ length: PEOPLE }, newIdBody)],
);
await db.query('CREATE UNIQUE INDEX ON p (sat, k)');
await db.query('ANALYZE p');
const FIRST =
  '{Andrea,Angelo,Bea,Benjie,Carlo,Carmela,Daniel,Diana,Elena,Emman,Faith,Francis,Grace,Hannah,Isabel,Jerome,Joshua,Joy,Kevin,Kristine,Leah,Luis,Maria,Mark,Miguel,Nathan,Nicole,Oliver,Patricia,Paolo,Rachel,Ramon,Ruth,Samuel,Sofia,Teresa,Tomas,Vina,Vincent,Zara}';
const LAST =
  '{Abad,Aguilar,Alvarez,Aquino,Bautista,Bernardo,Cabrera,Castillo,Castro,Cruz,Dela Cruz,Delos Santos,Diaz,Domingo,Enriquez,Espinosa,Fernandez,Flores,Francisco,Garcia,Gonzales,Gutierrez,Hernandez,Ignacio,Jimenez,Lim,Lopez,Magno,Manalo,Marquez,Mendoza,Mercado,Morales,Navarro,Ocampo,Pascual,Perez,Ramos,Reyes,Rivera,Rosario,Salazar,Santiago,Santos,Sarmiento,Soriano,Tan,Tolentino,Torres,Valdez,Velasco,Vergara,Villanueva,Yap,Zamora}';
await step(
  'people',
  `INSERT INTO attendees (id, id_prefix, id_body, first_name, last_name, birth_date, phone, phone_normalized, email, branch_id, consent_recorded_at, guardian_name, guardian_phone)
   SELECT ${id(person, 'n')}, b.code, body, f[1 + n % 40] || CASE WHEN n % 3 = 0 THEN ' ' || f[1 + (n / 40) % 40] ELSE '' END, l[1 + (n / 7) % 55], born, '09' || lpad(n::text, 9, '0'), '+639' || lpad(n::text, 9, '0'),
     'person' || n || '@example.test', b.id, now(), CASE WHEN born > now() - interval '18 years' THEN 'Test Guardian' END, CASE WHEN born > now() - interval '18 years' THEN '09180000001' END
   FROM p JOIN branches b ON b.id = ${id(branch, 'sat')} CROSS JOIN (SELECT '${FIRST}'::text[] AS f, '${LAST}'::text[] AS l) names
   CROSS JOIN LATERAL (SELECT current_date - 1800 - (n * 37) % 25000 AS born) x ORDER BY n`,
);
// The load test shows these codes at the door: CHV1:load-1, CHV1:load-2 and so on.
await step(
  'ID cards',
  `INSERT INTO attendee_identifiers (id, attendee_id, token_hash) SELECT ${id(person, 'n')}, ${id(person, 'n')}, encode(sha256(convert_to('CHV1:load-' || n, 'UTF8')), 'hex') FROM p ORDER BY n`,
);
await step(
  'locations',
  `INSERT INTO locations (id, branch_id, name, address, seats) SELECT ${id(LOCATION, 's * 10 + r')}, ${id(branch, 's')}, (ARRAY['Main hall', 'Multipurpose hall'])[r + 1], s + 1 || ' Test Street', 500 FROM generate_series(0, ${SATELLITES - 1}) s, generate_series(0, 1) r
   UNION ALL SELECT ${id(LOCATION, 's * 10 + r')}, ${id(branch, 's')}, 'Room ' || r - 1, s + 1 || ' Test Street', 40 FROM generate_series(0, ${SATELLITES - 1}) s, generate_series(2, 9) r`,
);

// People 1 to 105 of each satellite serve, 15 in each ministry, and the first of those leads it.
await db.query(`CREATE TEMP TABLE m AS SELECT m.id, s AS sat, row_number() OVER (PARTITION BY s ORDER BY m.name)::int AS nr, m.name,
    ARRAY(SELECT name FROM ministry_roles WHERE ministry_id = m.id ORDER BY position) AS roles
  FROM generate_series(0, ${SATELLITES - 1}) s JOIN ministries m ON m.branch_id = ${id(branch, 's')}`);
await step(
  'volunteers',
  `INSERT INTO ministry_members (ministry_id, attendee_id, roles, is_head) SELECT m.id, ${id(person, 'p.n')}, m.roles, (p.k - 1) % 15 = 0
   FROM p JOIN m ON m.sat = p.sat AND m.nr = (p.k - 1) / 15 + 1`,
);
await step(
  'availability',
  `INSERT INTO availability (attendee_id, weekdays) SELECT ${id(person, 'n')}, '{0,6}' FROM p WHERE k <= 105 AND k % 3 = 0`,
);

// 21 accounts in each satellite: 7 ministry heads, 7 volunteers, then staff. Also the hubs and one system administrator.
await db.query(`CREATE TEMP TABLE u AS
  SELECT sat * 100 + i AS nr, p.n, CASE i WHEN 15 THEN 'Satellite Administrator' WHEN 16 THEN 'GLC Head' WHEN 17 THEN 'D-group Coordinator'
      WHEN 18 THEN 'Registration Personnel' WHEN 19 THEN 'Registration Personnel' WHEN 20 THEN 'Check-in Personnel' WHEN 21 THEN 'Check-in Personnel' ELSE 'Volunteer' END AS role,
    ${id(branch, 'sat')} AS place
  FROM p JOIN generate_series(1, 21) i ON p.k = CASE WHEN i <= 7 THEN (i - 1) * 15 + 1 WHEN i <= 14 THEN (i - 8) * 15 + 2 ELSE 200 + i END
  UNION ALL SELECT 90000 + sat, n, 'Hub Administrator', ${id(branch, `${HUB} + sat`)} FROM p WHERE k = 250 AND sat < ${HUBS}
  UNION ALL SELECT 99999, n, 'System Administrator', '${church}' FROM p WHERE k = 251 AND sat = 0`);
await step(
  'accounts',
  `INSERT INTO users (id, email, full_name, attendee_id) SELECT ${id(user, 'u.nr')}, 'load' || u.nr || '@example.test', a.first_name || ' ' || a.last_name, a.id FROM u JOIN attendees a ON a.id = ${id(person, 'u.n')}`,
);
await step(
  'roles',
  `INSERT INTO user_roles (user_id, role_id, branch_id) SELECT ${id(user, 'u.nr')}, r.id, u.place FROM u JOIN roles r ON r.name = u.role`,
);

// Three services every Sunday, 13 weeks back and 13 ahead.
const hall = (s) => `${id(LOCATION, `(${s}) * 10`)}, 'Main hall, ' || (${s}) + 1 || ' Test Street'`;
await step(
  'services',
  `INSERT INTO events (id, event_code, name, location_id, location_text, starts_at, ends_at, recurring, registration, status, branch_id, created_by, created_at)
   SELECT ${id(event, `${SERVICE} + s * 3 + t`)}, 'svc' || s || '-' || t, (ARRAY['Morning service', 'Midday service', 'Evening service'])[t + 1], ${hall('s')}, now(), now() + interval '2 hours', true, false, 'published', ${id(branch, 's')},
     ${id(user, 's * 100 + 15')}, now() - interval '100 days' FROM generate_series(0, ${SATELLITES - 1}) s, generate_series(0, 2) t`,
);
await step(
  'weekly times',
  `INSERT INTO weekly_times (id, event_id, weekday, start_time, end_time) SELECT ${id(WEEKLY, `s * 3 + t`)}, ${id(event, `${SERVICE} + s * 3 + t`)}, 0, make_time(9 + t * 4, 0, 0), make_time(11 + t * 4, 0, 0)
   FROM generate_series(0, ${SATELLITES - 1}) s, generate_series(0, 2) t`,
);
await step(
  'service dates',
  `INSERT INTO event_sessions (id, event_id, weekly_time_id, service_date, starts_at, ends_at)
   SELECT ${id(session, `${SERVICE_DATE} + e * 100 + w`)}, ${id(event, `${SERVICE} + e`)}, ${id(WEEKLY, 'e')}, d, (d + make_time(9 + e % 3 * 4, 0, 0)) AT TIME ZONE 'Asia/Manila', (d + make_time(11 + e % 3 * 4, 0, 0)) AT TIME ZONE 'Asia/Manila'
   FROM generate_series(0, ${SATELLITES * 3 - 1}) e, generate_series(0, 25) w, LATERAL (SELECT date_trunc('week', now() AT TIME ZONE 'Asia/Manila')::date + 6 + (w - 13) * 7 AS d) x`,
);
await db.query(
  `UPDATE events e SET (starts_at, ends_at) = (SELECT starts_at, ends_at FROM event_sessions WHERE event_id = e.id AND ends_at > now() ORDER BY starts_at LIMIT 1) WHERE recurring`,
);

// Five one-time events in each satellite: two are over, one is on now, two are coming. Then the hubs and the whole church.
const oneTime = (nr, title, place, by, offset, location) =>
  `SELECT ${id(event, nr)}, 'ev' || ${nr}, ${title}, ${location}, now() + ${offset}, now() + ${offset} + interval '3 days', now() - interval '60 days', now() + ${offset} + interval '3 days',
     CASE WHEN ${offset} < interval '-3 days' THEN 'closed' ELSE 'published' END, ${place}, ${by}`;
await step(
  'one-time events',
  `INSERT INTO events (id, event_code, name, location_id, location_text, starts_at, ends_at, reg_opens_at, reg_closes_at, status, branch_id, created_by)
   ${oneTime(`${ONE_TIME} + s * 5 + t`, `(ARRAY['Family day', 'Retreat', 'Youth night', 'Couples dinner', 'Outreach'])[t + 1]`, id(branch, 's'), id(user, 's * 100 + 15'), `((t - 2) * 14) * interval '1 day' - interval '1 hour'`, hall('s'))}
   FROM generate_series(0, ${SATELLITES - 1}) s, generate_series(0, 4) t
   UNION ALL ${oneTime(`${BIG} + 100 + h`, `'Hub gathering ' || h + 1`, id(branch, `${HUB} + h`), id(user, '90000 + h'), `interval '-1 hour'`, `NULL, 'Convention center'`)} FROM generate_series(0, ${HUBS - 1}) h
   UNION ALL ${oneTime(`${BIG} + c`, `'Whole church conference ' || c + 1`, `'${church}'::uuid`, id(user, '99999'), `(c * 30) * interval '1 day' - interval '1 hour'`, `NULL, 'Arena'`)} FROM generate_series(0, ${BIG_EVENTS - 1}) c`,
);
await step(
  'one session each',
  `INSERT INTO event_sessions (id, event_id, starts_at, ends_at) SELECT overlay(id::text placing '5' from 8 for 1)::uuid, id, starts_at, ends_at FROM events WHERE NOT recurring`,
);
await step('event managers', 'INSERT INTO event_staff (event_id, user_id) SELECT id, created_by FROM events');
// event number, person
await db.query(`CREATE TEMP TABLE r AS
  SELECT ${BIG} + c AS e, n FROM p, generate_series(0, ${BIG_EVENTS - 1}) c WHERE n % 15 = 0
  UNION ALL SELECT ${BIG} + 100 + sat % ${HUBS}, n FROM p WHERE n % 15 = 1
  UNION ALL SELECT ${ONE_TIME} + sat * 5 + t, n FROM p, generate_series(0, 4) t WHERE k BETWEEN t * 50 + 1 AND t * 50 + 150`);
await step(
  'registrations',
  `INSERT INTO event_registrations (id, event_id, attendee_id, channel) SELECT gen_random_uuid(), ${id(event, 'e')}, ${id(person, 'n')}, 'self' FROM r ORDER BY e, n`,
);
await step(
  'check-ins',
  `INSERT INTO attendance_records (id, event_id, session_id, attendee_id, event_registration_id, checked_in_at, method)
   SELECT gen_random_uuid(), e.id, s.id, r.attendee_id, r.id, s.starts_at, 'qr' FROM events e JOIN event_sessions s ON s.event_id = e.id JOIN event_registrations r ON r.event_id = e.id WHERE e.status = 'closed' AND random() < 0.8`,
);
await step(
  'people needed',
  `INSERT INTO volunteer_needs (event_id, role, needed) SELECT id, role, 4 FROM events, unnest(ARRAY['Usher', 'Vocals', 'Sound', 'Check-in']) role WHERE status = 'published'`,
);
// Serving is filled in before the D-groups are, so the D-group rule waits until they exist.
await db.query('UPDATE settings SET volunteers_need_dgroup = false');
await step(
  'serving at services',
  `INSERT INTO session_volunteers (session_id, attendee_id, role) SELECT ${id(session, `${SERVICE_DATE} + (p.sat * 3 + t) * 100 + w`)}, ${id(person, 'p.n')}, m.roles[1 + p.k % cardinality(m.roles)]
   FROM p JOIN m ON m.sat = p.sat AND m.nr = (p.k - 1) / 15 + 1 CROSS JOIN generate_series(0, 2) t CROSS JOIN generate_series(0, 25) w WHERE (p.k + t + w) % 12 = 0`,
);
await step(
  'serving at the door',
  `INSERT INTO session_volunteers (session_id, attendee_id, role) SELECT ${id(session, 'x.e')}, ${id(person, 'u.n')}, CASE WHEN u.nr % 100 < 20 THEN 'Registration' ELSE 'Check-in' END
   FROM u CROSS JOIN LATERAL (VALUES (${BIG}), (${ONE_TIME} + u.nr / 100 * 5 + 2)) x(e) WHERE u.nr < 90000 AND u.nr % 100 BETWEEN 18 AND 21`,
);

// One D-group for every 15 people: the first people of a satellite lead, and most leaders are in another leader's group.
await db.query(`CREATE TEMP TABLE g AS SELECT row_number() OVER (ORDER BY sat, k)::int AS nr, sat, k, n AS leader, size FROM (
  SELECT *, (count(*) OVER (PARTITION BY sat) / 15)::int AS size FROM p) x WHERE k <= size`);
await db.query('CREATE UNIQUE INDEX ON g (sat, k)');
await db.query('ANALYZE g');
await step(
  'D-groups',
  `INSERT INTO dgroups (id, name, meeting, leader_attendee_id, branch_id) SELECT ${id(dgroup, 'nr')}, 'D-group ' || nr, 'Fridays at 7:00 PM', ${id(person, 'leader')}, ${id(branch, 'sat')} FROM g`,
);
await step(
  'D-group members',
  `INSERT INTO dgroup_members (attendee_id, dgroup_id) SELECT ${id(person, 'p.n')}, ${id(dgroup, 'g.nr')} FROM p JOIN g s ON s.sat = p.sat AND s.k = 1
   JOIN g ON g.sat = p.sat AND g.k = CASE WHEN p.k <= s.size THEN (p.k - 2) / 12 + 1 ELSE (p.k - s.size - 1) / 8 + 1 END WHERE p.k > 1 AND p.k <= s.size * 9`,
);
await step(
  'D-group meetings',
  `INSERT INTO dgroup_meetings (id, dgroup_id, met_at, topic) SELECT ${id(MEETING, 'nr * 16 + w')}, ${id(dgroup, 'nr')}, now() - w * interval '14 days', 'Lesson ' || 13 - w FROM g, generate_series(0, 12) w WHERE nr % 10 <> 0 OR w > 6`,
);
await step(
  'who came',
  `INSERT INTO dgroup_meeting_people (meeting_id, attendee_id) SELECT t.id, d.attendee_id FROM dgroup_meetings t JOIN dgroup_members d USING (dgroup_id) WHERE random() < 0.8`,
);

// Three GLC classes in each satellite. The first one is finished.
await db.query('UPDATE settings SET volunteers_need_dgroup = true');
await step(
  'GLC classes',
  `INSERT INTO glc_classes (id, course_id, branch_id, name, teacher_id, location_id, location_text, status)
   SELECT ${id(CLASS, 's * 3 + c')}, (SELECT id FROM glc_courses WHERE position = c + 1), ${id(branch, 's')}, 'GLC ' || c + 1 || ' batch 1', ${id(person, 'p.n')}, ${id(LOCATION, 's * 10 + 2 + c')}, 'Room ' || c + 1, CASE c WHEN 0 THEN 'finished' ELSE 'open' END
   FROM generate_series(0, ${SATELLITES - 1}) s JOIN p ON p.sat = s AND p.k = 1, generate_series(0, 2) c`,
);
await step(
  'GLC sessions',
  `INSERT INTO glc_sessions (id, class_id, topic, starts_at, ends_at) SELECT ${id(CLASS_SESSION, 'c * 10 + w')}, ${id(CLASS, 'c')}, 'Lesson ' || w + 1, at, at + interval '2 hours'
   FROM generate_series(0, ${SATELLITES * 3 - 1}) c, generate_series(0, 9) w, LATERAL (SELECT now() + (w - 5 - CASE WHEN c % 3 = 0 THEN 6 ELSE 0 END) * interval '7 days' AS at) x`,
);
await step(
  'GLC students',
  `INSERT INTO glc_enrollments (class_id, attendee_id, status, completed_at) SELECT ${id(CLASS, 'sat * 3 + c')}, ${id(person, 'n')}, CASE c WHEN 0 THEN 'completed' ELSE 'enrolled' END, CASE c WHEN 0 THEN now() END
   FROM p, generate_series(0, 2) c WHERE k BETWEEN 100 + c * 30 AND 129 + c * 30`,
);
await step(
  'GLC attendance',
  `INSERT INTO glc_attendance (session_id, attendee_id) SELECT s.id, e.attendee_id FROM glc_sessions s JOIN glc_enrollments e USING (class_id) WHERE s.starts_at < now() AND random() < 0.9`,
);

await db.query('COMMIT');
await db.query('VACUUM ANALYZE');
await db.end();
console.log(`Done in ${Math.round((performance.now() - started) / 1000)}s`);
