import { access, mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { Archive, Dashboard } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { CONFIG, type Config } from '../lib/config.js';
import { toCsv } from '../lib/csv.js';
import { Db, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

const HEADER = [
  'Church ID',
  'Last name',
  'First name',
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
  sessionName: string | null;
  startsAt: Date;
  registeredAt: Date | null;
  checkedInAt: Date | null;
  method: string | null;
  overrideReason: string | null;
}

@Injectable()
export class ReportsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private archiving = false;

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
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
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async dashboard(eventId: string): Promise<Dashboard> {
    const [row] = await this.db.query<Omit<Dashboard, 'notAttended' | 'attendancePercent'>>(
      `WITH reg AS (SELECT attendee_id FROM event_registrations WHERE event_id = $1 AND status = 'registered'),
            att AS (SELECT DISTINCT attendee_id FROM attendance_records WHERE event_id = $1 AND status = 'valid')
       SELECT (SELECT count(*)::int FROM reg) AS registered,
              (SELECT count(*)::int FROM att JOIN reg USING (attendee_id)) AS attended_registered,
              (SELECT count(*)::int FROM att WHERE attendee_id NOT IN (SELECT attendee_id FROM reg)) AS attended_unregistered,
              (SELECT count(*)::int FROM check_in_requests WHERE event_id = $1 AND status = 'pending') AS pending_requests`,
      [eventId],
    );
    const { registered, attendedRegistered } = row!;
    return {
      ...row!,
      notAttended: registered - attendedRegistered,
      attendancePercent: registered ? Math.round((attendedRegistered / registered) * 1000) / 10 : 0,
    };
  }

  async csv(eventId: string) {
    const [event] = await this.db.query<{ eventCode: string; timezone: string }>(
      'SELECT event_code, timezone FROM events WHERE id = $1',
      [eventId],
    );
    if (!event) throw new AppError('NOT_FOUND');
    const rows = await this.db.query<ReportRow>(
      `WITH reg AS (SELECT * FROM event_registrations WHERE event_id = $1 AND status = 'registered'),
            att AS (SELECT * FROM attendance_records WHERE event_id = $1 AND status = 'valid')
       SELECT a.church_id, a.last_name, a.first_name, s.name AS session_name, s.starts_at, r.registered_at, t.checked_in_at, t.method, t.override_reason
       FROM event_sessions s
       CROSS JOIN (SELECT attendee_id FROM reg UNION SELECT attendee_id FROM att) p
       JOIN attendees a ON a.id = p.attendee_id
       LEFT JOIN reg r ON r.attendee_id = a.id
       LEFT JOIN att t ON t.attendee_id = a.id AND t.session_id = s.id
       WHERE s.event_id = $1 AND (r.id IS NOT NULL OR t.id IS NOT NULL)
       ORDER BY lower(a.last_name), lower(a.first_name), a.id, s.starts_at, s.id`,
      [eventId],
    );
    const local = (d: Date | null) => d?.toLocaleString('sv-SE', { timeZone: event.timezone }) ?? '';
    const content = toCsv([
      HEADER,
      ...rows.map((r) => [
        r.churchId,
        r.lastName,
        r.firstName,
        r.sessionName ?? local(r.startsAt),
        r.registeredAt ? 'Yes' : 'No',
        local(r.registeredAt),
        r.checkedInAt ? 'Yes' : 'No',
        local(r.checkedInAt),
        r.method?.replace('_', ' '),
        r.overrideReason,
      ]),
    ]);
    const stamp = new Date()
      .toLocaleString('sv-SE', { timeZone: event.timezone })
      .replace(/[-:]/g, '')
      .replace(' ', '-');
    return {
      content,
      rowCount: new Set(rows.map((r) => r.churchId)).size,
      filename: `${event.eventCode}-${stamp}.csv`,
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
    for (const { id, filename } of await this.db.query<{ id: string; filename: string }>(
      'SELECT id, filename FROM event_archives',
    )) {
      const path = join(this.config.exportDir, filename);
      if (
        await access(path).then(
          () => true,
          () => false,
        )
      )
        continue;
      const [row] = await this.db.query<{ content: string }>(
        'SELECT content FROM event_archives WHERE id = $1',
        [id],
      );
      await writeFile(path + '.part', row!.content, { mode: 0o600 });
      await rename(path + '.part', path);
    }
  }
}
