import { mkdir, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Archive, Dashboard, HeadCount, ReportDate, ReportSummary } from '@church/api-contract';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { CONFIG, type Config } from '../lib/config.js';
import { ageGroup, byAge } from '../lib/age.js';
import { toCsv } from '../lib/csv.js';
import { NxtgenService } from '../nxtgen/nxtgen.service.js';
import { Db, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

const HEADER = [
  'Church ID',
  'Last name',
  'First name',
  'Sex',
  'First time',
  'Session',
  'Registered',
  'Registered at',
  'Attended',
  'Checked in at',
  'Method',
  'Approval reason',
];

interface ReportRow {
  churchId: string;
  lastName: string;
  firstName: string;
  sex: 'male' | 'female' | null;
  firstVisit: boolean | null;
  satellite: string;
  sessionName: string | null;
  startsAt: Date;
  registeredAt: Date | null;
  checkedInAt: Date | null;
  method: string | null;
  overrideReason: string | null;
}

const localTime = (d: Date | null, timeZone: string) => d?.toLocaleString('sv-SE', { timeZone }) ?? '';
const stamp = (timeZone: string) => localTime(new Date(), timeZone).replace(/[-:]/g, '').replace(' ', '-');

@Injectable()
export class ReportsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private archiving = false;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(NxtgenService) private readonly nxtgen: NxtgenService,
  ) {}

  onModuleInit() {
    const run = () => {
      if (this.archiving) return;
      this.archiving = true;
      void this.archiveFinishedEvents()
        .catch((e) =>
          console.error(
            JSON.stringify({ level: 'error', event: 'archive_failed', name: e?.name, code: e?.code }),
          ),
        )
        .finally(() => {
          this.archiving = false;
        });
    };
    run();
    this.timer = setInterval(run, 5 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async dashboard(eventId: string): Promise<Dashboard> {
    const [row] = await this.db.query<
      Omit<Dashboard, 'notAttended' | 'attendancePercent' | 'satellites' | 'kids'>
    >(
      `WITH reg AS (SELECT attendee_id FROM event_registrations WHERE event_id = $1 AND status = 'registered'),
            att AS (SELECT DISTINCT attendee_id FROM attendance_records WHERE event_id = $1 AND status = 'valid')
       SELECT (SELECT count(*)::int FROM reg) AS registered,
              (SELECT count(*)::int FROM att JOIN reg USING (attendee_id)) AS attended_registered,
              (SELECT count(*)::int FROM att WHERE attendee_id NOT IN (SELECT attendee_id FROM reg)) AS attended_unregistered,
              (SELECT count(*)::int FROM check_in_requests WHERE event_id = $1 AND status = 'pending') AS pending_requests`,
      [eventId],
    );
    const satellites = await this.db.query<Dashboard['satellites'][number]>(
      `SELECT b.name, count(*) FILTER (WHERE registered)::int AS registered, count(*) FILTER (WHERE attended)::int AS attended
       FROM (SELECT attendee_id, bool_or(NOT came) AS registered, bool_or(came) AS attended FROM (
               SELECT attendee_id, false AS came FROM event_registrations WHERE event_id = $1 AND status = 'registered'
               UNION ALL SELECT attendee_id, true FROM attendance_records WHERE event_id = $1 AND status = 'valid') x GROUP BY 1) p
       JOIN attendees a ON a.id = p.attendee_id JOIN branches b ON b.id = a.branch_id
       GROUP BY b.id ORDER BY count(*) DESC, lower(b.name)`,
      [eventId],
    );
    const { registered, attendedRegistered } = row!;
    return {
      ...row!,
      satellites: satellites.length > 1 ? satellites : [],
      kids: await this.nxtgen.report(eventId),
      notAttended: registered - attendedRegistered,
      attendancePercent: registered ? Math.round((attendedRegistered / registered) * 1000) / 10 : 0,
    };
  }

  async csv(eventId: string, sessionId?: string) {
    if (sessionId && !z.uuid().safeParse(sessionId).success) throw new AppError('NOT_FOUND');
    const [event] = await this.db.query<{ eventCode: string; timezone: string }>(
      'SELECT event_code, timezone FROM events WHERE id = $1',
      [eventId],
    );
    if (!event) throw new AppError('NOT_FOUND');
    const rows = await this.db.query<ReportRow>(
      `WITH reg AS (SELECT * FROM event_registrations WHERE event_id = $1 AND status = 'registered'),
            att AS (SELECT * FROM attendance_records WHERE event_id = $1 AND status = 'valid')
       SELECT a.church_id, a.last_name, a.first_name, a.sex, a.first_visit, b.name AS satellite, s.name AS session_name, s.starts_at, r.registered_at, t.checked_in_at, t.method, t.override_reason
       FROM event_sessions s
       CROSS JOIN (SELECT attendee_id FROM reg UNION SELECT attendee_id FROM att) p
       JOIN attendees a ON a.id = p.attendee_id JOIN branches b ON b.id = a.branch_id
       LEFT JOIN reg r ON r.attendee_id = a.id
       LEFT JOIN att t ON t.attendee_id = a.id AND t.session_id = s.id
       WHERE s.event_id = $1 AND (r.id IS NOT NULL OR t.id IS NOT NULL) AND ($2::uuid IS NULL OR s.id = $2)
       ORDER BY lower(a.last_name), lower(a.first_name), a.id, s.starts_at, s.id`,
      [eventId, sessionId ?? null],
    );
    const local = (d: Date | null) => localTime(d, event.timezone);
    // erase_attendee finds the Church ID, name, Sex and Approval reason columns by their header, so keep those names.
    const mixed = new Set(rows.map((r) => r.satellite)).size > 1;
    const content = toCsv([
      mixed ? HEADER.toSpliced(5, 0, 'Satellite') : HEADER,
      ...rows.map((r) => [
        r.churchId,
        r.lastName,
        r.firstName,
        r.sex ? { male: 'Male', female: 'Female' }[r.sex] : '',
        r.firstVisit == null ? '' : r.firstVisit ? 'Yes' : 'No',
        ...(mixed ? [r.satellite] : []),
        [local(r.startsAt), r.sessionName].filter(Boolean).join(' '), // two days can both have a Morning
        r.registeredAt ? 'Yes' : 'No',
        local(r.registeredAt),
        r.checkedInAt ? 'Yes' : 'No',
        local(r.checkedInAt),
        r.method?.replace('_', ' '),
        r.overrideReason,
      ]),
    ]);
    return {
      content,
      rowCount: new Set(rows.map((r) => r.churchId)).size,
      filename: `${event.eventCode}-${stamp(event.timezone)}.csv`,
    };
  }

  /** Sessions without anyone are listed too, so gaps show. */
  async volunteersCsv(eventId: string, week?: string, sessionId?: string) {
    if (week && !z.iso.date().safeParse(week).success) throw new AppError('VALIDATION_FAILED');
    if (sessionId && !z.uuid().safeParse(sessionId).success) throw new AppError('NOT_FOUND');
    const [event] = await this.db.query<{ eventCode: string; timezone: string }>(
      'SELECT event_code, timezone FROM events WHERE id = $1',
      [eventId],
    );
    if (!event) throw new AppError('NOT_FOUND');
    const rows = await this.db.query<{
      startsAt: Date;
      endsAt: Date;
      sessionName: string | null;
      role: string | null;
      churchId: string | null;
      lastName: string | null;
      firstName: string | null;
    }>(
      `SELECT s.starts_at, s.ends_at, s.name AS session_name, v.role, a.church_id, a.last_name, a.first_name
       FROM event_sessions s LEFT JOIN session_volunteers v ON v.session_id = s.id LEFT JOIN attendees a ON a.id = v.attendee_id
       WHERE s.event_id = $1 AND ($2::date IS NULL OR date_trunc('week', s.starts_at AT TIME ZONE $3) = date_trunc('week', $2::date::timestamp))
         AND ($4::uuid IS NULL OR s.id = $4)
       ORDER BY s.starts_at, s.id, lower(v.role), lower(a.last_name), lower(a.first_name)`,
      [eventId, week || null, event.timezone, sessionId ?? null],
    );
    return {
      content: toCsv([
        ['Starts', 'Ends', 'Session', 'Role', 'Church ID', 'Last name', 'First name'],
        ...rows.map((r) => [
          localTime(r.startsAt, event.timezone),
          localTime(r.endsAt, event.timezone),
          r.sessionName,
          r.role ?? 'Nobody assigned',
          r.churchId,
          r.lastName,
          r.firstName,
        ]),
      ]),
      filename: `${event.eventCode}-volunteers-${week ? `week-of-${week}` : stamp(event.timezone)}.csv`,
    };
  }

  /** Only dates where something happened: a recurring service has many empty ones ahead. */
  reportDates(eventId: string) {
    return this.db.query<ReportDate>(
      `SELECT s.id AS session_id, s.name, s.starts_at,
         GREATEST((SELECT count(DISTINCT t.attendee_id)::int FROM attendance_records t WHERE t.session_id = s.id AND t.status = 'valid'),
           COALESCE((SELECT h.male + h.female FROM session_headcounts h WHERE h.session_id = s.id), 0)) AS attended,
         (SELECT count(*)::int FROM session_volunteers v WHERE v.session_id = s.id) AS volunteers
       FROM event_sessions s WHERE s.event_id = $1 AND (
         EXISTS (SELECT 1 FROM attendance_records t WHERE t.session_id = s.id AND t.status = 'valid')
         OR EXISTS (SELECT 1 FROM session_headcounts h WHERE h.session_id = s.id)
         OR EXISTS (SELECT 1 FROM session_volunteers v WHERE v.session_id = s.id))
       ORDER BY s.starts_at DESC`,
      [eventId],
    );
  }

  async summary(eventId: string, sessionId?: string): Promise<ReportSummary> {
    if (sessionId && !z.uuid().safeParse(sessionId).success) throw new AppError('VALIDATION_FAILED');
    const [event] = await this.db.query<{ name: string }>('SELECT name FROM events WHERE id = $1', [eventId]);
    if (!event) throw new AppError('NOT_FOUND');
    const [session] = sessionId
      ? await this.db.query<{ name: string | null; startsAt: Date; endsAt: Date }>(
          'SELECT name, starts_at, ends_at FROM event_sessions WHERE id = $1 AND event_id = $2',
          [sessionId, eventId],
        )
      : [];
    if (sessionId && !session) throw new AppError('NOT_FOUND');
    // A first-timer said so when signing up, and was never checked in anywhere before this.
    const count = (where: string, as: string) =>
      `count(*) FILTER (WHERE ${where})::int AS ${as}total,
       count(*) FILTER (WHERE ${where} AND a.sex = 'male')::int AS ${as}male,
       count(*) FILTER (WHERE ${where} AND a.sex = 'female')::int AS ${as}female,
       count(*) FILTER (WHERE ${where} AND a.sex IS NULL)::int AS ${as}unknown`;
    const first = `a.first_visit AND NOT EXISTS (SELECT 1 FROM attendance_records e WHERE e.attendee_id = a.id
       AND e.status = 'valid' AND e.checked_in_at < p.first_in)`;
    const [row] = await this.db.query<{ attended: HeadCount; firstTimers: HeadCount; volunteers: number }>(
      `WITH p AS (SELECT attendee_id, min(checked_in_at) AS first_in FROM attendance_records
                  WHERE event_id = $1 AND status = 'valid' AND ($2::uuid IS NULL OR session_id = $2) GROUP BY 1),
            c AS (SELECT ${count('true', '')}, ${count(first, 'f_')}
                  FROM p JOIN attendees a ON a.id = p.attendee_id)
       SELECT json_build_object('total', total, 'male', male, 'female', female, 'unknown', unknown) AS attended,
              json_build_object('total', f_total, 'male', f_male, 'female', f_female, 'unknown', f_unknown) AS first_timers,
              (SELECT count(*)::int FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
               WHERE s.event_id = $1 AND ($2::uuid IS NULL OR s.id = $2)) AS volunteers
       FROM c`,
      [eventId, sessionId ?? null],
    );
    // Events without check-in are counted by hand. Check-ins, where there are any, win.
    if (row && !row.attended.total) {
      const [hand] = await this.db.query<{ male: number; female: number; fm: number; ff: number }>(
        `SELECT COALESCE(sum(male), 0)::int AS male, COALESCE(sum(female), 0)::int AS female,
           COALESCE(sum(first_timers_male), 0)::int AS fm, COALESCE(sum(first_timers_female), 0)::int AS ff
         FROM session_headcounts WHERE event_id = $1 AND ($2::uuid IS NULL OR session_id = $2)`,
        [eventId, sessionId ?? null],
      );
      if (hand && hand.male + hand.female > 0) {
        row.attended = { total: hand.male + hand.female, male: hand.male, female: hand.female, unknown: 0 };
        row.firstTimers = { total: hand.fm + hand.ff, male: hand.fm, female: hand.ff, unknown: 0 };
      }
    }
    const groups = await this.db.query<HeadCount & { g: number }>(
      `WITH p AS (SELECT attendee_id, min(checked_in_at) AS first_in FROM attendance_records
                  WHERE event_id = $1 AND status = 'valid' AND ($2::uuid IS NULL OR session_id = $2) GROUP BY 1)
       SELECT ${ageGroup('a.birth_date', 'p.first_in')} AS g, ${count('true', '')}
       FROM p JOIN attendees a ON a.id = p.attendee_id GROUP BY 1`,
      [eventId, sessionId ?? null],
    );
    return {
      eventName: event.name,
      ageGroups: byAge(groups),
      kids: await this.nxtgen.report(eventId, sessionId),
      session: session
        ? {
            name: session.name,
            startsAt: session.startsAt.toISOString(),
            endsAt: session.endsAt.toISOString(),
          }
        : null,
      ...row!,
    };
  }

  archives(eventId: string) {
    return this.db.query<Archive>(
      'SELECT id, created_at, filename, row_count, created_by IS NULL AS automatic FROM event_archives WHERE event_id = $1 ORDER BY id DESC',
      [eventId],
    );
  }

  async archive(eventId: string, ctx?: Ctx) {
    const { content, rowCount, filename } = await this.csv(eventId);
    const id = uuidv7();
    const uniqueName = ctx ? filename.replace(/\.csv$/, `-${id.slice(-4)}.csv`) : filename;
    const [inserted] = await this.db.query<{ id: string }>(
      `INSERT INTO event_archives (id, event_id, filename, row_count, content, created_by) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (event_id) WHERE created_by IS NULL DO NOTHING RETURNING id`,
      [id, eventId, uniqueName, rowCount, content, ctx?.actor.id ?? null],
    );
    if (inserted) return inserted;
    const [existing] = await this.db.query<{ id: string }>(
      'SELECT id FROM event_archives WHERE event_id = $1 AND created_by IS NULL',
      [eventId],
    );
    return existing ?? { id };
  }

  async download(eventId: string, id: string) {
    const [row] = await this.db.query<{ filename: string; content: string }>(
      'SELECT filename, content FROM event_archives WHERE id = $1 AND event_id = $2',
      [id, eventId],
    );
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  recordExport(ctx: Ctx, eventId: string) {
    return audit(this.db.query, ctx, 'report.downloaded', 'event', eventId);
  }

  /** Saves one report copy once an event's check-in has closed, then writes any copy missing from the export folder. */
  async archiveFinishedEvents() {
    const due = await this.db.query<{ id: string }>(
      `SELECT id FROM events e WHERE status IN ('published', 'closed', 'archived') AND NOT recurring
         AND ends_at + make_interval(mins => checkin_closes_minutes_after) < now()
         AND NOT EXISTS (SELECT 1 FROM event_archives a WHERE a.event_id = e.id AND a.created_by IS NULL)`,
    );
    for (const { id } of due) await this.archive(id);
    if (!this.config.exportDir) return;
    await mkdir(this.config.exportDir, { recursive: true });
    const written = new Set(await readdir(this.config.exportDir));
    for (const { id, filename } of await this.db.query<{ id: string; filename: string }>(
      'SELECT id, filename FROM event_archives',
    )) {
      if (written.has(filename)) continue;
      const path = join(this.config.exportDir, filename);
      const [row] = await this.db.query<{ content: string }>(
        'SELECT content FROM event_archives WHERE id = $1',
        [id],
      );
      await writeFile(path + '.part', row!.content, { mode: 0o600 });
      await rename(path + '.part', path);
    }
  }
}
