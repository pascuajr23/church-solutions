import { randomInt } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { CalendarEntry, ChurchEvent, EventStatus, Parsed } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

const DEFAULT_OPENS = 1440;
const DEFAULT_CLOSES = 120;

/** action -> [allowed current statuses, next status] */
export const TRANSITIONS: Record<Parsed<'eventAction'>['action'], [EventStatus[], EventStatus]> = {
  publish: [['draft'], 'published'],
  close: [['published'], 'closed'],
  reopen: [['closed'], 'published'],
  archive: [['closed'], 'archived'],
  cancel: [['draft', 'published'], 'cancelled'],
};

/** Written like the timestamps the API accepts, so an event that was read can be sent back. */
const iso = (column: string) => `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const SELECT = `SELECT e.id, event_code, e.name, description, location_text, location_id, starts_at, ends_at, timezone, reg_opens_at, reg_closes_at, capacity, status,
    e.branch_id, b.name AS branch_name, checkin_opens_minutes_before, checkin_closes_minutes_after, version,
    (SELECT count(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'registered') AS registered_count,
    (SELECT count(DISTINCT attendee_id)::int FROM attendance_records t WHERE t.event_id = e.id AND t.status = 'valid') AS checked_in_count,
    (SELECT count(DISTINCT v.attendee_id)::int FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
     WHERE s.event_id = e.id AND (NOT e.recurring OR s.ends_at > now())) AS volunteer_count,
    recurring, (SELECT extract(epoch FROM updated_at)::text FROM event_banners WHERE event_id = e.id) AS banner_version,
    COALESCE((SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'startsAt', ${iso('s.starts_at')}, 'endsAt', ${iso('s.ends_at')},
        'checkedInCount', (SELECT count(*) FROM attendance_records t WHERE t.session_id = s.id AND t.status = 'valid'),
        'weeklyTimeId', s.weekly_time_id, 'serviceDate', s.service_date, 'movedFrom', (SELECT ${iso('(c.service_date + w.start_time) AT TIME ZONE e.timezone')}
          FROM service_changes c JOIN weekly_times w ON w.id = c.weekly_time_id
          WHERE c.weekly_time_id = s.weekly_time_id AND c.service_date = s.service_date)) ORDER BY s.starts_at, s.id)
      FROM event_sessions s WHERE s.event_id = e.id AND (NOT e.recurring OR s.ends_at > now() - interval '30 days')), '[]') AS sessions,
    COALESCE((SELECT json_agg(json_build_object('id', w.id, 'name', w.name, 'weekday', w.weekday,
        'startTime', to_char(w.start_time, 'HH24:MI'), 'endTime', to_char(w.end_time, 'HH24:MI'), 'repeats', w.repeats, 'firstDate', w.first_date) ORDER BY w.weekday, w.start_time, w.id)
      FROM weekly_times w WHERE w.event_id = e.id), '[]') AS weekly_times,
    COALESCE((SELECT json_agg(json_build_object('weeklyTimeId', w.id, 'serviceDate', c.service_date, 'name', w.name,
        'startsAt', ${iso('(c.service_date + w.start_time) AT TIME ZONE e.timezone')}) ORDER BY c.service_date)
      FROM service_changes c JOIN weekly_times w ON w.id = c.weekly_time_id
      WHERE w.event_id = e.id AND c.starts_at IS NULL AND (c.service_date + w.start_time) AT TIME ZONE e.timezone > now()), '[]') AS skipped_dates,
    ($1 OR EXISTS (SELECT 1 FROM event_staff s WHERE s.event_id = e.id AND s.user_id = $2)) AS assigned
  FROM events e JOIN branches b ON b.id = e.branch_id`;

function imageType(b: Buffer) {
  if (b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

@Injectable()
export class EventsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;

  constructor(@Inject(Db) private readonly db: Db) {}

  onModuleInit() {
    const run = () =>
      void this.db
        .tx((q) => this.planAhead(q))
        .catch((e) =>
          console.error(
            JSON.stringify({ level: 'error', event: 'plan_ahead_failed', name: e?.name, code: e?.code }),
          ),
        );
    run();
    this.timer = setInterval(run, 5 * 60_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Adds the coming 26 weeks of sessions to one recurring event, or to all of them. */
  async planAhead(q: Query, eventId: string | null = null) {
    // Locked first, so the inserts below never work from weekly times that are being changed.
    const events = await q<{ id: string }>(
      `SELECT id FROM events WHERE recurring AND status = 'published' AND ($1::uuid IS NULL OR id = $1) ORDER BY id FOR UPDATE`,
      [eventId],
    );
    const ids = events.map((e) => e.id);
    await q(
      `INSERT INTO event_sessions (id, event_id, weekly_time_id, service_date, name, starts_at, ends_at)
       SELECT gen_random_uuid(), e.id, w.id, d::date, w.name, (d::date + w.start_time) AT TIME ZONE e.timezone, (d::date + w.end_time) AT TIME ZONE e.timezone
       FROM events e JOIN weekly_times w ON w.event_id = e.id
       CROSS JOIN LATERAL generate_series((now() AT TIME ZONE e.timezone)::date, (now() AT TIME ZONE e.timezone)::date + 182, interval '1 day') d
       WHERE e.id = ANY($1) AND held_on(w, d::date) AND (d::date + w.start_time) AT TIME ZONE e.timezone > now()
         AND NOT EXISTS (SELECT 1 FROM service_changes c WHERE c.weekly_time_id = w.id AND c.service_date = d::date)
       ON CONFLICT (weekly_time_id, service_date) DO NOTHING`,
      [ids],
    );
    await q(
      `UPDATE events e SET starts_at = s.next_start, ends_at = s.last_end
       FROM (SELECT event_id, min(starts_at) AS next_start, max(ends_at) AS last_end FROM event_sessions
             WHERE event_id = ANY($1) AND ends_at > now() GROUP BY event_id) s
       WHERE e.id = s.event_id`,
      [ids],
    );
  }

  private scope(ctx: Ctx) {
    return [ctx.actor.permissions.has('event.all'), ctx.actor.id];
  }

  // shortcut: returns the 200 nearest events, add paging when a church runs more than that
  list(ctx: Ctx, when?: string) {
    const past = when === 'past';
    return this.db.query<ChurchEvent>(
      `SELECT * FROM (${SELECT}) e WHERE (assigned OR status <> 'draft')
         AND ${past ? 'NOT' : ''} (CASE WHEN recurring THEN status = 'published' ELSE ends_at > now() END) ORDER BY starts_at ${past ? 'DESC' : 'ASC'} LIMIT 200`,
      this.scope(ctx),
    );
  }

  calendar(ctx: Ctx, from = '', to = '') {
    const [start, end] = [Date.parse(from), Date.parse(to)];
    if (!(start < end) || end - start > 100 * 86_400_000) throw new AppError('VALIDATION_FAILED');
    return this.db.query<CalendarEntry>(
      `SELECT e.id AS event_id, e.name AS event_name, s.id AS session_id, s.name AS session_name, e.location_text, s.starts_at, s.ends_at,
         e.status, e.recurring, EXISTS (SELECT 1 FROM session_volunteers v JOIN users u USING (attendee_id)
                                        WHERE v.session_id = s.id AND u.id = $4) AS serving
       FROM event_sessions s JOIN events e ON e.id = s.event_id
       WHERE s.starts_at < $2 AND s.ends_at > $1 AND (e.status IN ('published', 'closed', 'archived') OR (e.status = 'draft' AND (
         $3 OR EXISTS (SELECT 1 FROM event_staff f WHERE f.event_id = e.id AND f.user_id = $4))))
       ORDER BY s.starts_at, lower(e.name), s.id`,
      [
        new Date(start),
        new Date(end),
        ctx.actor.permissions.has('event.read') && ctx.actor.permissions.has('event.all'),
        ctx.actor.id,
      ],
    );
  }

  async banner(code: string) {
    const [row] = await this.db.query<{ image: Buffer; type: string }>(
      'SELECT image, type FROM event_banners JOIN events e ON e.id = event_id WHERE event_code = $1',
      [code.toLowerCase()],
    );
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  setBanner(ctx: Ctx, id: string, base64: string | null) {
    const image = base64 && Buffer.from(base64, 'base64');
    // Told from the first bytes of the file, never from what the browser claims.
    const type = image && imageType(image);
    if (image && !type)
      throw new AppError('VALIDATION_FAILED', { title: 'Choose a JPEG, PNG or WebP picture.' });
    return this.db.tx(async (q) => {
      const [event] = await q<{ status: EventStatus }>(
        'SELECT status FROM events WHERE id = $1 AND NOT recurring FOR UPDATE',
        [id],
      );
      if (!event) throw new AppError('NOT_FOUND');
      if (event.status === 'cancelled' || event.status === 'archived')
        throw new AppError('INVALID_TRANSITION');
      if (image)
        await q(
          `INSERT INTO event_banners (event_id, image, type) VALUES ($1, $2, $3)
           ON CONFLICT (event_id) DO UPDATE SET image = $2, type = $3, updated_at = now()`,
          [id, image, type],
        );
      else await q('DELETE FROM event_banners WHERE event_id = $1', [id]);
      await audit(q, ctx, image ? 'event.banner_changed' : 'event.banner_removed', 'event', id);
    });
  }

  async get(ctx: Ctx, id: string): Promise<ChurchEvent> {
    const [event] = await this.db.query<ChurchEvent>(`${SELECT} WHERE e.id = $3`, [...this.scope(ctx), id]);
    if (!event || (event.status === 'draft' && !event.assigned)) throw new AppError('NOT_FOUND');
    return event;
  }

  /** Only some roles may move the check-in window away from what the event already has. */
  private checkinWindow(ctx: Ctx, body: Parsed<'saveEvent'>, current: { opens: number; closes: number }) {
    const opens = body.checkinOpensMinutesBefore ?? current.opens;
    const closes = body.checkinClosesMinutesAfter ?? current.closes;
    if (
      (opens !== current.opens || closes !== current.closes) &&
      !ctx.actor.permissions.has('event.checkin_window')
    )
      throw new AppError('FORBIDDEN');
    return [opens, closes];
  }

  create(ctx: Ctx, body: Parsed<'saveEvent'>) {
    const window = this.checkinWindow(ctx, body, { opens: DEFAULT_OPENS, closes: DEFAULT_CLOSES });
    return this.db.tx(async (q) => {
      body.capacity = await this.capacityFor(q, body);
      const id = uuidv7();
      const rows = await q(
        `INSERT INTO events (id, event_code, created_by, name, description, location_text, starts_at, ends_at, reg_opens_at, reg_closes_at, capacity,
           checkin_opens_minutes_before, checkin_closes_minutes_after, branch_id)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, id FROM branches
         WHERE is_active AND ($14::uuid IS NULL OR id = $14) ORDER BY created_at LIMIT 1 RETURNING id`,
        [id, this.newCode(), ctx.actor.id, ...this.fields(body), ...window, body.branchId ?? null],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await this.setLocation(q, id, body.locationId);
      await this.saveSessions(q, id, body.sessions);
      await q('INSERT INTO event_staff (event_id, user_id) VALUES ($1, $2)', [id, ctx.actor.id]);
      await audit(q, ctx, 'event.created', 'event', id, { after: body });
      return { id };
    });
  }

  private newCode() {
    return Array.from({ length: 7 }, () => '23456789abcdefghjkmnpqrstvwxyz'[randomInt(30)]).join('');
  }

  /** Makes the event's sessions match the list. The event row must be locked, so nobody is checking in meanwhile. */
  private async saveSessions(q: Query, eventId: string, sessions: Parsed<'saveEvent'>['sessions']) {
    const current = await q<{ id: string; used: boolean }>(
      `SELECT id, EXISTS (SELECT 1 FROM attendance_records WHERE session_id = s.id)
               OR EXISTS (SELECT 1 FROM check_in_requests WHERE session_id = s.id) AS used
       FROM event_sessions s WHERE event_id = $1`,
      [eventId],
    );
    if (sessions.some((s) => s.id && !current.some((c) => c.id === s.id))) throw new AppError('NOT_FOUND');
    const removed = current.filter((c) => !sessions.some((s) => s.id === c.id));
    if (removed.some((r) => r.used)) throw new AppError('SESSION_IN_USE');
    await q('DELETE FROM event_sessions WHERE id = ANY($1)', [removed.map((r) => r.id)]);
    for (const s of sessions)
      await q(
        `INSERT INTO event_sessions (id, event_id, name, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET name = $3, starts_at = $4, ends_at = $5`,
        [s.id ?? uuidv7(), eventId, s.name, s.startsAt, s.endsAt],
      );
  }

  createRecurring(ctx: Ctx, body: Parsed<'saveRecurringEvent'>) {
    return this.db.tx(async (q) => {
      const id = uuidv7();
      // The times are placeholders until planAhead sets them from the sessions.
      const rows = await q(
        `INSERT INTO events (id, event_code, created_by, name, description, location_text, starts_at, ends_at, recurring, status, branch_id)
         SELECT $1, $2, $3, $4, $5, $6, now(), now() + interval '1 hour', true, 'published', id FROM branches
         WHERE is_active AND ($7::uuid IS NULL OR id = $7) ORDER BY created_at LIMIT 1 RETURNING id`,
        [
          id,
          this.newCode(),
          ctx.actor.id,
          body.name,
          body.description,
          body.locationText,
          body.branchId ?? null,
        ],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await this.setLocation(q, id, body.locationId);
      await this.saveWeeklyTimes(q, id, body.weeklyTimes);
      await this.planAhead(q, id);
      await q('INSERT INTO event_staff (event_id, user_id) VALUES ($1, $2)', [id, ctx.actor.id]);
      await audit(q, ctx, 'event.created', 'event', id, { after: body });
      return { id };
    });
  }

  updateRecurring(ctx: Ctx, id: string, body: Parsed<'saveRecurringEvent'>) {
    return this.db.tx(async (q) => {
      const [before] = await q<{ status: EventStatus; version: number }>(
        `SELECT status, version, name, description, location_text, branch_id,
           (SELECT json_agg(w) FROM weekly_times w WHERE w.event_id = e.id) AS weekly_times
         FROM events e WHERE id = $1 AND recurring FOR UPDATE`,
        [id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      if (before.status !== 'published') throw new AppError('INVALID_TRANSITION');
      if (body.version !== before.version) throw new AppError('CONFLICT');
      await this.assertBranch(q, body.branchId);
      await q(
        `UPDATE events SET name = $2, description = $3, location_text = $4, branch_id = COALESCE($5, branch_id),
           version = version + 1, updated_at = now() WHERE id = $1`,
        [id, body.name, body.description, body.locationText, body.branchId ?? null],
      );
      await this.setLocation(q, id, body.locationId);
      await this.saveWeeklyTimes(q, id, body.weeklyTimes);
      await this.planAhead(q, id);
      await audit(q, ctx, 'event.updated', 'event', id, { before, after: body });
    });
  }

  /** Sessions that already started never change. Volunteers stay when only the name or clock time changes. */
  private async saveWeeklyTimes(
    q: Query,
    eventId: string,
    times: Parsed<'saveRecurringEvent'>['weeklyTimes'],
  ) {
    const current = await q<{ id: string }>('SELECT id FROM weekly_times WHERE event_id = $1', [eventId]);
    if (times.some((t) => t.id && !current.some((c) => c.id === t.id))) throw new AppError('NOT_FOUND');
    const removed = current.filter((c) => !times.some((t) => t.id === c.id));
    await q('DELETE FROM event_sessions WHERE weekly_time_id = ANY($1) AND starts_at > now()', [
      removed.map((r) => r.id),
    ]);
    await q('DELETE FROM weekly_times WHERE event_id = $1 AND id <> ALL($2)', [
      eventId,
      times.flatMap((t) => t.id ?? []),
    ]);
    for (const t of times)
      await q(
        `INSERT INTO weekly_times (id, event_id, name, weekday, start_time, end_time, repeats, first_date) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET name = $3, weekday = $4, start_time = $5, end_time = $6, repeats = $7, first_date = $8`,
        [
          t.id ?? uuidv7(),
          eventId,
          t.name,
          t.weekday,
          t.startTime,
          t.endTime,
          t.repeats,
          t.repeats === 'biweekly' ? t.firstDate : null,
        ],
      );
    // Dates that no longer fit the rule go. The ones that still do keep their volunteers and changes.
    await q(
      `DELETE FROM event_sessions s USING weekly_times w
       WHERE w.id = s.weekly_time_id AND w.event_id = $1 AND s.starts_at > now() AND NOT held_on(w, s.service_date)`,
      [eventId],
    );
    await q(
      `DELETE FROM service_changes c USING weekly_times w
       WHERE w.id = c.weekly_time_id AND w.event_id = $1 AND NOT held_on(w, c.service_date)
         AND NOT EXISTS (SELECT 1 FROM event_sessions s WHERE s.weekly_time_id = w.id AND s.service_date = c.service_date)`,
      [eventId],
    );
    await q(
      `UPDATE event_sessions s SET name = w.name FROM weekly_times w
       WHERE s.weekly_time_id = w.id AND w.event_id = $1 AND s.starts_at > now()`,
      [eventId],
    );
    await q(
      `UPDATE event_sessions s SET starts_at = (s.service_date + w.start_time) AT TIME ZONE e.timezone,
         ends_at = (s.service_date + w.end_time) AT TIME ZONE e.timezone
       FROM weekly_times w JOIN events e ON e.id = w.event_id
       WHERE s.weekly_time_id = w.id AND w.event_id = $1 AND s.starts_at > now()
         AND NOT EXISTS (SELECT 1 FROM service_changes c WHERE c.weekly_time_id = w.id AND c.service_date = s.service_date)`,
      [eventId],
    );
  }

  /** Changes one date and tells its volunteers. The rule, and every other date, stay as they are. */
  changeDate(ctx: Ctx, id: string, body: Parsed<'changeServiceDate'>) {
    return this.db.tx(async (q) => {
      const [event] = await q<{ status: EventStatus }>(
        'SELECT status FROM events WHERE id = $1 AND recurring FOR UPDATE',
        [id],
      );
      if (!event) throw new AppError('NOT_FOUND');
      if (event.status !== 'published') throw new AppError('INVALID_TRANSITION');
      const date = [body.weeklyTimeId, body.serviceDate];
      const [found] = await q<{
        sessionId: string | null;
        started: boolean;
        changed: boolean;
        usualStart: string;
        usualEnd: string;
        usualPassed: boolean;
      }>(
        `SELECT s.id AS session_id, COALESCE(s.starts_at <= now(), false) AS started, c.service_date IS NOT NULL AS changed,
           u.usual_start, u.usual_end, u.usual_start <= now() AS usual_passed
         FROM weekly_times w JOIN events e ON e.id = w.event_id
         CROSS JOIN LATERAL (SELECT ($2::date + w.start_time) AT TIME ZONE e.timezone AS usual_start,
           ($2::date + w.end_time) AT TIME ZONE e.timezone AS usual_end) u
         LEFT JOIN event_sessions s ON s.weekly_time_id = w.id AND s.service_date = $2
         LEFT JOIN service_changes c ON c.weekly_time_id = w.id AND c.service_date = $2
         WHERE w.id = $1 AND w.event_id = $3`,
        [...date, id],
      );
      if (!found || !(body.change === 'restore' ? found.changed : found.sessionId))
        throw new AppError('NOT_FOUND');
      if (found.started) throw new AppError('CONFLICT', { title: 'This service has already started.' });
      const { sessionId } = found;
      if (body.change === 'skip') {
        await this.tellVolunteers(q, ctx, sessionId!, 'cancelled');
        await q('DELETE FROM event_sessions WHERE id = $1', [sessionId]);
      } else {
        const [start, end] =
          body.change === 'move' ? [body.startsAt, body.endsAt] : [found.usualStart, found.usualEnd];
        if (body.change === 'move' && Date.parse(body.startsAt) <= Date.now())
          throw new AppError('VALIDATION_FAILED', {
            fields: { startsAt: 'Choose a time that is still to come.' },
          });
        if (body.change === 'restore' && found.usualPassed)
          throw new AppError('CONFLICT', { title: 'The usual time of this service has passed.' });
        if (sessionId) {
          await q('UPDATE event_sessions SET starts_at = $2, ends_at = $3 WHERE id = $1', [
            sessionId,
            start,
            end,
          ]);
          await this.tellVolunteers(q, ctx, sessionId, 'moved');
        }
      }
      if (body.change === 'restore')
        await q('DELETE FROM service_changes WHERE weekly_time_id = $1 AND service_date = $2', date);
      else
        await q(
          `INSERT INTO service_changes (weekly_time_id, service_date, starts_at, ends_at) VALUES ($1, $2, $3, $4)
           ON CONFLICT (weekly_time_id, service_date) DO UPDATE SET starts_at = $3, ends_at = $4`,
          [...date, ...(body.change === 'move' ? [body.startsAt, body.endsAt] : [null, null])],
        );
      await this.planAhead(q, id);
      await audit(q, ctx, 'event.service_date_changed', 'event', id, { after: body });
    });
  }

  /** The notice keeps the details itself, because a date without a service has no session left. */
  private tellVolunteers(q: Query, ctx: Ctx, sessionId: string, kind: 'cancelled' | 'moved') {
    return q(
      `INSERT INTO volunteer_notices (id, attendee_id, event_id, session_name, starts_at, kind, role)
       SELECT gen_random_uuid(), v.attendee_id, s.event_id, s.name, s.starts_at, $2, v.role
       FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
       WHERE s.id = $1 AND v.attendee_id IS DISTINCT FROM (SELECT attendee_id FROM users WHERE id = $3)`,
      [sessionId, kind, ctx.actor.id],
    );
  }

  /** A place with a set number of seats limits the event, also when no capacity was entered. */
  private async capacityFor(q: Query, { locationId, capacity }: Parsed<'saveEvent'>) {
    const [place] = locationId
      ? await q<{ seats: number | null }>('SELECT seats FROM locations WHERE id = $1', [locationId])
      : [];
    if (!place?.seats) return capacity;
    if (capacity && capacity > place.seats)
      throw new AppError('VALIDATION_FAILED', {
        fields: { capacity: `This location has ${place.seats} seats.` },
      });
    return capacity ?? place.seats;
  }

  private async setLocation(q: Query, eventId: string, locationId?: string | null) {
    if (!locationId) return q('UPDATE events SET location_id = NULL WHERE id = $1', [eventId]);
    const rows = await q(
      `UPDATE events e SET location_id = l.id, location_text = concat_ws(', ', l.name, l.address)
       FROM locations l WHERE e.id = $1 AND l.id = $2 AND (l.is_active OR e.location_id = l.id) RETURNING e.id`,
      [eventId, locationId],
    );
    if (!rows.length) throw new AppError('NOT_FOUND');
    return rows;
  }

  private async assertBranch(q: Query, branchId?: string) {
    if (!branchId) return;
    const branch = await q('SELECT 1 FROM branches WHERE id = $1', [branchId]);
    if (!branch.length) throw new AppError('NOT_FOUND');
  }

  private fields(b: Parsed<'saveEvent'>) {
    return [
      b.name,
      b.description,
      b.locationText,
      new Date(Math.min(...b.sessions.map((s) => Date.parse(s.startsAt)))),
      new Date(Math.max(...b.sessions.map((s) => Date.parse(s.endsAt)))),
      b.regOpensAt,
      b.regClosesAt,
      b.capacity,
    ];
  }

  update(ctx: Ctx, id: string, body: Parsed<'saveEvent'>) {
    return this.db.tx(async (q) => {
      const [before] = await q<{
        status: EventStatus;
        version: number;
        opens: number;
        closes: number;
        name: string;
        startsAt: Date;
        capacity: number | null;
      }>(
        `SELECT status, version, checkin_opens_minutes_before AS opens, checkin_closes_minutes_after AS closes, name, starts_at, capacity
         FROM events WHERE id = $1 AND NOT recurring FOR UPDATE`,
        [id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      if (before.status === 'cancelled' || before.status === 'archived')
        throw new AppError('INVALID_TRANSITION');
      if (body.version !== before.version) throw new AppError('CONFLICT');
      const window = this.checkinWindow(ctx, body, before);
      body.capacity = await this.capacityFor(q, body);
      const [{ count } = { count: 0 }] = await q<{ count: number }>(
        `SELECT count(*)::int FROM event_registrations WHERE event_id = $1 AND status = 'registered'`,
        [id],
      );
      // Staff can let people in past the limit, so only lowering the limit is refused.
      const lowered = body.capacity !== null && (before.capacity === null || body.capacity < before.capacity);
      if (lowered && body.capacity! < count) throw new AppError('CAPACITY_TOO_LOW');
      await this.assertBranch(q, body.branchId);
      await this.saveSessions(q, id, body.sessions);
      await q(
        `UPDATE events SET name = $2, description = $3, location_text = $4, starts_at = $5, ends_at = $6, reg_opens_at = $7, reg_closes_at = $8,
           capacity = $9, checkin_opens_minutes_before = $10, checkin_closes_minutes_after = $11, branch_id = COALESCE($12, branch_id),
           version = version + 1, updated_at = now() WHERE id = $1`,
        [id, ...this.fields(body), ...window, body.branchId ?? null],
      );
      await this.setLocation(q, id, body.locationId);
      await audit(q, ctx, 'event.updated', 'event', id, { before, after: body });
    });
  }

  act(ctx: Ctx, id: string, action: Parsed<'eventAction'>['action']) {
    const [from, to] = TRANSITIONS[action];
    return this.db.tx(async (q) => {
      const rows = await q(
        "UPDATE events SET status = $2, version = version + 1, updated_at = now() WHERE id = $1 AND status = ANY($3) AND (NOT recurring OR $2 = 'cancelled') RETURNING id",
        [id, to, from],
      );
      if (!rows.length) throw new AppError('INVALID_TRANSITION');
      await audit(q, ctx, `event.${action}`, 'event', id);
    });
  }

  staff(id: string) {
    return this.db.query<{ id: string; fullName: string }>(
      'SELECT u.id, u.full_name FROM event_staff s JOIN users u ON u.id = s.user_id WHERE s.event_id = $1 ORDER BY 2',
      [id],
    );
  }

  setStaff(ctx: Ctx, id: string, userIds: string[]) {
    return this.db.tx(async (q) => {
      const [event] = await q('SELECT id FROM events WHERE id = $1 FOR UPDATE', [id]);
      if (!event) throw new AppError('NOT_FOUND');
      await q('DELETE FROM event_staff WHERE event_id = $1', [id]);
      await q('INSERT INTO event_staff (event_id, user_id) SELECT $1, id FROM users WHERE id = ANY($2)', [
        id,
        userIds,
      ]);
      await audit(q, ctx, 'event.staff_changed', 'event', id, { after: { userIds } });
    });
  }
}
