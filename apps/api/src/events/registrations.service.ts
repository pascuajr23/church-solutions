import { Inject, Injectable } from '@nestjs/common';
import type { Availability, EventStatus, Parsed, Registration } from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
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
      `SELECT id, branch_id, status, reg_opens_at, reg_closes_at, capacity FROM events WHERE ${column} = $1 AND status <> 'draft' AND NOT recurring FOR UPDATE`,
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

  register(ctx: Ctx, eventId: string, body: Parsed<'register'>) {
    if (body.overrideReason && !ctx.actor.permissions.has('registration.override'))
      throw new AppError('FORBIDDEN');
    return this.db.tx(async (q) => {
      if (body.overrideReason && !ctx.actor.permissions.has('event.all')) {
        const assigned = await q('SELECT 1 FROM event_staff WHERE event_id = $1 AND user_id = $2', [
          eventId,
          ctx.actor.id,
        ]);
        if (!assigned.length) throw new AppError('FORBIDDEN');
      }
      const event = await this.lockEvent(q, { id: eventId });
      const attendeeId = body.attendeeId ?? (await this.attendees.resolve(q, body.credential ?? '')).id;
      const active = await q(`SELECT 1 FROM attendees WHERE id = $1 AND status = 'active'`, [attendeeId]);
      if (!active.length) throw new AppError('ID_NOT_FOUND');
      await this.assertNotRegistered(q, eventId, attendeeId);
      this.assertOpen(event, !!body.overrideReason);
      const id = await this.insert(q, eventId, attendeeId, 'assisted', ctx.actor.id);
      if (body.overrideReason)
        await audit(q, ctx, 'registration.override', 'registration', id, { reason: body.overrideReason });
      return { id };
    });
  }

  cancel(ctx: Ctx, eventId: string, id: string) {
    return this.db.tx(async (q) => {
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
      await q(`UPDATE event_registrations SET status = 'cancelled', cancelled_at = now() WHERE id = $1`, [
        id,
      ]);
      await audit(q, ctx, 'registration.cancelled', 'registration', id);
    });
  }

  async list(eventId: string, filter: { q?: string; show?: string; cursor?: string; all?: string }) {
    const rows = await this.db.query<Omit<Registration, 'isMinor'> & { birthDate: string }>(
      `SELECT r.id, r.attendee_id, a.church_id, a.first_name, a.last_name, a.birth_date, r.channel, r.registered_at, t.checked_in_at
       FROM event_registrations r JOIN attendees a ON a.id = r.attendee_id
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
