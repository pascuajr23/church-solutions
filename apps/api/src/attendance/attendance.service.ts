import { createHmac } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { CONFIG, type Config } from '../lib/config.js';
import { safeEqual } from '../lib/crypto.js';
import type {
  CheckOutResult,
  IssuedId,
  SelfCheckInNew,
  GroupCheckInResult,
  GroupCheckInSession,
  AttendanceRecord,
  CheckInMatch,
  CheckInRequest,
  CheckInResult,
  EventStatus,
  Parsed,
  SessionHeadcount,
} from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { eventAccess } from '../lib/access.js';
import { allowed } from '../lib/approval.js';
import { assertRoomOpen, careOf } from '../lib/kids.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { IN_WINDOW } from '../lib/window.js';
import { rateLimit } from '../lib/rate-limit.js';
import { RegistrationsService } from '../events/registrations.service.js';
import type { Ctx } from '../lib/route.js';

interface NewRecord {
  sessionId: string;
  registrationId: string | null;
  method: AttendanceRecord['method'];
  userId: string;
  at?: Date;
  station?: string;
  reason?: string;
  key?: string;
}

@Injectable()
export class AttendanceService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
    @Inject(RegistrationsService) private readonly registrations: RegistrationsService,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  /** The door's code for today: it changes at midnight, so a photo of it stops working the next day. */
  phoneCode(eventId: string, day = new Date()) {
    const date = day.toLocaleDateString('sv-SE', { timeZone: 'Asia/Manila' });
    return createHmac('sha256', this.config.appSecret)
      .update(`phone:${eventId}:${date}`)
      .digest('base64url')
      .slice(0, 16);
  }

  async phoneLink(eventId: string) {
    const [on] = await this.db.query('SELECT 1 FROM events WHERE id = $1 AND phone_checkin', [eventId]);
    if (!on) throw new AppError('NOT_FOUND');
    return { path: `/here/${eventId}?c=${this.phoneCode(eventId)}` };
  }

  /** Someone signed in scans the door's QR code: they are checked in as themselves. */
  async byPhone(ctx: Ctx, eventId: string, code: string): Promise<CheckInResult> {
    rateLimit('phone-checkin', ctx.actor.id, 15);
    if (!ctx.actor.attendeeId) throw new AppError('ACCOUNT_NOT_LINKED');
    const [on] = await this.db.query('SELECT 1 FROM events WHERE id = $1 AND phone_checkin', [eventId]);
    if (!on || !safeEqual(code, this.phoneCode(eventId))) throw new AppError('NOT_FOUND');
    return this.checkIn(ctx, eventId, {
      method: 'qr',
      attendeeId: ctx.actor.attendeeId,
      stationLabel: 'Own phone',
    });
  }

  /** FOR SHARE: many stations can check in at once, but not while the event is being cancelled. */
  private async openSession(q: Query, eventId: string, sessionId: string | undefined, ignoreWindow: boolean) {
    const [event] = await q<{ status: EventStatus; checkin: boolean; registration: boolean }>(
      'SELECT status, checkin, registration FROM events WHERE id = $1 FOR SHARE',
      [eventId],
    );
    if (!event) throw new AppError('NOT_FOUND');
    if (event.status === 'cancelled') throw new AppError('EVENT_CANCELLED');
    if (!event.checkin || (event.status !== 'published' && event.status !== 'closed'))
      throw new AppError('CHECKIN_NOT_OPEN');
    if (sessionId) {
      const [session] = await q<{ id: string; inWindow: boolean }>(
        `SELECT s.id, ${IN_WINDOW} AS in_window
         FROM event_sessions s JOIN events e ON e.id = s.event_id
         WHERE s.event_id = $1 AND s.id = $2`,
        [eventId, sessionId],
      );
      if (!session) throw new AppError('NOT_FOUND');
      if (!session.inWindow && !ignoreWindow) throw new AppError('CHECKIN_NOT_OPEN');
      return { sessionId: session.id, needsRegistration: event.registration };
    }
    const open = await q<{ id: string }>(
      `SELECT s.id
       FROM event_sessions s JOIN events e ON e.id = s.event_id
       WHERE s.event_id = $1 AND (${ignoreWindow ? 'true' : IN_WINDOW}) LIMIT 2`,
      [eventId],
    );
    if (open.length > 1) throw new AppError('SESSION_REQUIRED');
    if (open.length === 1) return { sessionId: open[0]!.id, needsRegistration: event.registration };
    const [anySession, another] = await q<{ id: string }>(
      'SELECT id FROM event_sessions WHERE event_id = $1 LIMIT 2',
      [eventId],
    );
    if (!anySession) throw new AppError('NOT_FOUND');
    if (another) throw new AppError('SESSION_REQUIRED');
    throw new AppError('CHECKIN_NOT_OPEN');
  }

  /** For greeting whoever was just scanned: what they serve as here, and sessions of a recurring event attended in a row. */
  private async greeting(q: Query, eventId: string, sessionId: string, attendeeId: string) {
    const [row] = await q<{ volunteerRole: string | null; streak: number }>(
      `SELECT (SELECT role FROM session_volunteers WHERE session_id = $2 AND attendee_id = $3 AND answer = 'accepted') AS volunteer_role,
         -- Everything after the last session they missed, ending with this one.
         (SELECT count(*)::int FROM event_sessions s
          JOIN events e ON e.id = s.event_id JOIN event_sessions cur ON cur.id = $2
          WHERE e.recurring AND s.event_id = $1 AND s.starts_at <= cur.starts_at
            AND s.starts_at > COALESCE((SELECT max(m.starts_at) FROM event_sessions m
              WHERE m.event_id = $1 AND m.starts_at < cur.starts_at AND NOT EXISTS (
                SELECT 1 FROM attendance_records r WHERE r.session_id = m.id AND r.attendee_id = $3 AND r.status = 'valid')),
              '-infinity')) AS streak`,
      [eventId, sessionId, attendeeId],
    );
    return { volunteerRole: row?.volunteerRole ?? null, streak: row?.streak ?? 0 };
  }

  private async person(q: Query, id: string) {
    const [row] = await q<{ displayName: string }>(
      `SELECT first_name || ' ' || last_name AS display_name FROM attendees WHERE id = $1 AND status = 'active'`,
      [id],
    );
    if (!row) throw new AppError('ID_NOT_FOUND');
    return row.displayName;
  }

  /** The partial unique index decides races between stations; the loser gets the winner's record back. */
  private async insert(q: Query, eventId: string, attendeeId: string, r: NewRecord) {
    const id = uuidv7();
    // A session with a limit of its own, such as a breakout room, takes one at a time; an approved override may go past it.
    const [limit] = await q<{ capacity: number | null }>(
      'SELECT capacity FROM event_sessions WHERE id = $1',
      [r.sessionId],
    );
    if (limit?.capacity && !r.reason) {
      await q('SELECT 1 FROM event_sessions WHERE id = $1 FOR UPDATE', [r.sessionId]);
      const [{ taken, mine }] = await q<{ taken: number; mine: boolean }>(
        `SELECT count(*)::int AS taken, bool_or(attendee_id = $2) AS mine FROM attendance_records
         WHERE session_id = $1 AND status = 'valid'`,
        [r.sessionId, attendeeId],
      );
      if (!mine && taken >= limit.capacity)
        throw new AppError('EVENT_FULL', {
          title: `This session is full: all ${limit.capacity} places are taken.`,
        });
    }
    const [created] = await q<{ checkedInAt: Date }>(
      `INSERT INTO attendance_records (id, event_id, attendee_id, event_registration_id, method, checked_in_by, checked_in_at, station_label, override_reason, idempotency_key, session_id)
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, now()), $8, $9, $10, $11)
       ON CONFLICT (session_id, attendee_id) WHERE status = 'valid' DO NOTHING RETURNING checked_in_at`,
      [
        id,
        eventId,
        attendeeId,
        r.registrationId,
        r.method,
        r.userId,
        r.at ?? null,
        r.station || null,
        r.reason ?? null,
        r.key ?? null,
        r.sessionId,
      ],
    );
    if (created) return { id, checkedInAt: created.checkedInAt, repeated: false };
    const [first] = await q<{ id: string; checkedInAt: Date; idempotencyKey: string | null }>(
      `SELECT id, checked_in_at, idempotency_key FROM attendance_records WHERE session_id = $1 AND attendee_id = $2 AND status = 'valid'`,
      [r.sessionId, attendeeId],
    );
    if (!first) throw new AppError('CONFLICT');
    return {
      id: first.id,
      checkedInAt: first.checkedInAt,
      repeated: !r.key || first.idempotencyKey !== r.key,
    };
  }

  private async outAt(q: Query, eventId: string, attendeeId: string, sessionId?: string) {
    const [r] = await q<{ checkedOutAt: string | null }>(
      `SELECT checked_out_at FROM attendance_records
       WHERE event_id = $1 AND attendee_id = $2 AND status = 'valid' AND ($3::uuid IS NULL OR session_id = $3)
       ORDER BY checked_in_at DESC LIMIT 1`,
      [eventId, attendeeId, sessionId ?? null],
    );
    return r?.checkedOutAt ?? undefined;
  }

  /** A first-timer signing themselves up at a self check-in station, then checked in at once. */
  async selfNew(ctx: Ctx, eventId: string, body: Parsed<'selfCheckInNew'>): Promise<SelfCheckInNew> {
    const issued = await this.db.tx(async (q) => {
      const [event] = await q<{ branchId: string; registration: boolean }>(
        `SELECT branch_id, registration FROM events WHERE id = $1 AND status <> 'draft'`,
        [eventId],
      );
      if (!event) throw new AppError('NOT_FOUND');
      // Only while check-in is open: nobody is left with a record but not checked in.
      await this.openSession(q, eventId, body.sessionId, false);
      const [satellite] = await q<{ id: string }>(
        `SELECT id FROM branches WHERE id = $1 AND kind = 'satellite' AND is_active`,
        [body.branchId ?? event.branchId],
      );
      if (!satellite)
        throw new AppError('VALIDATION_FAILED', { fields: { branchId: 'Choose your satellite' } });
      await this.attendees.lockPerson(q, body);
      const matches = await this.attendees.findMatches(q, body);
      const samePerson = matches.some((m) => m.samePerson);
      // As online: says nothing about who it is. Someone already known scans their card instead.
      if (matches.length && (samePerson || !body.notMe)) {
        rateLimit('candidates', ctx.ip, 60, 600);
        throw new AppError('DUPLICATE_ATTENDEE_CANDIDATES', { canCreate: !samePerson });
      }
      const created: IssuedId = await this.attendees.insert(q, body, {
        userId: ctx.actor.id,
        branchId: satellite.id,
      });
      if (event.registration) {
        // They are at the door: a full or closed sign-up does not turn them away.
        this.registrations.assertOpen(await this.registrations.lockEvent(q, { id: eventId }), true);
        await this.registrations.insert(q, eventId, created.id, 'self', null);
      }
      await audit(q, ctx, 'attendee.self_checked_in_new', 'attendee', created.id);
      return created;
    });
    // Checked in as a station does for someone it knows: this device just made their record.
    const done = await this.checkIn(
      ctx,
      eventId,
      { method: 'manual', attendeeId: issued.id, sessionId: body.sessionId },
      undefined,
      true,
    );
    return { ...done, issued };
  }

  /** Someone leaving, scanned a second time; or back again. Their attendance still counts either way. */
  checkOut(ctx: Ctx, eventId: string, attendeeId: string, body: Parsed<'checkOut'>): Promise<CheckOutResult> {
    return this.db.tx(async (q) => {
      // A child still in a room leaves only with an adult allowed to take them, never this way.
      if (await this.inRoom(q, eventId, attendeeId)) throw new AppError('NOT_A_PICKUP');
      const [r] = await q<{ id: string; checkedOutAt: Date | null }>(
        `UPDATE attendance_records SET checked_out_at = CASE WHEN $3 THEN NULL ELSE COALESCE(checked_out_at, now()) END,
           checked_out_by = CASE WHEN $3 THEN NULL ELSE COALESCE(checked_out_by, $4) END
         WHERE id = (SELECT id FROM attendance_records WHERE event_id = $1 AND attendee_id = $2 AND status = 'valid'
                     ORDER BY checked_in_at DESC LIMIT 1)
         RETURNING id, checked_out_at`,
        [eventId, attendeeId, body.back, ctx.actor.id],
      );
      if (!r) throw new AppError('NOT_FOUND');
      await audit(
        q,
        ctx,
        body.back ? 'attendance.back_in' : 'attendance.checked_out',
        'attendance',
        r.id,
        {},
      );
      return {
        displayName: await this.person(q, attendeeId),
        checkedOutAt: r.checkedOutAt?.toISOString() ?? null,
      };
    });
  }

  /** byLeader: a D-group leader checking in their own members, which their own route already allows; or a self check-in station checking in the first-timer it just signed up. */
  checkIn(
    ctx: Ctx,
    eventId: string,
    body: Parsed<'checkIn'>,
    key?: string,
    byLeader = false,
  ): Promise<CheckInResult> {
    return this.db.tx(async (q) => {
      const may =
        body.overrideReason || body.method === 'manual'
          ? (await eventAccess(q, ctx.actor, eventId))?.may
          : undefined;
      // Admitting past a rule needs the right, or a ministry head's card scanned here to allow it once.
      const overrideApproved = body.overrideReason
        ? await allowed(q, may, eventId, 'attendance.override', body.approvedBy)
        : null;
      // Picked by name, not scanned: only staff trusted to check in without a card (even when also overriding).
      const byNameApproved =
        body.method === 'manual' && !byLeader
          ? await allowed(q, may, eventId, 'checkin.by_name', body.approvedBy)
          : null;
      const approved = overrideApproved ?? byNameApproved;
      const { sessionId, needsRegistration } = await this.openSession(
        q,
        eventId,
        body.sessionId,
        !!body.overrideReason,
      );
      const attendeeId = body.attendeeId ?? (await this.attendees.resolve(q, body.credential ?? '')).id;
      const displayName = await this.person(q, attendeeId);
      const [registration] = await q<{ id: string }>(
        `SELECT id FROM event_registrations WHERE event_id = $1 AND attendee_id = $2 AND status = 'registered' FOR UPDATE`,
        [eventId, attendeeId],
      );
      // Assigned volunteers serve without registering; their scan confirms they came.
      const [serving] =
        registration || !needsRegistration
          ? []
          : await q(
              `SELECT 1 FROM session_volunteers WHERE session_id = $1 AND attendee_id = $2 AND answer = 'accepted'`,
              [sessionId, attendeeId],
            );
      // Without registration, whoever comes is checked in.
      const admits = !!registration || !needsRegistration || !!serving;
      if (!admits && !body.overrideReason) {
        const [admitted] = await q<{ checkedInAt: string }>(
          `SELECT checked_in_at FROM attendance_records WHERE session_id = $1 AND attendee_id = $2 AND status = 'valid'`,
          [sessionId, attendeeId],
        );
        if (admitted)
          throw new AppError('DUPLICATE_CHECKIN', {
            displayName,
            checkedInAt: admitted.checkedInAt,
            checkedOutAt: await this.outAt(q, eventId, attendeeId, sessionId),
            attendeeId,
            inRoom: await this.inRoom(q, eventId, attendeeId),
            ...(await this.greeting(q, eventId, sessionId, attendeeId)),
          });
        throw new AppError('NOT_REGISTERED', { displayName, attendeeId });
      }
      const record = await this.insert(q, eventId, attendeeId, {
        sessionId,
        registrationId: registration?.id ?? null,
        method: admits ? (body.method === 'manual' ? 'manual_search' : body.method) : 'staff_override',
        userId: ctx.actor.id,
        station: body.stationLabel,
        reason: body.overrideReason,
        key: key?.slice(0, 100),
      });
      const checkedInAt = record.checkedInAt.toISOString();
      if (record.repeated)
        throw new AppError('DUPLICATE_CHECKIN', {
          displayName,
          checkedInAt,
          checkedOutAt: await this.outAt(q, eventId, attendeeId, sessionId),
          attendeeId,
          inRoom: await this.inRoom(q, eventId, attendeeId),
          ...(await this.greeting(q, eventId, sessionId, attendeeId)),
        });
      // At an event with check-out, a child checked in here can only leave with an adult allowed to take them.
      if (body.stationLabel) await assertRoomOpen(q, eventId, body.stationLabel, attendeeId);
      const kid = await q(
        `INSERT INTO kid_checkins (id, event_id, session_id, child_id, room, dropped_by, dropped_staff)
         SELECT $1, e.id, $3, a.id, COALESCE($5, 'Check-in'), COALESCE($6, a.guardian_attendee_id, a.id), $7
         FROM events e, attendees a WHERE e.id = $2 AND e.checkout AND a.id = $4
           AND a.birth_date > current_date - interval '18 years'
           AND NOT EXISTS (SELECT 1 FROM kid_checkins k WHERE k.event_id = e.id AND k.child_id = a.id AND k.picked_at IS NULL)
         RETURNING id`,
        [
          uuidv7(),
          eventId,
          sessionId,
          attendeeId,
          body.stationLabel || null,
          ctx.actor.attendeeId ?? null,
          ctx.actor.id,
        ],
      );
      if (body.overrideReason)
        await audit(q, ctx, 'attendance.override', 'attendance', record.id, {
          reason: body.overrideReason,
          after: approved && { approvedBy: approved.userId, approver: approved.name },
        });
      else if (approved)
        await audit(q, ctx, 'attendance.by_name_allowed', 'attendance', record.id, {
          after: { approvedBy: approved.userId, approver: approved.name },
        });
      return {
        status: 'CHECKED_IN',
        attendanceId: record.id,
        displayName,
        checkedInAt,
        ...(await this.greeting(q, eventId, sessionId, attendeeId)),
        // Kids staff see what they must know about a child as they go in.
        ...(kid.length && (await eventAccess(q, ctx.actor, eventId))?.may.has('nxtgen.checkin')
          ? { care: await careOf(q, attendeeId) }
          : {}),
      };
    });
  }

  /** Only the group's own leader, for the group's own members. */
  private async ledGroup(q: Query, ctx: Ctx, dgroupId: string) {
    const [group] = await q<{ branchId: string; leaderAttendeeId: string | null }>(
      'SELECT branch_id, leader_attendee_id FROM dgroups WHERE id = $1',
      [dgroupId],
    );
    if (!group) throw new AppError('NOT_FOUND');
    if (!ctx.actor.attendeeId || group.leaderAttendeeId !== ctx.actor.attendeeId)
      throw new AppError('FORBIDDEN');
    return group;
  }

  /** Events at the group's satellite or above it whose check-in is open right now. */
  async groupSessions(ctx: Ctx, dgroupId: string): Promise<GroupCheckInSession[]> {
    return this.db.tx(async (q) => {
      const group = await this.ledGroup(q, ctx, dgroupId);
      return q<GroupCheckInSession>(
        `SELECT s.id AS session_id, e.id AS event_id, e.name AS event_name, s.name AS session_name, s.starts_at, s.ends_at,
           ARRAY(SELECT t.attendee_id FROM attendance_records t JOIN dgroup_members m ON m.attendee_id = t.attendee_id AND m.dgroup_id = $2
                 WHERE t.session_id = s.id AND t.status = 'valid') AS checked_in
         FROM event_sessions s JOIN events e ON e.id = s.event_id
         WHERE e.checkin AND e.status IN ('published', 'closed')
           AND e.branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = $1)
           AND ${IN_WINDOW}
         ORDER BY s.starts_at LIMIT 20`,
        [group.branchId, dgroupId],
      );
    });
  }

  /**
   * For members without a phone or an ID card: their leader checks them in, and registers them first when the event asks for it.
   * shortcut: registration here skips the capacity check, since they are already in the room; add it if events start filling up.
   */
  async groupCheckIn(ctx: Ctx, dgroupId: string, body: Parsed<'groupCheckIn'>): Promise<GroupCheckInResult> {
    return this.db.tx(async (q) => {
      const group = await this.ledGroup(q, ctx, dgroupId);
      const uniqueIds = [...new Set(body.attendeeIds)];
      const members = await q<{ attendeeId: string }>(
        'SELECT attendee_id FROM dgroup_members WHERE dgroup_id = $1 AND attendee_id = ANY($2)',
        [dgroupId, uniqueIds],
      );
      if (members.length !== uniqueIds.length) throw new AppError('NOT_FOUND');
      const [session] = await q<{ eventId: string }>(
        `SELECT e.id AS event_id FROM event_sessions s JOIN events e ON e.id = s.event_id
         WHERE s.id = $1
           AND e.branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = $2)
           AND (e.dgroup_id IS NULL OR e.dgroup_id = $3)`,
        [body.sessionId, group.branchId, dgroupId],
      );
      if (!session) throw new AppError('NOT_FOUND');
      const { sessionId, needsRegistration } = await this.openSession(
        q,
        session.eventId,
        body.sessionId,
        false,
      );
      let checkedIn = 0;
      let already = 0;
      for (const attendeeId of uniqueIds) {
        if (needsRegistration)
          await q(
            `INSERT INTO event_registrations (id, event_id, attendee_id, channel, registered_by)
             SELECT $1, $2, $3, 'assisted', $4 WHERE NOT EXISTS (
               SELECT 1 FROM event_registrations WHERE event_id = $2 AND attendee_id = $3 AND status = 'registered')`,
            [uuidv7(), session.eventId, attendeeId, ctx.actor.id],
          );
        const [registration] = await q<{ id: string }>(
          `SELECT id FROM event_registrations WHERE event_id = $1 AND attendee_id = $2 AND status = 'registered'`,
          [session.eventId, attendeeId],
        );
        const record = await this.insert(q, session.eventId, attendeeId, {
          sessionId,
          registrationId: registration?.id ?? null,
          method: 'manual_search',
          userId: ctx.actor.id,
          station: 'D-group leader',
        });
        if (record.repeated) {
          already++;
          continue;
        }
        await q(
          `INSERT INTO kid_checkins (id, event_id, session_id, child_id, room, dropped_by, dropped_staff)
           SELECT $1, e.id, $3, a.id, 'D-group leader', COALESCE($5, a.guardian_attendee_id, a.id), $6
           FROM events e, attendees a WHERE e.id = $2 AND e.checkout AND a.id = $4
             AND a.birth_date > current_date - interval '18 years'
             AND NOT EXISTS (SELECT 1 FROM kid_checkins k WHERE k.event_id = e.id AND k.child_id = a.id AND k.picked_at IS NULL)`,
          [uuidv7(), session.eventId, sessionId, attendeeId, ctx.actor.attendeeId ?? null, ctx.actor.id],
        );
        checkedIn++;
      }
      return { checkedIn, already };
    });
  }

  private async inRoom(q: Query, eventId: string, attendeeId: string) {
    const rows = await q(
      'SELECT 1 FROM kid_checkins WHERE event_id = $1 AND child_id = $2 AND picked_at IS NULL',
      [eventId, attendeeId],
    );
    return rows.length > 0;
  }

  async search(eventId: string, term = '', sessionId = ''): Promise<CheckInMatch[]> {
    if (term.trim().length < 2) return [];
    return this.db.query<CheckInMatch>(
      `SELECT a.id AS attendee_id, a.first_name || ' ' || a.last_name AS display_name, right(a.church_id, 7) AS id_ending,
         (SELECT min(checked_in_at) FROM attendance_records t WHERE t.event_id = $1 AND t.attendee_id = a.id AND t.status = 'valid'
            AND ($3::uuid IS NULL OR t.session_id = $3)) AS checked_in_at
       FROM (
         SELECT a.* FROM event_registrations r JOIN attendees a ON a.id = r.attendee_id
         WHERE r.event_id = $1 AND r.status = 'registered' AND position(lower($2) IN lower(a.first_name || ' ' || a.last_name)) > 0
         UNION
         -- Without registration, anyone may come. The name index serves this one.
         -- People of the event's place and the places under it, as for who may come.
         SELECT a.* FROM attendees a JOIN events e ON e.id = $1 AND NOT e.registration
         JOIN branch_tree t ON t.ancestor_id = e.branch_id AND t.descendant_id = a.branch_id
         WHERE a.status = 'active'
           AND (a.first_name || ' ' || a.last_name) ILIKE '%' || $4 || '%'
       ) a
       ORDER BY 2 LIMIT 20`,
      [
        eventId,
        term.trim(),
        /^[0-9a-f-]{36}$/i.test(sessionId) ? sessionId : null,
        term.trim().replace(/[\\%_]/g, (c) => '\\' + c),
      ],
    );
  }

  request(ctx: Ctx, eventId: string, body: Parsed<'checkInRequest'>) {
    return this.db.tx(async (q) => {
      const { sessionId } = await this.openSession(q, eventId, body.sessionId, false);
      const displayName = await this.person(q, body.attendeeId);
      const [present] = await q<{ checkedInAt: string }>(
        `SELECT checked_in_at FROM attendance_records WHERE session_id = $1 AND attendee_id = $2 AND status = 'valid'`,
        [sessionId, body.attendeeId],
      );
      if (present) throw new AppError('DUPLICATE_CHECKIN', { displayName, checkedInAt: present.checkedInAt });
      const id = uuidv7();
      await q(
        'INSERT INTO check_in_requests (id, event_id, attendee_id, reason, requested_by, session_id) VALUES ($1, $2, $3, $4, $5, $6)',
        [id, eventId, body.attendeeId, body.reason, ctx.actor.id, sessionId],
      );
      return { id };
    });
  }

  requests(eventId: string) {
    return this.db.query<CheckInRequest>(
      `SELECT c.id, c.session_id, c.attendee_id, a.first_name || ' ' || a.last_name AS display_name, c.reason, u.full_name AS requested_by, c.requested_at, c.status, d.full_name AS decided_by
       FROM check_in_requests c JOIN attendees a ON a.id = c.attendee_id JOIN users u ON u.id = c.requested_by LEFT JOIN users d ON d.id = c.decided_by
       WHERE c.event_id = $1 ORDER BY (c.status = 'pending') DESC, c.id DESC LIMIT 200`,
      [eventId],
    );
  }

  decide(ctx: Ctx, eventId: string, id: string, approve: boolean) {
    return this.db.tx(async (q) => {
      const [event] = await q<{ status: EventStatus }>('SELECT status FROM events WHERE id = $1 FOR SHARE', [
        eventId,
      ]);
      if (event?.status === 'cancelled') throw new AppError('EVENT_CANCELLED');
      const [request] = await q<{
        sessionId: string;
        attendeeId: string;
        reason: string;
        requestedBy: string;
        requestedAt: Date;
        status: string;
      }>(
        'SELECT session_id, attendee_id, reason, requested_by, requested_at, status FROM check_in_requests WHERE id = $1 AND event_id = $2 FOR UPDATE',
        [id, eventId],
      );
      if (!request) throw new AppError('NOT_FOUND');
      if (request.status !== 'pending') throw new AppError('ALREADY_DECIDED');
      await q('UPDATE check_in_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1', [
        id,
        approve ? 'approved' : 'rejected',
        ctx.actor.id,
      ]);
      // Counted from when the person arrived, not from when someone had time to approve.
      // If they were registered and checked in while this waited, that earlier record simply stands.
      if (approve)
        await this.insert(q, eventId, request.attendeeId, {
          sessionId: request.sessionId,
          registrationId: null,
          method: 'staff_override',
          userId: request.requestedBy,
          at: request.requestedAt,
          reason: request.reason,
        });
      await audit(q, ctx, approve ? 'attendance.approved' : 'attendance.declined', 'check_in_request', id, {
        reason: request.reason,
      });
    });
  }

  list(eventId: string) {
    return this.db.query<AttendanceRecord>(
      `SELECT t.id, t.session_id, t.attendee_id, a.church_id, a.first_name, a.last_name, t.checked_in_at, t.method, t.station_label, u.full_name AS checked_in_by,
         t.override_reason, t.status, t.void_reason, v.full_name AS voided_by, t.voided_at
       FROM attendance_records t JOIN attendees a ON a.id = t.attendee_id
       LEFT JOIN users u ON u.id = t.checked_in_by LEFT JOIN users v ON v.id = t.voided_by
       WHERE t.event_id = $1 ORDER BY t.checked_in_at DESC LIMIT 5000`,
      [eventId],
    );
  }

  headcounts(eventId: string) {
    return this.db.query<SessionHeadcount>(
      `SELECT h.session_id, h.male, h.female, h.first_timers_male, h.first_timers_female, h.new_believers, h.notes,
         u.full_name AS recorded_by, h.updated_at
       FROM session_headcounts h LEFT JOIN users u ON u.id = h.recorded_by
       WHERE h.event_id = $1 ORDER BY h.updated_at DESC`,
      [eventId],
    );
  }

  /** For an event that does not check people in: one date's head count, written or corrected by hand. */
  saveHeadcount(ctx: Ctx, eventId: string, sessionId: string, body: Parsed<'headcount'>) {
    return this.db.tx(async (q) => {
      const [event] = await q<{ checkin: boolean; status: string }>(
        'SELECT checkin, status FROM events WHERE id = $1 FOR UPDATE',
        [eventId],
      );
      if (!event) throw new AppError('NOT_FOUND');
      if (event.checkin)
        throw new AppError('VALIDATION_FAILED', {
          title: 'This event counts people by check-in. Turn check-in off to count by hand.',
        });
      if (!['published', 'closed'].includes(event.status)) throw new AppError('INVALID_TRANSITION');
      const [session] = await q<{ started: boolean }>(
        'SELECT starts_at <= now() AS started FROM event_sessions WHERE id = $1 AND event_id = $2',
        [sessionId, eventId],
      );
      if (!session) throw new AppError('NOT_FOUND');
      if (!session.started)
        throw new AppError('VALIDATION_FAILED', { title: 'This date has not started yet.' });
      const [before] = await q<Omit<SessionHeadcount, 'sessionId' | 'recordedBy' | 'updatedAt'>>(
        `SELECT male, female, first_timers_male, first_timers_female, new_believers, notes
         FROM session_headcounts WHERE session_id = $1`,
        [sessionId],
      );
      await q(
        `INSERT INTO session_headcounts (session_id, event_id, male, female, first_timers_male, first_timers_female, new_believers, notes, recorded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (session_id) DO UPDATE SET male = $3, female = $4, first_timers_male = $5, first_timers_female = $6,
           new_believers = $7, notes = $8, recorded_by = $9, updated_at = now()`,
        [
          sessionId,
          eventId,
          body.male,
          body.female,
          body.firstTimersMale,
          body.firstTimersFemale,
          body.newBelievers,
          body.notes,
          ctx.actor.id,
        ],
      );
      await audit(q, ctx, 'event.headcount_saved', 'event', eventId, {
        before: before && { sessionId, ...before },
        after: { sessionId, ...body },
      });
    });
  }

  /** A slip at the scanner: whoever checked them in may take it back for 2 minutes. */
  undo(ctx: Ctx, eventId: string, id: string) {
    return this.db.tx(async (q) => {
      const [row] = await q<{ attendeeId: string; recent: boolean }>(
        `SELECT attendee_id, checked_in_at > now() - interval '2 minutes' AS recent FROM attendance_records
         WHERE id = $1 AND event_id = $2 AND status = 'valid' AND checked_in_by = $3 FOR UPDATE`,
        [id, eventId, ctx.actor.id],
      );
      if (!row) throw new AppError('NOT_FOUND');
      if (!row.recent) throw new AppError('UNDO_TOO_LATE');
      await q(
        `UPDATE attendance_records SET status = 'voided', void_reason = 'Undone at the scanner', voided_by = $2, voided_at = now() WHERE id = $1`,
        [id, ctx.actor.id],
      );
      // The child's drop-off made with it goes too, so nobody waits to be picked up.
      await q(
        `DELETE FROM kid_checkins WHERE event_id = $1 AND child_id = $2 AND picked_at IS NULL AND dropped_at > now() - interval '3 minutes'`,
        [eventId, row.attendeeId],
      );
      await audit(q, ctx, 'attendance.undone', 'attendance', id);
    });
  }

  void(ctx: Ctx, eventId: string, id: string, reason: string) {
    return this.db.tx(async (q) => {
      const [before] = await q<{ status: string; sessionId: string; attendeeId: string }>(
        'SELECT status, session_id, attendee_id, checked_in_at, method FROM attendance_records WHERE id = $1 AND event_id = $2 FOR UPDATE',
        [id, eventId],
      );
      if (!before) throw new AppError('NOT_FOUND');
      if (before.status === 'voided') throw new AppError('CONFLICT');
      await q(
        `UPDATE attendance_records SET status = 'voided', void_reason = $2, voided_by = $3, voided_at = now() WHERE id = $1`,
        [id, reason, ctx.actor.id],
      );
      await q(
        `DELETE FROM kid_checkins WHERE event_id = $1 AND session_id = $2 AND child_id = $3 AND picked_at IS NULL`,
        [eventId, before.sessionId, before.attendeeId],
      );
      await audit(q, ctx, 'attendance.voided', 'attendance', id, { before, reason });
    });
  }
}
