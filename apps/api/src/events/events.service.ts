import { randomInt } from 'node:crypto';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type {
  Approvals,
  CalendarEntry,
  ChurchEvent,
  EventStatus,
  EventSummary,
  Parsed,
  ReportTemplate,
  ReportTemplateFile,
  EventReminders,
  EventTemplate,
} from '@church/api-contract';
import { notify } from '../lib/notify.js';
import { type EventPlace, eventAccess, limitedEvents } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { Db, PAGE_SIZE, type Query, toPage, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { imageType } from '../lib/image.js';
import { LIFE_STAGE, ownLifeStage } from '../lifestages/lifestages.service.js';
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

const WEEKLY_TIMES = `COALESCE((SELECT json_agg(json_build_object('id', w.id, 'name', w.name, 'weekday', w.weekday,
        'startTime', to_char(w.start_time, 'HH24:MI'), 'endTime', to_char(w.end_time, 'HH24:MI'), 'repeats', w.repeats, 'firstDate', w.first_date) ORDER BY w.weekday, w.start_time, w.id)
      FROM weekly_times w WHERE w.event_id = e.id), '[]') AS weekly_times`;
const REGISTERED = `(SELECT count(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'registered') AS registered_count`;
const BANNER = `(SELECT extract(epoch FROM updated_at)::text FROM event_banners WHERE event_id = e.id) AS banner_version`;
/** Events where a person serves, whatever place holds them. */
export const servesAt = (attendee: string) => `e.id IN (
  SELECT x.event_id FROM session_volunteers v JOIN event_sessions x ON x.id = v.session_id WHERE v.attendee_id = ${attendee})`;

const SELECT = `SELECT e.id, event_code, e.name, e.kind, e.approval, e.fee::float AS fee, description, location_text, location_id, starts_at, ends_at, timezone, reg_opens_at, reg_closes_at, capacity, status,
    e.branch_id, b.name AS branch_name, b.kind AS branch_kind, checkin_opens_minutes_before, checkin_closes_minutes_after, version,
    ${REGISTERED}, ${WEEKLY_TIMES}, ${BANNER}, ${LIFE_STAGE}, e.notice, ${iso('e.notice_at')} AS notice_at, recurring, e.template, e.registration, e.checkin, e.checkout, e.phone_checkin,
    (SELECT count(DISTINCT attendee_id)::int FROM attendance_records t WHERE t.event_id = e.id AND t.status = 'valid') AS checked_in_count,
    (SELECT count(DISTINCT v.attendee_id)::int FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
     WHERE s.event_id = e.id AND (NOT e.recurring OR s.ends_at > now())) AS volunteer_count,
    COALESCE((SELECT json_agg(json_build_object('id', s.id, 'name', s.name, 'startsAt', ${iso('s.starts_at')}, 'endsAt', ${iso('s.ends_at')},
        'checkedInCount', (SELECT count(*) FROM attendance_records t WHERE t.session_id = s.id AND t.status = 'valid'),
        'weeklyTimeId', s.weekly_time_id, 'serviceDate', s.service_date, 'locationId', s.location_id, 'capacity', s.capacity,
        'locationName', (SELECT l.name FROM locations l WHERE l.id = s.location_id), 'movedFrom', (SELECT ${iso('(c.service_date + w.start_time) AT TIME ZONE e.timezone')}
          FROM service_changes c JOIN weekly_times w ON w.id = c.weekly_time_id
          WHERE c.weekly_time_id = s.weekly_time_id AND c.service_date = s.service_date)) ORDER BY s.starts_at, s.id)
      FROM event_sessions s WHERE s.event_id = e.id AND (NOT e.recurring OR s.ends_at > now() - interval '30 days')), '[]') AS sessions,
    COALESCE((SELECT json_agg(json_build_object('weeklyTimeId', w.id, 'serviceDate', c.service_date, 'name', w.name,
        'startsAt', ${iso('(c.service_date + w.start_time) AT TIME ZONE e.timezone')}) ORDER BY c.service_date)
      FROM service_changes c JOIN weekly_times w ON w.id = c.weekly_time_id
      WHERE w.event_id = e.id AND c.starts_at IS NULL AND (c.service_date + w.start_time) AT TIME ZONE e.timezone > now()), '[]') AS skipped_dates,
    (SELECT full_name FROM users WHERE id = e.created_by) AS managed_by, ${servesAt('$2')} AS serving
  FROM events e JOIN branches b ON b.id = e.branch_id`;

/** A filter id from the address bar: anything else means no filter. */
const uuidOrNull = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);

@Injectable()
export class EventsService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private plannedOn = '';

  constructor(@Inject(Db) private readonly db: Db) {}

  onModuleInit() {
    const run = () =>
      void this.keepPlanned().catch((e) =>
        console.error(
          JSON.stringify({ level: 'error', event: 'plan_ahead_failed', name: e?.name, code: e?.code }),
        ),
      );
    run();
    this.timer = setInterval(run, 5 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Moves the next date of services on when one is over, and once a day plans further ahead, a few events at a time. */
  async keepPlanned() {
    await this.db.query(
      `UPDATE events e SET starts_at = s.next_start
       FROM events o CROSS JOIN LATERAL (SELECT min(starts_at) AS next_start FROM event_sessions WHERE event_id = o.id AND ends_at > now()) s
       WHERE o.id = e.id AND o.recurring AND o.status = 'published' AND o.starts_at < now() AND s.next_start > o.starts_at
         AND s.next_start < e.ends_at`,
    );
    const today = new Date().toISOString().slice(0, 10);
    if (this.plannedOn === today) return;
    for (let last: string | undefined = '00000000-0000-0000-0000-000000000000'; last;)
      last = await this.db.tx(async (q) => {
        // Always planned to 26 weeks, so an event that is skipped or not due today has weeks to spare.
        const due = await q<{ id: string }>(
          `SELECT id FROM events WHERE recurring AND status = 'published' AND ends_at < now() + interval '25 weeks' AND id > $1
           ORDER BY id LIMIT 50 FOR UPDATE SKIP LOCKED`,
          [last],
        );
        const ids = due.map((e) => e.id);
        if (ids.length) await this.planAhead(q, ids);
        return ids.at(-1);
      });
    this.plannedOn = today;
  }

  /** Adds the coming 26 weeks of sessions. The events must be locked, so this never works from weekly times that are being changed. */
  private async planAhead(q: Query, ids: string[]) {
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

  /** At the places where they may view events, and what is held for them: their own satellite's, everything above it, and where they serve. */
  async list(
    ctx: Ctx,
    filter: { when?: string; q?: string; cursor?: string; scope?: string; lifeStage?: string },
  ) {
    const { access, id, attendeeId } = ctx.actor;
    const past = filter.when === 'past';
    const manages = `((e.branch_id = ANY($1) AND (e.branch_id = ANY($2) OR e.id IN (SELECT event_id FROM event_staff WHERE user_id = $3)))
      OR ${limitedEvents('e', '$10')} OR (${limitedEvents('e', '$11')} AND e.id IN (SELECT event_id FROM event_staff WHERE user_id = $3)))`;
    const rows = await this.db.query<EventSummary>(
      `SELECT e.id, e.name, e.kind, e.approval, e.branch_id, b.name AS branch_name, b.kind AS branch_kind, e.location_text, e.starts_at, e.ends_at, e.recurring,
         e.status, e.capacity, e.assigned, ${REGISTERED}, ${BANNER}, ${WEEKLY_TIMES},
         (SELECT count(*)::int FROM event_sessions s WHERE s.event_id = e.id AND (NOT e.recurring OR s.ends_at > now())) AS session_count
       FROM (SELECT e.*, ${manages} AS assigned FROM events e
             WHERE (${manages} OR ($4 AND ((e.branch_id = ANY($1) AND e.status <> 'draft')
                 OR (e.status IN ('published', 'closed') AND (e.branch_id = ANY($5) OR ${servesAt('$6')})))))
               AND ${past ? 'NOT' : ''} (CASE WHEN e.recurring THEN e.status = 'published' ELSE e.ends_at > now() END)
               AND ($7 = '' OR position(lower($7) IN lower(e.name)) > 0)
               AND ($8::uuid IS NULL OR (e.starts_at, e.id) ${past ? '<' : '>'} (SELECT starts_at, id FROM events WHERE id = $8))
               AND ($9::uuid IS NULL OR e.life_stage_id = $9)
             ORDER BY e.starts_at ${past ? 'DESC' : ''}, e.id ${past ? 'DESC' : ''} LIMIT ${PAGE_SIZE + 1}) e
       JOIN branches b ON b.id = e.branch_id ORDER BY e.starts_at ${past ? 'DESC' : ''}, e.id ${past ? 'DESC' : ''}`,
      [
        access.units('event.read'),
        access.units('event.all'),
        id,
        filter.scope !== 'mine',
        access.around,
        attendeeId,
        filter.q?.trim().slice(0, 100) ?? '',
        /^[0-9a-f-]{36}$/i.test(filter.cursor ?? '') ? filter.cursor : null,
        uuidOrNull(filter.lifeStage),
        access.eventLimits('event.all'),
        access.eventLimits('event.read'),
      ],
    );
    return toPage(rows);
  }

  calendar(ctx: Ctx, from = '', to = '', lifeStage?: string) {
    const [start, end] = [Date.parse(from), Date.parse(to)];
    if (!(start < end) || end - start > 100 * 86_400_000) throw new AppError('VALIDATION_FAILED');
    const { access, id, attendeeId } = ctx.actor;
    return this.db.query<CalendarEntry>(
      `SELECT NULL::uuid AS glc_class_id, e.id AS event_id, e.name AS event_name, s.id AS session_id, s.name AS session_name, COALESCE(l.name, e.location_text) AS location_text, s.starts_at, s.ends_at,
         e.status, e.recurring, EXISTS (SELECT 1 FROM session_volunteers v WHERE v.session_id = s.id AND v.attendee_id = $5) AS serving
       FROM event_sessions s JOIN events e ON e.id = s.event_id LEFT JOIN locations l ON l.id = e.location_id
       WHERE s.starts_at < $2 AND s.ends_at > $1 AND ($9::uuid IS NULL OR e.life_stage_id = $9) AND (
           (e.status IN ('published', 'closed', 'archived') AND (e.branch_id = ANY($6) OR ${servesAt('$5')}
             OR e.id IN (SELECT event_id FROM event_registrations WHERE attendee_id = $5 AND status = 'registered')))
           OR (e.status = 'draft' AND ((e.branch_id = ANY($6) AND e.branch_id = ANY($7)
             AND (e.branch_id = ANY($3) OR e.id IN (SELECT event_id FROM event_staff WHERE user_id = $4)))
             OR ${limitedEvents('e', '$10')}
             OR (${limitedEvents('e', '$11')} AND e.id IN (SELECT event_id FROM event_staff WHERE user_id = $4)))))
       UNION ALL
       SELECT c.id, NULL, c.name, s.id, s.topic, COALESCE(c.location_text, l.name), s.starts_at, s.ends_at, 'published', false, false
       FROM glc_sessions s JOIN glc_classes c ON c.id = s.class_id LEFT JOIN locations l ON l.id = c.location_id
       WHERE s.starts_at < $2 AND s.ends_at > $1 AND c.status <> 'cancelled' AND $9::uuid IS NULL AND (c.branch_id = ANY($8) OR c.teacher_id = $5
         OR EXISTS (SELECT 1 FROM glc_enrollments n WHERE n.class_id = c.id AND n.attendee_id = $5 AND n.status <> 'dropped'))
       ORDER BY starts_at, event_name, session_id`,
      [
        new Date(start),
        new Date(end),
        access.units('event.all'),
        id,
        attendeeId,
        access.around,
        access.units('event.read'),
        access.units('glc.manage'),
        uuidOrNull(lifeStage),
        access.eventLimits('event.all'),
        access.eventLimits('event.read'),
      ],
    );
  }

  async banner(code: string) {
    const [row] = await this.db.query<{ image: Buffer; type: string }>(
      `SELECT image, type FROM event_banners JOIN events e ON e.id = event_id
       WHERE event_code = $1 AND e.status <> 'draft' AND e.registration`,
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

  /** Staff for the event see everything; anyone else only if they or their child is registered. */
  private async reminderAccess(ctx: Ctx, eventId: string) {
    const at = await eventAccess(this.db.query, ctx.actor, eventId);
    if (!at) throw new AppError('NOT_FOUND');
    const canEdit = at.may.has('event.manage');
    const mine = await this.db.query<EventReminders['mine'][number]>(
      `SELECT a.first_name || ' ' || a.last_name AS name, r.assignment, r.payment
       FROM event_registrations r JOIN attendees a ON a.id = r.attendee_id
       WHERE r.event_id = $1 AND r.status = 'registered' AND $2::uuid IS NOT NULL
         AND (a.id = $2 OR a.guardian_attendee_id = $2)
       ORDER BY a.id = $2 DESC, a.first_name`,
      [eventId, ctx.actor.attendeeId],
    );
    if (!canEdit && !mine.length) throw new AppError('NOT_FOUND');
    return { canEdit, mine };
  }

  async reminders(ctx: Ctx, eventId: string): Promise<EventReminders> {
    const { canEdit, mine } = await this.reminderAccess(ctx, eventId);
    const reminders = await this.db.query<EventReminders['reminders'][number]>(
      `SELECT id, title, body, image IS NOT NULL AS has_photo, public, created_at FROM event_reminders
       WHERE event_id = $1 ORDER BY created_at`,
      [eventId],
    );
    return { reminders, mine, canEdit };
  }

  async reminderPhoto(ctx: Ctx, eventId: string, id: string) {
    await this.reminderAccess(ctx, eventId);
    const [row] = await this.db.query<{ image: Buffer; type: string }>(
      'SELECT image, type FROM event_reminders WHERE id = $1 AND event_id = $2 AND image IS NOT NULL',
      [id, eventId],
    );
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  /** Sections marked public, for anyone with the event's link. */
  async publicGuide(code: string) {
    const [event] = await this.db.query<{
      id: string;
      name: string;
      startsAt: string;
      locationText: string | null;
    }>(
      `SELECT id, name, starts_at, location_text FROM events WHERE event_code = $1 AND status IN ('published', 'closed')`,
      [code.toLowerCase()],
    );
    if (!event) throw new AppError('NOT_FOUND');
    const reminders = await this.db.query<EventReminders['reminders'][number]>(
      `SELECT id, title, body, image IS NOT NULL AS has_photo, public, created_at FROM event_reminders
       WHERE event_id = $1 AND public ORDER BY created_at`,
      [event.id],
    );
    return { name: event.name, startsAt: event.startsAt, locationText: event.locationText, reminders };
  }

  async publicGuidePhoto(code: string, id: string) {
    const [row] = await this.db.query<{ image: Buffer; type: string }>(
      `SELECT r.image, r.type FROM event_reminders r JOIN events e ON e.id = r.event_id
       WHERE e.event_code = $1 AND r.id = $2 AND r.public AND r.image IS NOT NULL AND e.status IN ('published', 'closed')`,
      [code.toLowerCase(), id],
    );
    if (!row) throw new AppError('NOT_FOUND');
    return row;
  }

  async addReminder(ctx: Ctx, eventId: string, body: Parsed<'reminder'>) {
    const image = body.image ? Buffer.from(body.image, 'base64') : null;
    const type = image && imageType(image);
    if (image && !type)
      throw new AppError('VALIDATION_FAILED', { title: 'Choose a JPEG, PNG or WebP picture.' });
    const id = uuidv7();
    await this.db.tx(async (q) => {
      const rows = await q('SELECT 1 FROM events WHERE id = $1', [eventId]);
      if (!rows.length) throw new AppError('NOT_FOUND');
      await q(
        `INSERT INTO event_reminders (id, event_id, title, body, image, type, public, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, eventId, body.title, body.body, image, type, body.public, ctx.actor.id],
      );
      await audit(q, ctx, 'event.reminder_added', 'event', eventId, { after: { title: body.title } });
    });
    return { id };
  }

  async deleteReminder(ctx: Ctx, eventId: string, id: string) {
    await this.db.tx(async (q) => {
      const rows = await q('DELETE FROM event_reminders WHERE id = $1 AND event_id = $2 RETURNING id', [
        id,
        eventId,
      ]);
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'event.reminder_removed', 'event', eventId);
    });
  }

  async get(ctx: Ctx, id: string): Promise<ChurchEvent> {
    const { access, attendeeId } = ctx.actor;
    const at = await eventAccess(this.db.query, ctx.actor, id);
    const [row] = await this.db.query<ChurchEvent & { serving: boolean }>(`${SELECT} WHERE e.id = $1`, [
      id,
      attendeeId,
    ]);
    if (!at || !row) throw new AppError('NOT_FOUND');
    const { serving, ...event } = row;
    const reads = access.can('event.read', event.branchId);
    const invited =
      (event.status === 'published' || event.status === 'closed') &&
      (serving || access.around.includes(event.branchId));
    if (!at.may.has('event.read') && !(event.status !== 'draft' && (reads || invited)))
      throw new AppError('NOT_FOUND');
    // Also for bringing people of their own satellite to an event of the hub or the church.
    if (!event.recurring && access.canUnder('registration.manage', event.branchId))
      at.may.add('registration.manage');
    return {
      ...event,
      assigned: at.manages,
      may: [...at.may],
      managedBy: reads || at.manages ? event.managedBy : null,
    };
  }

  /** Only some roles may move the check-in window away from what the event already has. */
  private checkinWindow(
    ctx: Ctx,
    body: Parsed<'saveEvent'>,
    branchId: string,
    current: { opens: number; closes: number },
  ) {
    const opens = body.checkinOpensMinutesBefore ?? current.opens;
    const closes = body.checkinClosesMinutesAfter ?? current.closes;
    if (
      (opens !== current.opens || closes !== current.closes) &&
      !ctx.actor.access.can('event.checkin_window', branchId) &&
      ctx.actor.access.eventLimitAt('event.checkin_window', branchId) === undefined
    )
      throw new AppError('FORBIDDEN');
    return [opens, closes];
  }

  create(ctx: Ctx, body: Parsed<'saveEvent'>) {
    const branchId = body.branchId ?? ctx.actor.homeBranchId;
    this.assertPlace(ctx, branchId);
    const window = this.checkinWindow(ctx, body, branchId, { opens: DEFAULT_OPENS, closes: DEFAULT_CLOSES });
    return this.db.tx(async (q) => {
      body.capacity = this.capacityFor(body, await this.seats(q, ctx, branchId, body.locationId));
      const id = uuidv7();
      const rows = await q(
        `INSERT INTO events (id, event_code, created_by, name, description, location_text, starts_at, ends_at, reg_opens_at, reg_closes_at, capacity,
           checkin_opens_minutes_before, checkin_closes_minutes_after, branch_id)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, id FROM branches
         WHERE is_active AND id = $14 RETURNING id`,
        [id, this.newCode(), ctx.actor.id, ...this.fields(body), ...window, branchId],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      if (body.kind) await q('UPDATE events SET kind = $2 WHERE id = $1', [id, body.kind]);
      if (body.fee !== undefined) await q('UPDATE events SET fee = $2 WHERE id = $1', [id, body.fee]);
      await this.setStageAndNotice(q, ctx, id, branchId, body, true);
      if (body.copyFrom) await this.copyExtras(q, ctx, body.copyFrom, id);
      await this.setLocation(q, id, body.locationId);
      await this.saveSessions(q, ctx, id, body.sessions);
      await q('INSERT INTO event_staff (event_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        id,
        ctx.actor.id,
      ]);
      await this.keepInLimit(q, ctx, id);
      await audit(q, ctx, 'event.created', 'event', id, { after: body });
      return { id };
    });
  }

  /**
   * Only the group's leader proposes; it stays a draft, without registration, so it is never public.
   * Someone who manages events or D-groups at the group's satellite approves it, then the members are invited.
   */
  proposeDgroupEvent(ctx: Ctx, dgroupId: string, body: Parsed<'dgroupEvent'>) {
    return this.db.tx(async (q) => {
      const [group] = await q<{ branchId: string; name: string; leaderAttendeeId: string | null }>(
        'SELECT branch_id, name, leader_attendee_id FROM dgroups WHERE id = $1',
        [dgroupId],
      );
      if (!group) throw new AppError('NOT_FOUND');
      if (group.leaderAttendeeId !== ctx.actor.attendeeId) throw new AppError('FORBIDDEN');
      const id = uuidv7();
      await q(
        `INSERT INTO events (id, event_code, created_by, name, description, location_text, starts_at, ends_at, reg_opens_at, reg_closes_at,
           branch_id, status, registration, checkin, kind, dgroup_id, approval)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), $8, $9, 'draft', false, false, 'dgroup', $10, 'pending')`,
        [
          id,
          this.newCode(),
          ctx.actor.id,
          body.name,
          body.description,
          body.locationText,
          body.startsAt,
          body.endsAt,
          group.branchId,
          dgroupId,
        ],
      );
      if (body.locationId) {
        // The room has to be at their satellite or above it, like any event there.
        const [room] = await q(
          `SELECT 1 FROM locations WHERE id = $1 AND (branch_id IS NULL OR branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = $2))`,
          [body.locationId, group.branchId],
        );
        if (!room) throw new AppError('NOT_FOUND');
        await this.setLocation(q, id, body.locationId);
      }
      await q('INSERT INTO event_sessions (id, event_id, starts_at, ends_at) VALUES ($1, $2, $3, $4)', [
        uuidv7(),
        id,
        body.startsAt,
        body.endsAt,
      ]);
      await q('INSERT INTO event_staff (event_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        id,
        ctx.actor.id,
      ]);
      await audit(q, ctx, 'event.proposed', 'event', id, { after: { dgroupId, ...body } });
      return { id };
    });
  }

  async approvals(ctx: Ctx): Promise<Approvals> {
    const { access } = ctx.actor;
    const [events, volunteers] = await Promise.all([
      this.db.query<Approvals['events'][number]>(
        `SELECT e.id, e.name, e.starts_at, e.ends_at, e.location_text, g.name AS dgroup_name, u.full_name AS proposed_by
         FROM events e LEFT JOIN dgroups g ON g.id = e.dgroup_id LEFT JOIN users u ON u.id = e.created_by
         WHERE e.approval = 'pending' AND e.branch_id = ANY($1) AND e.ends_at > now() ORDER BY e.starts_at LIMIT 200`,
        [access.units('event.manage', 'dgroup.manage')],
      ),
      this.db.query<Approvals['volunteers'][number]>(
        `SELECT e.id AS event_id, e.name AS event_name, count(*)::int AS waiting
         FROM volunteer_requests r JOIN events e ON e.id = r.event_id JOIN event_sessions s ON s.id = r.session_id
         WHERE r.status = 'pending' AND s.ends_at > now() AND e.status IN ('published', 'closed')
           AND (e.branch_id = ANY($1) OR e.id IN (SELECT event_id FROM event_staff WHERE user_id = $2))
         GROUP BY e.id, e.name ORDER BY min(s.starts_at) LIMIT 200`,
        [access.units('volunteer.manage'), ctx.actor.id],
      ),
    ]);
    return { events, volunteers };
  }

  decideEvent(ctx: Ctx, id: string, body: Parsed<'decideEvent'>) {
    return this.db.tx(async (q) => {
      const [event] = await q<{
        branchId: string;
        name: string;
        dgroupId: string | null;
        createdBy: string;
        startsAt: Date;
      }>(
        `SELECT branch_id, name, dgroup_id, created_by, starts_at FROM events WHERE id = $1 AND approval = 'pending' FOR UPDATE`,
        [id],
      );
      if (!event) throw new AppError('NOT_FOUND');
      const { access } = ctx.actor;
      if (!access.can('event.manage', event.branchId) && !access.can('dgroup.manage', event.branchId))
        throw new AppError('NOT_FOUND');
      await q(
        `UPDATE events SET approval = $2, status = $3, version = version + 1, updated_at = now() WHERE id = $1`,
        [id, body.approve ? 'approved' : 'declined', body.approve ? 'published' : 'cancelled'],
      );
      const when = event.startsAt.toLocaleString('en-PH', {
        timeZone: 'Asia/Manila',
        dateStyle: 'medium',
        timeStyle: 'short',
      });
      const [leader] = await q<{ attendeeId: string }>('SELECT attendee_id FROM users WHERE id = $1', [
        event.createdBy,
      ]);
      if (leader?.attendeeId)
        await notify(
          q,
          leader.attendeeId,
          body.approve ? `${event.name} is approved` : `${event.name} was not approved`,
          body.note ??
            (body.approve ? `Your group is invited for ${when}.` : 'Talk with whoever looks after D-groups.'),
          '/dgroups',
        );
      if (body.approve && event.dgroupId) {
        const members = await q<{ attendeeId: string }>(
          'SELECT attendee_id FROM dgroup_members WHERE dgroup_id = $1 AND attendee_id <> $2',
          [event.dgroupId, leader?.attendeeId ?? null],
        );
        for (const m of members)
          await notify(
            q,
            m.attendeeId,
            `You are invited: ${event.name}`,
            `With your D-group, ${when}.`,
            '/dgroups',
          );
      }
      await audit(q, ctx, body.approve ? 'event.approved' : 'event.declined', 'event', id, { after: body });
    });
  }

  /** Templates where they export reports, and from the places above: a church-wide form is used by every satellite. */
  reportTemplates(ctx: Ctx): Promise<ReportTemplate[]> {
    return this.db.query<ReportTemplate>(
      `SELECT t.id, t.name, t.file_name, b.name AS branch_name, t.branch_id = ANY($1) AS can_delete
       FROM report_templates t JOIN branches b ON b.id = t.branch_id
       WHERE t.branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = ANY($1))
       ORDER BY lower(t.name), t.id`,
      [ctx.actor.access.units('report.export')],
    );
  }

  async reportTemplateFile(ctx: Ctx, id: string): Promise<ReportTemplateFile> {
    const [row] = await this.db.query<{ fileName: string; content: Buffer }>(
      `SELECT file_name, content FROM report_templates
       WHERE id = $1 AND branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = ANY($2))`,
      [id, ctx.actor.access.units('report.export')],
    );
    if (!row) throw new AppError('NOT_FOUND');
    return { fileName: row.fileName, content: row.content.toString('base64') };
  }

  async uploadReportTemplate(ctx: Ctx, body: Parsed<'uploadReportTemplate'>) {
    const branchId = body.branchId ?? ctx.actor.homeBranchId;
    if (!ctx.actor.access.can('report.export', branchId)) throw new AppError('FORBIDDEN');
    const content = Buffer.from(body.content, 'base64');
    // Word and Excel files are zip files, which start with PK.
    if (content.subarray(0, 2).toString() !== 'PK')
      throw new AppError('VALIDATION_FAILED', { fields: { content: 'That is not a Word or Excel file.' } });
    const id = uuidv7();
    await this.db.tx(async (q) => {
      await q(
        'INSERT INTO report_templates (id, branch_id, name, file_name, content, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, branchId, body.name, body.fileName, content, ctx.actor.id],
      );
      await audit(q, ctx, 'report_template.created', 'report_template', id, {
        after: { name: body.name, fileName: body.fileName },
      });
    });
    return { id };
  }

  async deleteReportTemplate(ctx: Ctx, id: string) {
    await this.db.tx(async (q) => {
      const rows = await q(
        'DELETE FROM report_templates WHERE id = $1 AND branch_id = ANY($2) RETURNING id',
        [id, ctx.actor.access.units('report.export')],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'report_template.deleted', 'report_template', id, {});
    });
  }

  private newCode() {
    return Array.from({ length: 7 }, () => '23456789abcdefghjkmnpqrstvwxyz'[randomInt(30)]).join('');
  }

  /** Makes the event's sessions match the list. The event row must be locked, so nobody is checking in meanwhile. */
  private async saveSessions(q: Query, ctx: Ctx, eventId: string, sessions: Parsed<'saveEvent'>['sessions']) {
    const current = await q<{ id: string; startsAt: Date; told: boolean; used: boolean }>(
      `SELECT id, starts_at, starts_at > now() AND EXISTS (SELECT 1 FROM events WHERE id = $1 AND status <> 'draft') AS told,
              EXISTS (SELECT 1 FROM attendance_records WHERE session_id = s.id)
                OR EXISTS (SELECT 1 FROM check_in_requests WHERE session_id = s.id)
                OR EXISTS (SELECT 1 FROM kid_checkins WHERE session_id = s.id) AS used
       FROM event_sessions s WHERE event_id = $1`,
      [eventId],
    );
    if (sessions.some((s) => s.id && !current.some((c) => c.id === s.id))) throw new AppError('NOT_FOUND');
    const removed = current.filter((c) => !sessions.some((s) => s.id === c.id));
    if (removed.some((r) => r.used)) throw new AppError('SESSION_IN_USE');
    for (const r of removed) if (r.told) await this.tellVolunteers(q, ctx, r.id, 'cancelled');
    await q('DELETE FROM event_sessions WHERE id = ANY($1)', [removed.map((r) => r.id)]);
    // A room of its own has to be a listed room in use, or the one it already has.
    const rooms = [...new Set(sessions.map((s) => s.locationId).filter((l): l is string => !!l))];
    if (rooms.length) {
      const [{ found }] = await q<{ found: number }>(
        `SELECT count(*)::int AS found FROM locations l WHERE l.id = ANY($1)
           AND (l.is_active OR EXISTS (SELECT 1 FROM event_sessions s WHERE s.event_id = $2 AND s.location_id = l.id))`,
        [rooms, eventId],
      );
      if (found !== rooms.length) throw new AppError('NOT_FOUND');
    }
    for (const s of sessions)
      await q(
        `INSERT INTO event_sessions (id, event_id, name, starts_at, ends_at, location_id, capacity) VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (id) DO UPDATE SET name = $3, starts_at = $4, ends_at = $5, location_id = $6, capacity = $7`,
        [s.id ?? uuidv7(), eventId, s.name, s.startsAt, s.endsAt, s.locationId ?? null, s.capacity ?? null],
      );
    for (const c of current) {
      const kept = sessions.find((s) => s.id === c.id);
      if (kept && c.told && Date.parse(kept.startsAt) !== c.startsAt.getTime())
        await this.tellVolunteers(q, ctx, c.id, 'moved');
    }
  }

  /** Omitted means unchanged. A new event without one takes the life stage of a ministry its maker heads. */
  /** Roles needed for the whole event and the banner photo, from an event the copier can see. */
  private async copyExtras(q: Query, ctx: Ctx, from: string, id: string) {
    const at = await eventAccess(q, ctx.actor, from);
    if (!at || (!at.may.has('event.read') && !ctx.actor.access.can('event.read', at.branchId))) return;
    await q(
      `INSERT INTO volunteer_needs (event_id, role, needed)
       SELECT $2, role, needed FROM volunteer_needs WHERE event_id = $1 AND session_id IS NULL ON CONFLICT DO NOTHING`,
      [from, id],
    );
    await q(
      `INSERT INTO event_banners (event_id, image, type) SELECT $2, image, type FROM event_banners WHERE event_id = $1`,
      [from, id],
    );
    // Reminders come along, and at the same place the people who run it; registrations, check-ins and who serves on which date stay behind.
    await q(
      `INSERT INTO event_reminders (id, event_id, title, body, image, type, public, created_by)
       SELECT gen_random_uuid(), $2, title, body, image, type, public, $3 FROM event_reminders WHERE event_id = $1 ORDER BY created_at`,
      [from, id, ctx.actor.id],
    );
    await q(
      `INSERT INTO event_staff (event_id, user_id) SELECT $2, s.user_id FROM event_staff s JOIN users u ON u.id = s.user_id
       WHERE s.event_id = $1 AND u.status = 'active'
         AND (SELECT branch_id FROM events WHERE id = $1) = (SELECT branch_id FROM events WHERE id = $2) ON CONFLICT DO NOTHING`,
      [from, id],
    );
    // Its own teams, with their people; a satellite's teams are there already.
    for (const { id: team } of await q<{ id: string }>('SELECT id FROM volunteer_teams WHERE event_id = $1', [
      from,
    ])) {
      const copy = uuidv7();
      await q(
        'INSERT INTO volunteer_teams (id, event_id, name, created_by) SELECT $2, $3, name, $4 FROM volunteer_teams WHERE id = $1',
        [team, copy, id, ctx.actor.id],
      );
      await q(
        `INSERT INTO volunteer_team_members (team_id, attendee_id, role) SELECT $2, m.attendee_id, m.role
         FROM volunteer_team_members m JOIN attendees a ON a.id = m.attendee_id AND a.status = 'active' WHERE m.team_id = $1`,
        [team, copy],
      );
    }
  }

  private async setStageAndNotice(
    q: Query,
    ctx: Ctx,
    id: string,
    branchId: string,
    body: { lifeStageId?: string | null; notice?: string | null },
    created: boolean,
  ) {
    let stage = body.lifeStageId;
    if (stage === undefined && created) stage = await ownLifeStage(q, ctx.actor.attendeeId, branchId);
    if (stage !== undefined) {
      if (stage && !(await q('SELECT 1 FROM life_stages WHERE id = $1', [stage])).length)
        throw new AppError('VALIDATION_FAILED', {
          fields: { lifeStageId: 'Choose a life stage from the list.' },
        });
      await q('UPDATE events SET life_stage_id = $2 WHERE id = $1', [id, stage]);
    }
    if (body.notice !== undefined)
      await q(
        `UPDATE events SET notice = $2, notice_at = CASE WHEN $2::text IS NULL THEN NULL WHEN notice IS DISTINCT FROM $2 THEN now() ELSE notice_at END
         WHERE id = $1`,
        [id, body.notice || null],
      );
  }

  createRecurring(ctx: Ctx, body: Parsed<'saveRecurringEvent'>) {
    const branchId = body.branchId ?? ctx.actor.homeBranchId;
    this.assertPlace(ctx, branchId);
    return this.db.tx(async (q) => {
      await this.seats(q, ctx, branchId, body.locationId);
      const id = uuidv7();
      // The times are placeholders until planAhead sets them from the sessions.
      const rows = await q(
        `INSERT INTO events (id, event_code, created_by, name, description, location_text, starts_at, ends_at, recurring, status, branch_id, registration, checkin)
         SELECT $1, $2, $3, $4, $5, $6, now(), now() + interval '1 hour', true, 'published', id, false, false FROM branches
         WHERE is_active AND id = $7 RETURNING id`,
        [id, this.newCode(), ctx.actor.id, body.name, body.description, body.locationText, branchId],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await this.setStageAndNotice(q, ctx, id, branchId, body, true);
      if (body.copyFrom) await this.copyExtras(q, ctx, body.copyFrom, id);
      await this.setLocation(q, id, body.locationId);
      await this.saveWeeklyTimes(q, ctx, id, body.weeklyTimes);
      await this.planAhead(q, [id]);
      await q('INSERT INTO event_staff (event_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
        id,
        ctx.actor.id,
      ]);
      await this.keepInLimit(q, ctx, id);
      await audit(q, ctx, 'event.created', 'event', id, { after: body });
      return { id };
    });
  }

  updateRecurring(ctx: Ctx, id: string, body: Parsed<'saveRecurringEvent'>) {
    return this.db.tx(async (q) => {
      const [before] = await q<{
        status: EventStatus;
        version: number;
        branchId: string;
        locationId: string | null;
      }>(
        `SELECT status, version, name, description, location_text, location_id, branch_id,
           (SELECT json_agg(w) FROM weekly_times w WHERE w.event_id = e.id) AS weekly_times
         FROM events e WHERE id = $1 AND recurring FOR UPDATE`,
        [id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      if (before.status !== 'published') throw new AppError('INVALID_TRANSITION');
      if (body.version !== before.version) throw new AppError('CONFLICT');
      const branchId = body.branchId ?? before.branchId;
      if (branchId !== before.branchId) this.assertPlace(ctx, branchId);
      await this.seats(q, ctx, branchId, body.locationId, before.locationId);
      await q(
        `UPDATE events SET name = $2, description = $3, location_text = $4, branch_id = $5,
           version = version + 1, updated_at = now() WHERE id = $1`,
        [id, body.name, body.description, body.locationText, branchId],
      );
      await this.setStageAndNotice(q, ctx, id, branchId, body, false);
      await this.setLocation(q, id, body.locationId);
      await this.saveWeeklyTimes(q, ctx, id, body.weeklyTimes);
      await this.planAhead(q, [id]);
      await this.keepInLimit(q, ctx, id);
      await audit(q, ctx, 'event.updated', 'event', id, { before, after: body });
    });
  }

  /** Sessions that already started never change. Volunteers stay when only the name or clock time changes. */
  private async saveWeeklyTimes(
    q: Query,
    ctx: Ctx,
    eventId: string,
    times: Parsed<'saveRecurringEvent'>['weeklyTimes'],
  ) {
    const current = await q<{ id: string }>('SELECT id FROM weekly_times WHERE event_id = $1', [eventId]);
    if (times.some((t) => t.id && !current.some((c) => c.id === t.id))) throw new AppError('NOT_FOUND');
    const removed = current.filter((c) => !times.some((t) => t.id === c.id));
    if (removed.length) {
      const droppingRemoved = await q<{ id: string }>(
        `SELECT s.id FROM event_sessions s
         WHERE s.weekly_time_id = ANY($1) AND s.starts_at > now()
           AND NOT EXISTS (SELECT 1 FROM attendance_records WHERE session_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM check_in_requests WHERE session_id = s.id)
           AND NOT EXISTS (SELECT 1 FROM kid_checkins WHERE session_id = s.id)`,
        [removed.map((r) => r.id)],
      );
      for (const d of droppingRemoved) await this.tellVolunteers(q, ctx, d.id, 'cancelled');
      if (droppingRemoved.length)
        await q('DELETE FROM event_sessions WHERE id = ANY($1)', [droppingRemoved.map((d) => d.id)]);
    }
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
    // Dates that no longer fit the rule go (unless someone has already checked in early).
    const dropping = await q<{ id: string }>(
      `SELECT s.id FROM event_sessions s JOIN weekly_times w ON w.id = s.weekly_time_id
       WHERE w.event_id = $1 AND s.starts_at > now() AND NOT held_on(w, s.service_date)
         AND NOT EXISTS (SELECT 1 FROM attendance_records WHERE session_id = s.id)
         AND NOT EXISTS (SELECT 1 FROM check_in_requests WHERE session_id = s.id)
         AND NOT EXISTS (SELECT 1 FROM kid_checkins WHERE session_id = s.id)`,
      [eventId],
    );
    for (const d of dropping) await this.tellVolunteers(q, ctx, d.id, 'cancelled');
    if (dropping.length)
      await q('DELETE FROM event_sessions WHERE id = ANY($1)', [dropping.map((d) => d.id)]);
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
        const used = await q(
          `SELECT 1 FROM attendance_records WHERE session_id = $1
           UNION ALL SELECT 1 FROM check_in_requests WHERE session_id = $1
           UNION ALL SELECT 1 FROM kid_checkins WHERE session_id = $1 LIMIT 1`,
          [sessionId],
        );
        if (used.length) throw new AppError('SESSION_IN_USE');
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
      await this.planAhead(q, [id]);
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

  /**
   * Someone who makes events only through a limit keeps each event inside it: it takes their life stage (a ministry
   * head's: their ministry's, or none), and their location when it has none. Another location is refused.
   */
  private async keepInLimit(q: Query, ctx: Ctx, id: string) {
    const [event] = await q<EventPlace>(
      'SELECT branch_id, life_stage_id, location_id FROM events WHERE id = $1',
      [id],
    );
    const limit = event && ctx.actor.access.eventLimitAt('event.manage', event.branchId);
    // Already inside one of their limits (someone heading ministries of two life stages): leave it there.
    if (!limit || ctx.actor.access.atEvent(event!).has('event.manage')) return;
    if (limit.locationId && event!.locationId && event!.locationId !== limit.locationId)
      throw new AppError('VALIDATION_FAILED', {
        fields: { locationId: 'You may only make events at your own location.' },
      });
    if (limit.locationId && !event!.locationId) await this.setLocation(q, id, limit.locationId);
    if (limit.lifeStageId)
      await q('UPDATE events SET life_stage_id = $2 WHERE id = $1', [id, limit.lifeStageId]);
  }

  private assertPlace(ctx: Ctx, branchId: string) {
    if (ctx.actor.access.eventLimitAt('event.manage', branchId) === undefined)
      throw new AppError('VALIDATION_FAILED', {
        fields: { branchId: 'Choose a place where you may make events.' },
      });
  }

  /**
   * How many seats a location has. It belongs to the event's place or one above it, or to a place where they also make
   * events. The one the event already has can stay.
   */
  private async seats(
    q: Query,
    { actor: { access } }: Ctx,
    branchId: string,
    locationId?: string | null,
    current?: string | null,
  ) {
    if (!locationId) return null;
    const [place] = await q<{ seats: number | null; branchId: string }>(
      'SELECT seats, branch_id FROM locations WHERE id = $1',
      [locationId],
    );
    const allowed =
      place &&
      (locationId === current ||
        access.isUnder(branchId, place.branchId) ||
        access.can('event.manage', place.branchId) ||
        access.eventLimitAt('event.manage', place.branchId)?.locationId === locationId);
    if (!allowed) throw new AppError('NOT_FOUND');
    return place.seats;
  }

  /** A place with a set number of seats limits the event, also when no capacity was entered. */
  private capacityFor({ capacity }: Parsed<'saveEvent'>, seats: number | null) {
    if (!seats) return capacity;
    if (capacity && capacity > seats)
      throw new AppError('VALIDATION_FAILED', { fields: { capacity: `This location has ${seats} seats.` } });
    return capacity ?? seats;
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
        branchId: string;
        locationId: string | null;
      }>(
        `SELECT status, version, checkin_opens_minutes_before AS opens, checkin_closes_minutes_after AS closes, name, starts_at, capacity,
           branch_id, location_id
         FROM events WHERE id = $1 AND NOT recurring FOR UPDATE`,
        [id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      if (before.status === 'cancelled' || before.status === 'archived')
        throw new AppError('INVALID_TRANSITION');
      if (body.version !== before.version) throw new AppError('CONFLICT');
      const branchId = body.branchId ?? before.branchId;
      if (branchId !== before.branchId) this.assertPlace(ctx, branchId);
      const window = this.checkinWindow(ctx, body, before.branchId, before);
      const seats = await this.seats(q, ctx, branchId, body.locationId, before.locationId);
      body.capacity = this.capacityFor(body, seats);
      const [{ count } = { count: 0 }] = await q<{ count: number }>(
        `SELECT count(*)::int FROM event_registrations WHERE event_id = $1 AND status = 'registered'`,
        [id],
      );
      // Staff can let people in past the limit, so only lowering the limit is refused.
      const lowered = body.capacity !== null && (before.capacity === null || body.capacity < before.capacity);
      if (lowered && body.capacity! < count) throw new AppError('CAPACITY_TOO_LOW');
      await this.saveSessions(q, ctx, id, body.sessions);
      await q(
        `UPDATE events SET name = $2, description = $3, location_text = $4, starts_at = $5, ends_at = $6, reg_opens_at = $7, reg_closes_at = $8,
           capacity = $9, checkin_opens_minutes_before = $10, checkin_closes_minutes_after = $11, branch_id = $12,
           version = version + 1, updated_at = now() WHERE id = $1`,
        [id, ...this.fields(body), ...window, branchId],
      );
      await this.setLocation(q, id, body.locationId);
      if (body.kind) await q('UPDATE events SET kind = $2 WHERE id = $1', [id, body.kind]);
      if (body.fee !== undefined) await q('UPDATE events SET fee = $2 WHERE id = $1', [id, body.fee]);
      await this.setStageAndNotice(q, ctx, id, branchId, body, false);
      await this.keepInLimit(q, ctx, id);
      await audit(q, ctx, 'event.updated', 'event', id, { before, after: body });
    });
  }

  setTemplate(ctx: Ctx, id: string, template: boolean) {
    return this.db.tx(async (q) => {
      const rows = await q('UPDATE events SET template = $2 WHERE id = $1 RETURNING id', [id, template]);
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, template ? 'event.template_kept' : 'event.template_dropped', 'event', id);
    });
  }

  /** Templates at places where they may make events, and their own anywhere. D-group events are never offered. */
  templates(ctx: Ctx) {
    return this.db.query<EventTemplate>(
      `SELECT e.id, e.name, e.kind, e.recurring, b.name AS branch_name,
         (SELECT count(*)::int FROM event_sessions s WHERE s.event_id = e.id) AS session_count
       FROM events e JOIN branches b ON b.id = e.branch_id
       WHERE e.template AND e.kind <> 'dgroup' AND (e.branch_id = ANY($1) OR e.created_by = $2)
       ORDER BY lower(b.name), lower(e.name) LIMIT 200`,
      [ctx.actor.access.units('event.manage'), ctx.actor.id],
    );
  }

  act(ctx: Ctx, id: string, action: Parsed<'eventAction'>['action']) {
    const [from, to] = TRANSITIONS[action];
    return this.db.tx(async (q) => {
      const [before] = await q<{ status: EventStatus }>(
        'SELECT status FROM events WHERE id = $1 FOR UPDATE',
        [id],
      );
      const rows = await q(
        "UPDATE events SET status = $2, version = version + 1, updated_at = now() WHERE id = $1 AND status = ANY($3) AND (NOT recurring OR $2 = 'cancelled') RETURNING id",
        [id, to, from],
      );
      if (!rows.length) throw new AppError('INVALID_TRANSITION');
      // One notice each, about the first date they would have served.
      if (action === 'cancel' && before?.status !== 'draft')
        await q(
          `INSERT INTO volunteer_notices (id, attendee_id, event_id, session_name, starts_at, kind, role)
           SELECT DISTINCT ON (v.attendee_id) gen_random_uuid(), v.attendee_id, s.event_id, s.name, s.starts_at, 'cancelled', v.role
           FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
           WHERE s.event_id = $1 AND s.starts_at > now() AND v.attendee_id <> $2 ORDER BY v.attendee_id, s.starts_at`,
          [id, ctx.actor.attendeeId],
        );
      await audit(q, ctx, `event.${action}`, 'event', id);
    });
  }
}
