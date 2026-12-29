import { randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { ChurchEvent, EventStatus, Parsed } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, uuidv7 } from '../lib/db.js';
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

const SELECT = `SELECT e.id, event_code, e.name, description, location_text, starts_at, ends_at, timezone, reg_opens_at, reg_closes_at, capacity, status,
    e.branch_id, b.name AS branch_name, checkin_opens_minutes_before, checkin_closes_minutes_after, version,
    (SELECT count(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'registered') AS registered_count,
    (SELECT count(*)::int FROM attendance_records t WHERE t.event_id = e.id AND t.status = 'valid') AS checked_in_count,
    ($1 OR EXISTS (SELECT 1 FROM event_staff s WHERE s.event_id = e.id AND s.user_id = $2)) AS assigned
  FROM events e JOIN branches b ON b.id = e.branch_id`;

@Injectable()
export class EventsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private scope(ctx: Ctx) {
    return [ctx.actor.permissions.has('event.all'), ctx.actor.id];
  }

  // shortcut: returns the 200 nearest events, add paging when a church runs more than that
  list(ctx: Ctx, when?: string) {
    const past = when === 'past';
    return this.db.query<ChurchEvent>(
      `SELECT * FROM (${SELECT}) e WHERE (assigned OR status <> 'draft')
         AND ${past ? 'ends_at <= now()' : 'ends_at > now()'} ORDER BY starts_at ${past ? 'DESC' : 'ASC'} LIMIT 200`,
      this.scope(ctx),
    );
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
      const id = uuidv7();
      const code = Array.from({ length: 7 }, () => '23456789abcdefghjkmnpqrstvwxyz'[randomInt(30)]).join('');
      const rows = await q(
        `INSERT INTO events (id, event_code, created_by, name, description, location_text, starts_at, ends_at, reg_opens_at, reg_closes_at, capacity,
           checkin_opens_minutes_before, checkin_closes_minutes_after, branch_id)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, id FROM branches
         WHERE is_active AND ($14::uuid IS NULL OR id = $14) ORDER BY created_at LIMIT 1 RETURNING id`,
        [id, code, ctx.actor.id, ...this.fields(body), ...window, body.branchId ?? null],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await q('INSERT INTO event_staff (event_id, user_id) VALUES ($1, $2)', [id, ctx.actor.id]);
      await audit(q, ctx, 'event.created', 'event', id, { after: body });
      return { id };
    });
  }

  private fields(b: Parsed<'saveEvent'>) {
    return [
      b.name,
      b.description,
      b.locationText,
      b.startsAt,
      b.endsAt,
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
         FROM events WHERE id = $1 FOR UPDATE`,
        [id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      if (before.status === 'cancelled' || before.status === 'archived')
        throw new AppError('INVALID_TRANSITION');
      if (body.version !== before.version) throw new AppError('CONFLICT');
      const window = this.checkinWindow(ctx, body, before);
      const [{ count } = { count: 0 }] = await q<{ count: number }>(
        `SELECT count(*)::int FROM event_registrations WHERE event_id = $1 AND status = 'registered'`,
        [id],
      );
      if (body.capacity !== null && body.capacity < count) throw new AppError('CAPACITY_TOO_LOW');
      await q(
        `UPDATE events SET name = $2, description = $3, location_text = $4, starts_at = $5, ends_at = $6, reg_opens_at = $7, reg_closes_at = $8,
           capacity = $9, checkin_opens_minutes_before = $10, checkin_closes_minutes_after = $11, branch_id = COALESCE($12, branch_id),
           version = version + 1, updated_at = now() WHERE id = $1`,
        [id, ...this.fields(body), ...window, body.branchId ?? null],
      );
      await audit(q, ctx, 'event.updated', 'event', id, { before, after: body });
    });
  }

  act(ctx: Ctx, id: string, action: Parsed<'eventAction'>['action']) {
    const [from, to] = TRANSITIONS[action];
    return this.db.tx(async (q) => {
      const rows = await q(
        'UPDATE events SET status = $2, version = version + 1, updated_at = now() WHERE id = $1 AND status = ANY($3) RETURNING id',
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
