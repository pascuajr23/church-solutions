import { Inject, Injectable } from '@nestjs/common';
import type {
  EventStatus,
  MyVolunteering,
  Parsed,
  ServingSlot,
  Volunteer,
  VolunteerNeed,
  VolunteerNotice,
  VolunteerRequest,
} from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

type Slot = Parsed<'takeSlot'>;

/** Volunteers only see and change upcoming sessions of events that are really happening. */
const UPCOMING = `s.starts_at > now() AND e.status IN ('published', 'closed')`;
/** People still need to see where they serve while it is going on. */
const NOT_OVER = UPCOMING.replace('starts_at', 'ends_at');
const SLOT = `e.id AS event_id, e.name AS event_name, e.location_text, s.id AS session_id, s.name AS session_name, s.starts_at, s.ends_at`;

@Injectable()
export class VolunteersService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Covers the same sessions as the event itself: recurring events go back 30 days. */
  list(eventId: string) {
    return this.db.query<Volunteer>(
      `SELECT v.session_id, v.attendee_id, a.church_id, a.first_name || ' ' || a.last_name AS display_name, v.role,
         EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id AND u.status = 'active') AS has_account
       FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id
       JOIN events e ON e.id = s.event_id JOIN attendees a ON a.id = v.attendee_id
       WHERE e.id = $1 AND (NOT e.recurring OR s.ends_at > now() - interval '30 days')
       ORDER BY s.starts_at, lower(v.role), lower(a.last_name), lower(a.first_name)`,
      [eventId],
    );
  }

  /** Every change to an event's volunteers waits here, so places are counted by one change at a time. */
  private async lockEvent(q: Query, id: string) {
    const [event] = await q<{ status: EventStatus }>('SELECT status FROM events WHERE id = $1 FOR UPDATE', [
      id,
    ]);
    if (!event) throw new AppError('NOT_FOUND');
    return event;
  }

  private rejectPending(q: Query, ctx: Ctx, attendeeId: string, sessionIds: string[]) {
    return q(
      `UPDATE volunteer_requests SET status = 'rejected', decided_by = $3, decided_at = now()
       WHERE attendee_id = $1 AND session_id = ANY($2) AND status = 'pending'`,
      [attendeeId, sessionIds, ctx.actor.id],
    );
  }

  /** Nobody is told about what they did themselves. */
  private notify(q: Query, ctx: Ctx, attendeeId: string, kind: VolunteerNotice['kind'], slot: Slot) {
    return q(
      `INSERT INTO volunteer_notices (id, attendee_id, session_id, kind, role)
       SELECT $1, $2, $3, $4, $5 WHERE NOT EXISTS (SELECT 1 FROM users WHERE id = $6 AND attendee_id = $2)`,
      [uuidv7(), attendeeId, slot.sessionId, kind, slot.role, ctx.actor.id],
    );
  }

  assign(ctx: Ctx, eventId: string, body: Parsed<'assignVolunteer'>) {
    const { attendeeId, role } = body;
    const sessionIds = [...new Set(body.sessionIds)];
    return this.db.tx(async (q) => {
      const event = await this.lockEvent(q, eventId);
      if (event.status === 'cancelled' || event.status === 'archived')
        throw new AppError('INVALID_TRANSITION');
      const person = await q(`SELECT 1 FROM attendees WHERE id = $1 AND status = 'active' FOR KEY SHARE`, [
        attendeeId,
      ]);
      if (!person.length) throw new AppError('ID_NOT_FOUND');
      const sessions = await q<{ id: string; role: string | null }>(
        `SELECT s.id, v.role FROM event_sessions s
         LEFT JOIN session_volunteers v ON v.session_id = s.id AND v.attendee_id = $3
         WHERE s.event_id = $1 AND s.id = ANY($2)`,
        [eventId, sessionIds, attendeeId],
      );
      if (sessions.length !== sessionIds.length) throw new AppError('NOT_FOUND');
      // Saving the same role again changes nothing, so a waiting request for that session stays open.
      const changed = sessions.filter((s) => s.role !== role);
      for (const { id: sessionId, role: before } of changed) {
        await q(
          `INSERT INTO session_volunteers (session_id, attendee_id, role, assigned_by) VALUES ($1, $2, $3, $4)
           ON CONFLICT (session_id, attendee_id) DO UPDATE SET role = $3, assigned_by = $4, assigned_at = now()`,
          [sessionId, attendeeId, role, ctx.actor.id],
        );
        await this.notify(q, ctx, attendeeId, before === null ? 'assigned' : 'role_changed', {
          sessionId,
          role,
        });
      }
      await this.rejectPending(
        q,
        ctx,
        attendeeId,
        changed.map((s) => s.id),
      );
      await audit(q, ctx, 'event.volunteer_assigned', 'event', eventId, { after: { ...body, sessionIds } });
    });
  }

  remove(ctx: Ctx, eventId: string, body: Parsed<'removeVolunteer'>) {
    return this.db.tx(async (q) => {
      await this.lockEvent(q, eventId);
      const [removed] = await q<{ role: string }>(
        `DELETE FROM session_volunteers v USING event_sessions s
         WHERE s.id = v.session_id AND s.event_id = $1 AND v.session_id = $2 AND v.attendee_id = $3 RETURNING v.role`,
        [eventId, body.sessionId, body.attendeeId],
      );
      if (!removed) throw new AppError('NOT_FOUND');
      await this.rejectPending(q, ctx, body.attendeeId, [body.sessionId]);
      await this.notify(q, ctx, body.attendeeId, 'removed', { sessionId: body.sessionId, ...removed });
      await audit(q, ctx, 'event.volunteer_removed', 'event', eventId, { before: { ...body, ...removed } });
    });
  }

  needs(eventId: string) {
    return this.db.query<VolunteerNeed>(
      'SELECT role, needed FROM volunteer_needs WHERE event_id = $1 ORDER BY lower(role)',
      [eventId],
    );
  }

  setNeeds(ctx: Ctx, eventId: string, needs: VolunteerNeed[]) {
    return this.db.tx(async (q) => {
      await this.lockEvent(q, eventId);
      const before = await q<VolunteerNeed>(
        'DELETE FROM volunteer_needs WHERE event_id = $1 RETURNING role, needed',
        [eventId],
      );
      await q(
        'INSERT INTO volunteer_needs (event_id, role, needed) SELECT $1, * FROM unnest($2::text[], $3::int[])',
        [eventId, needs.map((n) => n.role), needs.map((n) => n.needed)],
      );
      await audit(q, ctx, 'event.volunteer_needs_changed', 'event', eventId, { before, after: needs });
    });
  }

  requests(eventId: string) {
    return this.db.query<VolunteerRequest>(
      `SELECT r.id, r.attendee_id, a.first_name || ' ' || a.last_name AS display_name, r.session_id, v.role,
         r.to_session_id, r.to_role, r.reason, r.requested_at, r.status, d.full_name AS decided_by
       FROM volunteer_requests r JOIN attendees a ON a.id = r.attendee_id
       LEFT JOIN session_volunteers v ON v.session_id = r.session_id AND v.attendee_id = r.attendee_id
       LEFT JOIN users d ON d.id = r.decided_by
       WHERE r.event_id = $1 ORDER BY (r.status = 'pending') DESC, r.id DESC LIMIT 200`,
      [eventId],
    );
  }

  /** The active church record of the signed-in user. */
  private async me(q: Query, ctx: Ctx) {
    const [me] = await q<{ id: string }>(
      `SELECT a.id FROM attendees a JOIN users u ON u.attendee_id = a.id WHERE u.id = $1 AND a.status = 'active'`,
      [ctx.actor.id],
    );
    return me?.id;
  }

  async mine(ctx: Ctx): Promise<MyVolunteering> {
    const me = await this.me(this.db.query, ctx);
    if (!me) return { linked: false, notices: [], events: [], assignments: [], open: [] };
    const notices = await this.db.query<VolunteerNotice>(
      `SELECT n.id, n.kind, e.name AS event_name, s.name AS session_name, s.starts_at, n.role, n.created_at
       FROM volunteer_notices n JOIN event_sessions s ON s.id = n.session_id JOIN events e ON e.id = s.event_id
       WHERE n.attendee_id = $1 AND n.read_at IS NULL AND e.status NOT IN ('draft', 'cancelled')
       ORDER BY n.created_at DESC, s.starts_at LIMIT 100`,
      [me],
    );
    const events = await this.db.query<MyVolunteering['events'][number]>(
      `SELECT e.id, e.name, e.location_text, min(s.starts_at) AS starts_at
       FROM events e JOIN event_sessions s ON s.event_id = e.id WHERE ${NOT_OVER} GROUP BY e.id ORDER BY 4, e.id`,
    );
    const assignments = await this.db.query<MyVolunteering['assignments'][number]>(
      `SELECT ${SLOT}, v.role,
         (SELECT CASE WHEN r.status <> 'approved' THEN json_build_object(
            'toSessionId', r.to_session_id, 'toRole', r.to_role, 'reason', r.reason, 'status', r.status) END
          FROM volunteer_requests r
          WHERE r.session_id = v.session_id AND r.attendee_id = v.attendee_id AND r.requested_at >= v.assigned_at
          ORDER BY r.requested_at DESC LIMIT 1) AS request
       FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
       WHERE v.attendee_id = $1 AND ${NOT_OVER} ORDER BY s.starts_at`,
      [me],
    );
    const open = await this.db.query<ServingSlot & { left: number }>(
      `SELECT * FROM (
         SELECT ${SLOT}, n.role, n.needed - (SELECT count(*)::int FROM session_volunteers v
                                             WHERE v.session_id = s.id AND lower(v.role) = lower(n.role)) AS "left"
         FROM volunteer_needs n JOIN events e ON e.id = n.event_id JOIN event_sessions s ON s.event_id = e.id
         WHERE ${UPCOMING} AND s.starts_at < now() + interval '26 weeks') slots
       WHERE "left" > 0 ORDER BY starts_at, event_name, lower(role)`,
    );
    return { linked: true, notices, events, assignments, open };
  }

  async read(ctx: Ctx, ids: string[]) {
    await this.db.query(
      `UPDATE volunteer_notices SET read_at = now()
       WHERE id = ANY($2) AND read_at IS NULL AND attendee_id = (SELECT attendee_id FROM users WHERE id = $1)`,
      [ctx.actor.id, ids],
    );
  }

  /**
   * Checks under the event lock that someone may take a slot, and returns the role as the event spells it.
   * `leaving` is the session they would give up for it.
   */
  private async assertOpen(q: Query, eventId: string, slot: Slot, attendeeId: string, leaving?: string) {
    const [open] = await q<{ role: string; full: boolean }>(
      `SELECT n.role, n.needed <= (SELECT count(*) FROM session_volunteers v
                                   WHERE v.session_id = s.id AND lower(v.role) = lower(n.role)) AS "full"
       FROM volunteer_needs n JOIN events e ON e.id = n.event_id JOIN event_sessions s ON s.event_id = e.id
       WHERE e.id = $1 AND s.id = $2 AND lower(n.role) = lower($3) AND ${UPCOMING}`,
      [eventId, slot.sessionId, slot.role],
    );
    if (!open) throw new AppError('NOT_FOUND');
    const [serving] = await q<{ role: string }>(
      'SELECT role FROM session_volunteers WHERE session_id = $1 AND attendee_id = $2',
      [slot.sessionId, attendeeId],
    );
    if (serving && (slot.sessionId !== leaving || serving.role.toLowerCase() === open.role.toLowerCase()))
      throw new AppError('ALREADY_SERVING');
    if (open.full) throw new AppError('SLOT_FULL');
    return open.role;
  }

  /** Locks the event of a session, for a volunteer who only names the session. */
  private async begin(q: Query, ctx: Ctx, sessionId: string) {
    const attendeeId = await this.me(q, ctx);
    if (!attendeeId) throw new AppError('ACCOUNT_NOT_LINKED');
    const [session] = await q<{ eventId: string }>('SELECT event_id FROM event_sessions WHERE id = $1', [
      sessionId,
    ]);
    if (!session) throw new AppError('NOT_FOUND');
    await this.lockEvent(q, session.eventId);
    // Holds off erasing or deactivating this person until their change is saved.
    const active = await q(`SELECT 1 FROM attendees WHERE id = $1 AND status = 'active' FOR SHARE`, [
      attendeeId,
    ]);
    if (!active.length) throw new AppError('ACCOUNT_NOT_LINKED');
    return { attendeeId, eventId: session.eventId };
  }

  /** Their role at an upcoming session. */
  private async serving(q: Query, sessionId: string, attendeeId: string) {
    const [row] = await q<{ role: string }>(
      `SELECT v.role FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
       WHERE v.session_id = $1 AND v.attendee_id = $2 AND ${UPCOMING}`,
      [sessionId, attendeeId],
    );
    return row?.role;
  }

  private insert(q: Query, ctx: Ctx, attendeeId: string, slot: Slot) {
    return q(
      'INSERT INTO session_volunteers (session_id, attendee_id, role, assigned_by) VALUES ($1, $2, $3, $4)',
      [slot.sessionId, attendeeId, slot.role, ctx.actor.id],
    );
  }

  take(ctx: Ctx, body: Slot) {
    return this.db.tx(async (q) => {
      const { attendeeId, eventId } = await this.begin(q, ctx, body.sessionId);
      const role = await this.assertOpen(q, eventId, body, attendeeId);
      const slot = { sessionId: body.sessionId, role };
      await this.insert(q, ctx, attendeeId, slot);
      await audit(q, ctx, 'event.volunteer_signed_up', 'event', eventId, { after: { attendeeId, ...slot } });
    });
  }

  requestChange(ctx: Ctx, { sessionId, to, reason }: Parsed<'volunteerChange'>) {
    return this.db.tx(async (q) => {
      const { attendeeId, eventId } = await this.begin(q, ctx, sessionId);
      if (!(await this.serving(q, sessionId, attendeeId))) throw new AppError('NOT_FOUND');
      const toRole = to && (await this.assertOpen(q, eventId, to, attendeeId, sessionId));
      const toSessionId = to?.sessionId ?? null;
      const id = uuidv7();
      await q(
        `INSERT INTO volunteer_requests (id, event_id, session_id, attendee_id, to_session_id, to_role, reason)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, eventId, sessionId, attendeeId, toSessionId, toRole, reason],
      );
      await audit(q, ctx, 'event.volunteer_change_requested', 'event', eventId, {
        after: { requestId: id, attendeeId, sessionId, toSessionId, toRole },
      });
      return { id };
    });
  }

  decide(ctx: Ctx, eventId: string, id: string, approve: boolean) {
    return this.db.tx(async (q) => {
      await this.lockEvent(q, eventId);
      const [request] = await q<{
        attendeeId: string;
        sessionId: string;
        toSessionId: string | null;
        toRole: string | null;
        status: string;
        role: string | null;
      }>(
        `SELECT r.attendee_id, r.session_id, r.to_session_id, r.to_role, r.status, v.role
         FROM volunteer_requests r JOIN attendees a ON a.id = r.attendee_id
         LEFT JOIN session_volunteers v ON v.session_id = r.session_id AND v.attendee_id = r.attendee_id
         WHERE r.id = $1 AND r.event_id = $2 FOR KEY SHARE OF a`,
        [id, eventId],
      );
      if (!request) throw new AppError('NOT_FOUND');
      const { status, role, ...change } = request;
      const { attendeeId, sessionId, toSessionId, toRole } = change;
      if (status !== 'pending') throw new AppError('ALREADY_DECIDED');
      let slot = role && { sessionId, role };
      if (approve) {
        if (!(await this.serving(q, sessionId, attendeeId)))
          throw new AppError('CONFLICT', {
            title:
              'This session has already started, or they no longer serve there. Decline the request instead.',
          });
        const target = toSessionId && toRole ? { sessionId: toSessionId, role: toRole } : null;
        if (target) {
          target.role = await this.assertOpen(q, eventId, target, attendeeId, sessionId).catch((e) => {
            // The role is no longer offered or that session has started, so there is no place left to give.
            throw e instanceof AppError && e.code === 'NOT_FOUND' ? new AppError('SLOT_FULL') : e;
          });
          slot = target;
        }
        await q('DELETE FROM session_volunteers WHERE session_id = $1 AND attendee_id = $2', [
          sessionId,
          attendeeId,
        ]);
        if (target) await this.insert(q, ctx, attendeeId, target);
      }
      await q(
        'UPDATE volunteer_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1',
        [id, approve ? 'approved' : 'rejected', ctx.actor.id],
      );
      const kind = !approve ? 'declined' : toSessionId ? 'approved' : 'removed';
      if (slot) await this.notify(q, ctx, attendeeId, kind, slot);
      await audit(
        q,
        ctx,
        approve ? 'event.volunteer_change_approved' : 'event.volunteer_change_declined',
        'event',
        eventId,
        { after: { requestId: id, ...change } },
      );
    });
  }
}
