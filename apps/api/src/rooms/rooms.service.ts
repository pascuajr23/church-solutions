import { Inject, Injectable } from '@nestjs/common';
import type { Parsed, Room, RoomBooking as Booking } from '@church/api-contract';
import { takenTimes } from '../admin/settings.service.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import type { Ctx } from '../lib/route.js';

// No user: drafts count as taken too, whoever made them.
const NOBODY = '00000000-0000-0000-0000-000000000000';
const BOOKING = `SELECT k.id, l.id AS room_id, l.name AS room_name, b.name AS satellite_name, k.title, k.starts_at, k.ends_at, k.status,
    COALESCE(a.first_name || ' ' || a.last_name, u.full_name) AS requested_by, k.requested_by = $1 AS mine
  FROM room_bookings k JOIN locations l ON l.id = k.location_id JOIN branches b ON b.id = l.branch_id
  JOIN users u ON u.id = k.requested_by LEFT JOIN attendees a ON a.id = u.attendee_id`;

@Injectable()
export class RoomsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** Rooms at their own satellite and the places above it, and wherever they manage the rooms. */
  rooms(ctx: Ctx): Promise<Room[]> {
    return this.db.query<Room>(
      `SELECT l.id, l.name, b.name AS satellite_name, l.seats FROM locations l JOIN branches b ON b.id = l.branch_id
       WHERE l.is_active AND (l.branch_id = ANY($1) OR l.branch_id = ANY($2) OR l.id = ANY($3)) ORDER BY b.name, lower(l.name)`,
      [
        ctx.actor.access.around,
        ctx.actor.access.units('location.manage'),
        ctx.actor.access.limitedLocations('location.manage'),
      ],
    );
  }

  mine(ctx: Ctx): Promise<Booking[]> {
    return this.db.query<Booking>(
      `${BOOKING} WHERE k.requested_by = $1 AND k.ends_at > now() - interval '1 day' ORDER BY k.starts_at LIMIT 200`,
      [ctx.actor.id],
    );
  }

  list(ctx: Ctx): Promise<Booking[]> {
    return this.db.query<Booking>(
      `${BOOKING} WHERE (l.branch_id = ANY($2) OR l.id = ANY($3)) AND k.ends_at > now() - interval '1 day' AND k.status IN ('requested', 'approved')
       ORDER BY k.status = 'approved', k.starts_at LIMIT 500`,
      [
        ctx.actor.id,
        ctx.actor.access.units('location.manage'),
        ctx.actor.access.limitedLocations('location.manage'),
      ],
    );
  }

  /** One booking at a time per room, and none over an event, weekly service or GLC class held in it. */
  private async assertFree(
    q: Query,
    roomId: string,
    startsAt: string,
    endsAt: string,
    except: string | null,
  ) {
    await q(`SELECT pg_advisory_xact_lock(hashtextextended('room:' || $1, 0))`, [roomId]);
    const [clash] = await takenTimes(
      q,
      new Date(startsAt),
      new Date(endsAt),
      [],
      NOBODY,
      null,
      roomId,
      except,
    );
    if (clash) throw new AppError('ROOM_TAKEN');
  }

  async request(ctx: Ctx, roomId: string, body: Parsed<'requestBooking'>) {
    const [room] = await this.db.query<{ branchId: string }>(
      'SELECT branch_id FROM locations WHERE id = $1 AND is_active',
      [roomId],
    );
    const { access } = ctx.actor;
    const manages = !!room && access.canLocation('location.manage', { id: roomId, branchId: room.branchId });
    if (!room || !(access.around.includes(room.branchId) || manages)) throw new AppError('NOT_FOUND');
    // Whoever manages the room books it outright. Everyone else asks.
    const approved = manages;
    const id = uuidv7();
    await this.db.tx(async (q) => {
      await this.assertFree(q, roomId, body.startsAt, body.endsAt, null);
      await q(
        `INSERT INTO room_bookings (id, location_id, title, starts_at, ends_at, status, requested_by, decided_by, decided_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [
          id,
          roomId,
          body.title,
          body.startsAt,
          body.endsAt,
          approved ? 'approved' : 'requested',
          ctx.actor.id,
          approved ? ctx.actor.id : null,
          approved ? new Date() : null,
        ],
      );
      await audit(q, ctx, 'booking.created', 'location', roomId, { after: { id, ...body, approved } });
    });
    return { id };
  }

  private async get(q: Query, id: string) {
    const [row] = await q<{
      status: string;
      branchId: string;
      requestedBy: string;
      attendeeId: string | null;
      locationId: string;
      startsAt: string;
      endsAt: string;
      title: string;
    }>(
      `SELECT k.status, l.branch_id, k.requested_by, u.attendee_id, k.location_id, k.starts_at, k.ends_at, k.title
       FROM room_bookings k JOIN locations l ON l.id = k.location_id JOIN users u ON u.id = k.requested_by WHERE k.id = $1 FOR UPDATE OF k`,
      [id],
    );
    return row;
  }

  async cancel(ctx: Ctx, id: string) {
    await this.db.tx(async (q) => {
      const row = await this.get(q, id);
      if (
        !row ||
        (row.requestedBy !== ctx.actor.id &&
          !ctx.actor.access.canLocation('location.manage', { id: row.locationId, branchId: row.branchId }))
      )
        throw new AppError('NOT_FOUND');
      if (!['requested', 'approved'].includes(row.status)) throw new AppError('ALREADY_DECIDED');
      await q(`UPDATE room_bookings SET status = 'cancelled' WHERE id = $1`, [id]);
      await audit(q, ctx, 'booking.cancelled', 'location', row.locationId, { before: { id } });
      if (row.requestedBy !== ctx.actor.id && row.attendeeId)
        await notify(
          q,
          row.attendeeId,
          `Your booking "${row.title}" was cancelled`,
          null,
          '/events?view=mine',
        );
    });
    return {};
  }

  async decide(ctx: Ctx, id: string, approve: boolean) {
    await this.db.tx(async (q) => {
      const row = await this.get(q, id);
      if (
        !row ||
        !ctx.actor.access.canLocation('location.manage', { id: row.locationId, branchId: row.branchId })
      )
        throw new AppError('NOT_FOUND');
      if (row.status !== 'requested') throw new AppError('ALREADY_DECIDED');
      if (approve) await this.assertFree(q, row.locationId, row.startsAt, row.endsAt, id);
      await q(`UPDATE room_bookings SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [
        id,
        approve ? 'approved' : 'declined',
        ctx.actor.id,
      ]);
      await audit(q, ctx, approve ? 'booking.approved' : 'booking.declined', 'location', row.locationId, {
        after: { id },
      });
      if (row.attendeeId)
        await notify(
          q,
          row.attendeeId,
          `Your booking "${row.title}" was ${approve ? 'approved' : 'declined'}`,
          null,
          '/events?view=mine',
        );
    });
    return {};
  }
}
