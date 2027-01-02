import type { GlcRecord } from '@church/api-contract';
import { parseChurchId } from './church-id.js';
import type { Query } from './db.js';

/** Philippine mobile numbers become +639XXXXXXXXX, so 0917..., 917... and +63917... all match. */
export function normalizePhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (/^0\d{9,10}$/.test(digits)) return '+63' + digits.slice(1);
  if (/^9\d{9}$/.test(digits)) return '+63' + digits;
  return '+' + digits;
}

export const mask = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((part) => part[0] + '***')
    .join(' ');

export function ageOn(birthDate: string, now = new Date()): number {
  const today = now.toLocaleDateString('sv-SE', { timeZone: 'Asia/Manila' });
  return (
    Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4)) - (today.slice(5) < birthDate.slice(5) ? 1 : 0)
  );
}

/** Without a birth date the record was made for a staff account, so an adult. */
export const isMinor = (birthDate: string | null) => birthDate !== null && ageOn(birthDate) < 18;

/** SQL: when person `a` last came to a D-group meeting, or null when nobody ever wrote that down. */
export const lastDgroup = (a: string) => `(SELECT max(dm.met_at) FROM dgroup_meeting_people dp
  JOIN dgroup_meetings dm ON dm.id = dp.meeting_id WHERE dp.attendee_id = ${a}.id AND dm.met_at <= now())`;
/**
 * SQL: person `a` missed the last 2 meetings of their D-group, or has not come to one for as many months as their own
 * satellite allows. Never counts too. Flags them when they are assigned to serve.
 */
export const dgroupLate = (
  a: string,
) => `(${missedDgroup(a, 2)} OR COALESCE(${lastDgroup(a)} < now() - make_interval(months =>
  (SELECT db.dgroup_warning_months FROM branches db WHERE db.id = ${a}.branch_id)), true))`;

/** SQL: when person `a` came to a weekly service, as a check-in or a child dropped off. */
const cameToServices = (
  a: string,
) => `(SELECT r.checked_in_at AS at FROM attendance_records r JOIN events ce ON ce.id = r.event_id
  WHERE r.attendee_id = ${a}.id AND r.status = 'valid' AND ce.recurring
  UNION ALL SELECT k.dropped_at FROM kid_checkins k WHERE k.child_id = ${a}.id)`;
/** SQL: person `a` came to services in at least 3 of the 8 weeks before, then not in the last 3 weeks. */
export const missedServices = (a: string) => `(${a}.status = 'active'
  AND (SELECT count(DISTINCT date_trunc('week', c.at)) FROM ${cameToServices(a)} c
       WHERE c.at >= now() - interval '77 days' AND c.at < now() - interval '21 days') >= 3
  AND NOT EXISTS (SELECT 1 FROM ${cameToServices(a)} c WHERE c.at >= now() - interval '21 days'))`;
/** SQL: person `a` was not at the last 3 meetings of their D-group since they joined it. */
export const missedDgroup = (
  a: string,
  meetings = 3,
) => `(${a}.status = 'active' AND EXISTS (SELECT 1 FROM dgroup_members dm WHERE dm.attendee_id = ${a}.id AND (
  SELECT count(*) FROM (SELECT t.id FROM dgroup_meetings t WHERE t.dgroup_id = dm.dgroup_id AND t.met_at >= dm.joined_at AND t.met_at <= now()
    ORDER BY t.met_at DESC LIMIT ${meetings}) last
  WHERE NOT EXISTS (SELECT 1 FROM dgroup_meeting_people p WHERE p.meeting_id = last.id AND p.attendee_id = ${a}.id)) = ${meetings}))`;

/**
 * SQL for people `a` with every word in their name, or with this Church ID or phone number. Adds its values to params.
 * One condition per word and only the parts that apply, because the name index does not work with ILIKE ALL.
 */
export function searchClause(term: string, params: unknown[]) {
  const bind = (value: unknown) => `$${params.push(value)}`;
  const words = term.trim().slice(0, 100).split(/\s+/).filter(Boolean);
  if (!words.length) return 'true';
  const names = words.map(
    (w) => `(a.first_name || ' ' || a.last_name) ILIKE ${bind('%' + w.replace(/[\\%_]/g, '\\$&') + '%')}`,
  );
  const any = [`(${names.join(' AND ')})`];
  const idBody = parseChurchId(term);
  if (idBody) any.push(`a.id_body = ${bind(idBody)}`);
  if (term.replace(/\D/g, '').length >= 7) any.push(`a.phone_normalized = ${bind(normalizePhone(term))}`);
  return `(${any.join(' OR ')})`;
}

/** The GLC classes someone is or was in, newest first. */
export function glcRecords(q: Query, attendeeId: string) {
  return q<GlcRecord>(
    `SELECT c.id AS class_id, c.name AS class_name, k.name AS course_name, b.name AS satellite_name, n.status, n.completed_at,
       (SELECT count(*)::int FROM glc_attendance t JOIN glc_sessions s ON s.id = t.session_id
        WHERE s.class_id = c.id AND t.attendee_id = n.attendee_id) AS attended,
       d.held, d.session_count, d.next_at, k.requirements, n.requirements_done,
       COALESCE(c.location_text, NULLIF(concat_ws(', ', l.name, l.address), '')) AS location_text
     FROM glc_enrollments n JOIN glc_classes c ON c.id = n.class_id JOIN glc_courses k ON k.id = c.course_id
     JOIN branches b ON b.id = c.branch_id LEFT JOIN locations l ON l.id = c.location_id
     CROSS JOIN LATERAL (SELECT count(*)::int AS session_count, (count(*) FILTER (WHERE starts_at <= now()))::int AS held,
       min(starts_at) FILTER (WHERE ends_at > now()) AS next_at FROM glc_sessions WHERE class_id = c.id) d
     WHERE n.attendee_id = $1 AND (c.status <> 'cancelled' OR n.status = 'completed') ORDER BY n.enrolled_at DESC, c.id`,
    [attendeeId],
  );
}

/** One change to the tree at a time: two moves that are fine alone could close a loop together. */
export const lockDgroups = (q: Query) => q(`SELECT pg_advisory_xact_lock(hashtextextended('dgroups', 0))`);
