import { Inject, Injectable } from '@nestjs/common';
import type { Availability, EventStatus, MyRegistrations, Parsed, Registration } from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { eventAccess } from '../lib/access.js';
import { allowed } from '../lib/approval.js';
import { audit } from '../lib/audit.js';
import { Db, PAGE_SIZE, type Query, toPage, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { isMinor } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

export interface OpenEvent {
  id: string;
  branchId: string;
  status: EventStatus;
  regOpensAt: Date;
  regClosesAt: Date;
  capacity: number | null;
  registeredCount: number;
}

export function availability(e: OpenEvent, now = new Date()): Availability {
  if (e.status === 'cancelled') return 'cancelled';
  if (e.status !== 'published' || now >= e.regClosesAt) return 'closed';
  if (now < e.regOpensAt) return 'not_open';
  return e.capacity !== null && e.registeredCount >= e.capacity ? 'full' : 'open';
}
const REFUSALS = {
  cancelled: 'EVENT_CANCELLED',
  closed: 'EVENT_CLOSED',
  not_open: 'EVENT_NOT_OPEN',
  full: 'EVENT_FULL',
} as const;

/** Their own satellite and what it falls under, or only the place they look at. */
export function placesFor(ctx: Ctx, elsewhere?: string) {
  if (!elsewhere) return ctx.actor.access.audience;
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(elsewhere)) throw new AppError('NOT_FOUND');
  return [elsewhere];
}

@Injectable()
export class RegistrationsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
  ) {}

  /** Locks the event row, so capacity is counted by one registration at a time. */
  async lockEvent(q: Query, by: { id: string } | { code: string }): Promise<OpenEvent> {
    const [column, value] = 'id' in by ? ['id', by.id] : ['event_code', by.code.toLowerCase()];
    const [event] = await q<OpenEvent>(
      `SELECT id, branch_id, status, reg_opens_at, reg_closes_at, capacity FROM events WHERE ${column} = $1 AND status <> 'draft' AND registration FOR UPDATE`,
      [value],
    );
    if (!event) throw new AppError('NOT_FOUND');
    const [row] = await q<{ count: number }>(
      `SELECT count(*)::int FROM event_registrations WHERE event_id = $1 AND status = 'registered'`,
      [event.id],
    );
    return { ...event, registeredCount: row!.count };
  }

  assertOpen(event: OpenEvent, allowOverride = false) {
    const state = availability(event);
    if (state === 'open') return;
    if (allowOverride && state !== 'cancelled' && event.status !== 'archived') return;
    throw new AppError(REFUSALS[state]);
  }

  async assertNotRegistered(q: Query, eventId: string, attendeeId: string) {
    const existing = await q(
      `SELECT 1 FROM event_registrations WHERE event_id = $1 AND attendee_id = $2 AND status = 'registered'`,
      [eventId, attendeeId],
    );
    if (existing.length) throw new AppError('ALREADY_REGISTERED');
  }

  async insert(
    q: Query,
    eventId: string,
    attendeeId: string,
    channel: Registration['channel'],
    userId: string | null,
  ) {
    const id = uuidv7();
    await q(
      'INSERT INTO event_registrations (id, event_id, attendee_id, channel, registered_by) VALUES ($1, $2, $3, $4, $5)',
      [id, eventId, attendeeId, channel, userId],
    );
    return id;
  }

  /** Anyone, for those who register people at the event's place. Others can bring their own people to an event of the hub or the church. */
  register(ctx: Ctx, eventId: string, body: Parsed<'register'>) {
    const { access } = ctx.actor;
    return this.db.tx(async (q) => {
      const at = await eventAccess(q, ctx.actor, eventId);
      const here =
        at && (at.may.has('registration.manage') || access.can('registration.manage', at.branchId));
      if (!at || !(here || access.canUnder('registration.manage', at.branchId)))
        throw new AppError(access.holdsAny(['registration.manage']) ? 'NOT_FOUND' : 'FORBIDDEN');
      const approved = body.overrideReason
        ? await allowed(q, at.may, eventId, 'registration.override', body.approvedBy)
        : null;
      const event = await this.lockEvent(q, { id: eventId });
      const attendeeId = body.attendeeId ?? (await this.attendees.resolve(q, body.credential ?? '')).id;
      const [person] = await q<{ branchId: string; displayName: string }>(
        `SELECT branch_id, first_name || ' ' || last_name AS display_name FROM attendees WHERE id = $1 AND status = 'active'`,
        [attendeeId],
      );
      if (!person) throw new AppError('ID_NOT_FOUND');
      const theirs =
        access.can('registration.manage', person.branchId) && access.isUnder(person.branchId, at.branchId);
      if (!here && !theirs)
        throw new AppError('FORBIDDEN', {
          title: 'This person belongs to another satellite. They can register themselves with their own ID.',
        });
      await this.assertNotRegistered(q, eventId, attendeeId);
      this.assertOpen(event, !!body.overrideReason);
      const id = await this.insert(q, eventId, attendeeId, 'assisted', ctx.actor.id);
      if (body.overrideReason)
        await audit(q, ctx, 'registration.override', 'registration', id, {
          reason: body.overrideReason,
          after: approved && { approvedBy: approved.userId, approver: approved.name },
        });
      return { id, displayName: person.displayName };
    });
  }

  /** The signed-in person first, then the members of every D-group they lead. */
  private people(q: Query, ctx: Ctx) {
    return q<MyRegistrations['people'][number]>(
      `SELECT a.id AS attendee_id, a.first_name || ' ' || a.last_name AS display_name, a.id = me.id AS is_me
       FROM users u JOIN attendees me ON me.id = u.attendee_id AND me.status = 'active'
       JOIN attendees a ON a.status = 'active' AND a.id = ANY(ARRAY(
         SELECT m.attendee_id FROM dgroup_members m JOIN dgroups g ON g.id = m.dgroup_id WHERE g.leader_attendee_id = me.id) || me.id)
       WHERE u.id = $1 ORDER BY is_me DESC, lower(a.last_name), lower(a.first_name)`,
      [ctx.actor.id],
    );
  }

  /** Events for them, or with `elsewhere` those of another satellite they look at, or with `code` just the event whose link they opened. */
  async mine(ctx: Ctx, elsewhere?: string, code?: string): Promise<MyRegistrations> {
    const places = placesFor(ctx, elsewhere);
    const people = await this.people(this.db.query, ctx);
    const rows = await this.db.query<
      OpenEvent & Omit<MyRegistrations['events'][number], 'availability' | 'left'>
    >(
      `SELECT e.id, name, description, e.notice, location_text, starts_at, ends_at, reg_opens_at, reg_closes_at, capacity, status,
         (SELECT count(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'registered') AS registered_count,
         ARRAY(SELECT attendee_id FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'registered' AND r.attendee_id = ANY($1)) AS registered
       FROM events e WHERE status IN ('published', 'closed') AND registration AND ends_at > now()
         AND CASE WHEN $4::text IS NOT NULL THEN event_code = $4 ELSE branch_id = ANY($2) OR (NOT $3 AND e.id IN (
           SELECT event_id FROM event_registrations WHERE attendee_id = ANY($1) AND status = 'registered')) END
       ORDER BY starts_at, e.id LIMIT 200`,
      [people.map((p) => p.attendeeId), places, !!elsewhere, code?.toLowerCase() ?? null],
    );
    const events = rows.map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description,
      notice: e.notice,
      locationText: e.locationText,
      startsAt: e.startsAt,
      endsAt: e.endsAt,
      regOpensAt: e.regOpensAt,
      availability: availability(e),
      left: e.capacity === null ? null : Math.max(0, e.capacity - e.registeredCount),
      registered: e.registered,
    }));
    return { people, events: events as unknown as MyRegistrations['events'] };
  }

  /** Everyone or nobody, so a leader knows where they stand. People who are already registered stay so. */
  registerMine(ctx: Ctx, { eventId, attendeeIds }: Parsed<'registerMine'>) {
    return this.db.tx(async (q) => {
      const event = await this.lockEvent(q, { id: eventId });
      const people = await this.people(q, ctx);
      const chosen = people.filter((p) => attendeeIds.includes(p.attendeeId));
      if (chosen.length !== new Set(attendeeIds).size) throw new AppError('FORBIDDEN');
      const already = await q<{ attendeeId: string }>(
        `SELECT attendee_id FROM event_registrations WHERE event_id = $1 AND status = 'registered' AND attendee_id = ANY($2)`,
        [eventId, attendeeIds],
      );
      const fresh = chosen.filter((p) => !already.some((a) => a.attendeeId === p.attendeeId));
      if (!fresh.length) return;
      this.assertOpen(event);
      const left = event.capacity === null ? Infinity : event.capacity - event.registeredCount;
      if (fresh.length > left)
        throw new AppError('EVENT_FULL', {
          title: `Only ${left} ${left === 1 ? 'place is' : 'places are'} left. Choose fewer people.`,
        });
      for (const p of fresh)
        await this.insert(q, eventId, p.attendeeId, p.isMe ? 'self' : 'assisted', ctx.actor.id);
    });
  }

  cancelMine(ctx: Ctx, { eventId, attendeeId }: Parsed<'cancelMine'>) {
    return this.db.tx(async (q) => {
      if (!(await this.people(q, ctx)).some((p) => p.attendeeId === attendeeId))
        throw new AppError('FORBIDDEN');
      const [reg] = await q<{ id: string }>(
        `SELECT r.id FROM event_registrations r JOIN events e ON e.id = r.event_id
         WHERE r.event_id = $1 AND r.attendee_id = $2 AND r.status = 'registered' AND e.status IN ('published', 'closed') AND e.ends_at > now()`,
        [eventId, attendeeId],
      );
      if (!reg) throw new AppError('NOT_FOUND');
      await this.cancelIn(q, ctx, eventId, reg.id);
    });
  }

  cancel(ctx: Ctx, eventId: string, id: string) {
    return this.db.tx((q) => this.cancelIn(q, ctx, eventId, id));
  }

  async updateDetails(ctx: Ctx, eventId: string, id: string, body: Parsed<'registrationDetails'>) {
    await this.db.tx(async (q) => {
      const rows = await q(
        `UPDATE event_registrations SET payment = $3, paid_amount = $4, assignment = $5
         WHERE id = $1 AND event_id = $2 AND status = 'registered' RETURNING id`,
        [id, eventId, body.payment, body.paidAmount, body.assignment],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'registration.updated', 'registration', id, { after: body });
    });
  }

  private async cancelIn(q: Query, ctx: Ctx, eventId: string, id: string) {
    const [reg] = await q<{ attendeeId: string }>(
      `SELECT attendee_id FROM event_registrations WHERE id = $1 AND event_id = $2 AND status = 'registered' FOR UPDATE`,
      [id, eventId],
    );
    if (!reg) throw new AppError('NOT_FOUND');
    const attended = await q(
      `SELECT 1 FROM attendance_records WHERE event_id = $1 AND attendee_id = $2 AND status = 'valid'`,
      [eventId, reg.attendeeId],
    );
    if (attended.length)
      throw new AppError('CONFLICT', {
        title: 'This person is already checked in. Void the check-in first.',
      });
    await q(`UPDATE event_registrations SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [id]);
    await audit(q, ctx, 'registration.cancelled', 'registration', id);
  }

  async list(eventId: string, filter: { q?: string; show?: string; cursor?: string; all?: string }) {
    const rows = await this.db.query<Omit<Registration, 'isMinor'> & { birthDate: string }>(
      `SELECT r.id, r.attendee_id, a.church_id, a.first_name, a.last_name, a.birth_date, r.channel, r.registered_at, t.checked_in_at,
         r.payment, r.paid_amount::float AS paid_amount, r.assignment, b.name AS branch_name
       FROM event_registrations r JOIN attendees a ON a.id = r.attendee_id JOIN branches b ON b.id = a.branch_id
       CROSS JOIN LATERAL (SELECT min(checked_in_at) AS checked_in_at FROM attendance_records
                           WHERE event_id = r.event_id AND attendee_id = r.attendee_id AND status = 'valid') t
       WHERE r.event_id = $1 AND r.status = 'registered' AND ($2::uuid IS NULL OR r.id < $2)
         AND position(lower($3) IN lower(a.first_name || ' ' || a.last_name || ' ' || a.church_id)) > 0
         AND ($4 = 'all' OR ($4 = 'attended') = (t.checked_in_at IS NOT NULL))
       ${filter.all ? 'ORDER BY lower(a.last_name), lower(a.first_name)' : `ORDER BY r.id DESC LIMIT ${PAGE_SIZE + 1}`}`,
      [
        eventId,
        /^[0-9a-f-]{36}$/i.test(filter.cursor ?? '') ? filter.cursor : null,
        filter.q?.trim() ?? '',
        filter.show === 'attended' || filter.show === 'missing' ? filter.show : 'all',
      ],
    );
    const items = rows.map(({ birthDate, ...r }) => ({ ...r, isMinor: isMinor(birthDate) }));
    return filter.all ? { items, nextCursor: null } : toPage(items);
  }
}
