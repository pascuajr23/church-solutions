import { Inject, Injectable } from '@nestjs/common';
import { IN_WINDOW } from '../lib/window.js';
import type {
  ChildCare,
  KidBoard,
  KidRoom,
  KidsReport,
  NxtgenChild,
  NxtgenKid,
  NxtgenLookup,
  Parsed,
  PickupEntry,
} from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { eventAccess } from '../lib/access.js';
import { allowed } from '../lib/approval.js';
import { AppError } from '../lib/errors.js';
import { assertRoomOpen, careOf } from '../lib/kids.js';
import { IN_ROOM, MAY_PICK_UP, notify } from '../lib/notify.js';
import type { Ctx } from '../lib/route.js';

/** Parents and the people they named drop off and pick up by showing their own Church ID. There is no separate code. */
@Injectable()
export class NxtgenService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
  ) {}

  async setOptions(ctx: Ctx, eventId: string, body: Parsed<'eventOptions'>) {
    await this.db.tx(async (q) => {
      // Turning check-out off would leave children inside with no way out on the scanner.
      if (!body.checkout) {
        const [inside] = await q<{ n: number }>(
          'SELECT count(*)::int AS n FROM kid_checkins WHERE event_id = $1 AND picked_at IS NULL',
          [eventId],
        );
        if (inside!.n)
          throw new AppError('VALIDATION_FAILED', {
            title: `${inside!.n} ${inside!.n === 1 ? 'child is' : 'children are'} still checked in. Check them out first, under Attendance.`,
          });
      }
      const rows = await q(
        // Check-out happens at the same scanner, so it needs check-in on.
        `UPDATE events SET registration = $2, checkin = $3 OR $4, checkout = $4,
           phone_checkin = COALESCE($5, phone_checkin) AND ($3 OR $4), version = version + 1, updated_at = now()
         WHERE id = $1 AND NOT (recurring AND $2) RETURNING id`,
        [eventId, body.registration, body.checkin, body.checkout, body.phoneCheckin ?? null],
      );
      if (!rows.length)
        throw new AppError('VALIDATION_FAILED', {
          fields: { registration: 'Weekly services have no registration' },
        });
      await audit(q, ctx, 'event.options_changed', 'event', eventId, { after: body });
    });
    return {};
  }

  /** Today's attendance: everyone checked in today, and anyone still checked in from before. */
  rooms(eventId: string): Promise<NxtgenKid[]> {
    return this.db.query<NxtgenKid>(
      `SELECT c.id AS child_id, c.first_name || ' ' || c.last_name AS name, c.church_id, k.room, k.dropped_at,
         d.first_name || ' ' || d.last_name AS dropped_by, k.picked_at,
         COALESCE(p.first_name || ' ' || p.last_name, CASE WHEN k.picked_at IS NOT NULL THEN 'Staff: ' || coalesce(u.full_name, '') END) AS picked_by,
         k.release_reason
       FROM kid_checkins k JOIN attendees c ON c.id = k.child_id JOIN attendees d ON d.id = k.dropped_by
       LEFT JOIN attendees p ON p.id = k.picked_by LEFT JOIN users u ON u.id = k.picked_staff
       WHERE k.event_id = $1 AND (k.picked_at IS NULL OR k.dropped_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila')
       ORDER BY k.picked_at IS NOT NULL, k.room, c.first_name`,
      [eventId],
    );
  }

  /** Children under 18 the adult may take. */
  private children(q: Query, adultId: string): Promise<NxtgenChild[]> {
    return q<NxtgenChild>(
      `SELECT c.id, c.church_id, c.first_name || ' ' || c.last_name AS name, c.birth_date,
         CASE WHEN c.guardian_attendee_id = $1 THEN 'Parent or guardian'
           ELSE (SELECT relation FROM pickup_people p WHERE p.child_id = c.id AND p.attendee_id = $1) END AS relation,
         ${IN_ROOM('c.id')} AS in_room
       FROM attendees c WHERE c.status = 'active' AND c.birth_date > current_date - interval '18 years' AND ${MAY_PICK_UP}
       ORDER BY c.birth_date DESC`,
      [adultId],
    );
  }

  async lookup(credential: string): Promise<NxtgenLookup> {
    const adult = await this.attendees.resolve(this.db.query, credential);
    return {
      adult: { id: adult.id, name: `${adult.firstName} ${adult.lastName}`, churchId: adult.churchId },
      children: await this.children(this.db.query, adult.id),
    };
  }

  /** Only the children this adult may take: anyone else is refused, even when the staff ticked them. */
  private async allowed(q: Query, adultId: string, childIds: string[]) {
    const mine = new Map((await this.children(q, adultId)).map((c) => [c.id, c]));
    const chosen = childIds.map((id) => mine.get(id));
    if (chosen.some((c) => !c)) throw new AppError('NOT_A_PICKUP');
    return chosen as NxtgenChild[];
  }

  async dropOff(ctx: Ctx, eventId: string, body: Parsed<'nxtgenDropOff'>) {
    return this.db.tx(async (q) => {
      const adult = await this.attendees.resolve(q, body.credential);
      const [session] = await q<{ id: string; eventName: string }>(
        `SELECT s.id, e.name AS event_name FROM event_sessions s JOIN events e ON e.id = s.event_id
         WHERE s.event_id = $1 AND e.checkout AND e.status IN ('published', 'closed') AND ($2::uuid IS NULL OR s.id = $2)
           AND ${IN_WINDOW}
         ORDER BY abs(extract(epoch FROM s.starts_at - now())) LIMIT 1`,
        [eventId, body.sessionId ?? null],
      );
      if (!session) throw new AppError('CHECKIN_NOT_OPEN');
      const childIds = [...new Set(body.childIds)];
      const children = await this.allowed(q, adult.id, childIds);
      for (const child of children) {
        if (child.inRoom) throw new AppError('ALREADY_DROPPED_OFF');
        await assertRoomOpen(q, eventId, body.room, child.id);
        await q(
          `INSERT INTO kid_checkins (id, event_id, session_id, child_id, room, dropped_by, dropped_staff)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [uuidv7(), eventId, session.id, child.id, body.room, adult.id, ctx.actor.id],
        );
        await this.tellParents(
          q,
          child.id,
          `${child.name} was checked in to ${body.room}`,
          `At ${session.eventName}, by ${adult.firstName} ${adult.lastName}.`,
        );
      }
      await audit(q, ctx, 'nxtgen.dropped_off', 'event', eventId, {
        after: { by: adult.id, children: childIds, room: body.room },
      });
      return this.children(q, adult.id);
    });
  }

  /** The parent or guardian first, then whoever they authorized. Only for a child still checked in at this event. */
  pickers(eventId: string, childId: string): Promise<{ id: string; name: string; relation: string }[]> {
    return this.db.query(
      `SELECT a.id, a.first_name || ' ' || a.last_name AS name, x.relation
       FROM (SELECT c.guardian_attendee_id AS id, 'Parent or guardian' AS relation, 0 AS rank FROM attendees c WHERE c.id = $1
             UNION ALL SELECT p.attendee_id, p.relation, 1 FROM pickup_people p WHERE p.child_id = $1) x
       JOIN attendees a ON a.id = x.id AND a.status = 'active'
       WHERE EXISTS (SELECT 1 FROM kid_checkins k WHERE k.event_id = $2 AND k.child_id = $1 AND k.picked_at IS NULL)
       ORDER BY x.rank, name`,
      [childId, eventId],
    );
  }

  async pickUp(ctx: Ctx, eventId: string, body: Parsed<'nxtgenPickUp'>) {
    try {
      return await this.pickUpIn(ctx, eventId, body);
    } catch (e) {
      // Kept apart from the check-out, which was rolled back: the log must show who was turned away.
      if (e instanceof AppError && e.code === 'NOT_A_PICKUP') {
        const adult = body.adultId
          ? body.adultId
          : body.credential
            ? await this.attendees
                .resolve(this.db.query, body.credential)
                .then((a) => a.id)
                .catch(() => null)
            : null;
        await this.db.query(
          `INSERT INTO kid_pickup_refusals (id, event_id, adult_id, child_ids, staff_id) VALUES ($1, $2, $3, $4, $5)`,
          [uuidv7(), eventId, adult, [...new Set(body.childIds)], ctx.actor.id],
        );
      }
      throw e;
    }
  }

  private pickUpIn(ctx: Ctx, eventId: string, body: Parsed<'nxtgenPickUp'>) {
    return this.db.tx(async (q) => {
      const may = (await eventAccess(q, ctx.actor, eventId))?.may;
      // Past the rules (someone not on the list, or nobody at all) needs a ministry head: their right, or their card here.
      const overriding = !!body.approvedBy || !!body.overrideReason;
      const approved = overriding
        ? await allowed(q, may, eventId, 'attendance.override', body.approvedBy)
        : null;
      // A typed ID is never enough. Choosing the adult by name is, for staff trusted to do it.
      if (body.adultId && !overriding) await allowed(q, may, eventId, 'checkin.by_name', undefined);
      const adult = body.adultId
        ? await this.attendees.byId(q, body.adultId)
        : body.credential
          ? await (overriding
              ? this.attendees.resolve(q, body.credential)
              : this.attendees.resolveScanned(q, body.credential))
          : null;
      const childIds = [...new Set(body.childIds)];
      const children = overriding
        ? await this.named(q, childIds)
        : await this.allowed(q, adult!.id, childIds);
      if (children.length !== childIds.length) throw new AppError('NOT_DROPPED_OFF');
      for (const child of children) {
        const done = await q(
          `UPDATE kid_checkins SET picked_by = $3, picked_at = now(), picked_staff = $4, release_reason = $5,
             picked_station = $6
           WHERE child_id = $1 AND event_id = $2 AND picked_at IS NULL RETURNING id`,
          [
            child.id,
            eventId,
            adult?.id ?? null,
            ctx.actor.id,
            body.overrideReason ?? null,
            body.stationLabel || null,
          ],
        );
        if (!done.length) throw new AppError('NOT_DROPPED_OFF');
        await this.tellParents(
          q,
          child.id,
          `${child.name} was checked out`,
          adult ? `By ${adult.firstName} ${adult.lastName}.` : `By church staff: ${body.overrideReason}`,
        );
      }
      await audit(q, ctx, overriding ? 'nxtgen.pick_up_override' : 'nxtgen.picked_up', 'event', eventId, {
        reason: body.overrideReason,
        after: {
          by: adult?.id ?? null,
          children: body.childIds,
          ...(approved && { approvedBy: approved.userId, approver: approved.name }),
        },
      });
      return adult ? this.children(q, adult.id) : [];
    });
  }

  /** Children still inside, checked out by staff with a reason: one left behind, or everyone after the service. */
  async release(ctx: Ctx, eventId: string, body: Parsed<'nxtgenRelease'>) {
    return this.db.tx(async (q) => {
      const rows = await q<{ id: string; name: string }>(
        `UPDATE kid_checkins k SET picked_at = now(), picked_staff = $3, release_reason = $4
         FROM attendees c WHERE c.id = k.child_id AND k.event_id = $1 AND k.child_id = ANY($2) AND k.picked_at IS NULL
         RETURNING c.id, c.first_name || ' ' || c.last_name AS name`,
        [eventId, body.childIds, ctx.actor.id, body.reason],
      );
      if (!rows.length) throw new AppError('NOT_DROPPED_OFF');
      for (const child of rows)
        await this.tellParents(
          q,
          child.id,
          `${child.name} was checked out`,
          `By church staff: ${body.reason}`,
        );
      await audit(q, ctx, 'nxtgen.released', 'event', eventId, {
        reason: body.reason,
        after: { children: rows.map((r) => r.id) },
      });
      return { released: rows.length };
    });
  }

  /** The session held now, or the last one today, with each room's children, adults and limits. */
  async board(eventId: string): Promise<KidBoard> {
    const [session] = await this.db.query<KidBoard['session'] & {}>(
      `SELECT id, name, starts_at, ends_at FROM event_sessions
       WHERE event_id = $1 AND starts_at < date_trunc('day', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila' + interval '1 day'
         AND ends_at > date_trunc('day', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila'
       ORDER BY starts_at > now(), abs(extract(epoch FROM starts_at - now())) LIMIT 1`,
      [eventId],
    );
    // Set-up rooms first, in their order, then any other room children were checked in to.
    const rooms = await this.db.query<KidRoom>(
      `WITH inside AS (SELECT room, count(*)::int AS n FROM kid_checkins WHERE event_id = $1 AND picked_at IS NULL GROUP BY room)
       SELECT COALESCE(r.name, i.room) AS name, r.capacity, r.per_adult, r.min_age, r.max_age,
         COALESCE(i.n, 0) AS children,
         (SELECT a.adults FROM kid_room_adults a WHERE a.session_id = $2 AND lower(a.room) = lower(COALESCE(r.name, i.room))) AS adults
       FROM (SELECT * FROM event_kid_rooms WHERE event_id = $1) r FULL JOIN inside i ON lower(i.room) = lower(r.name)
       ORDER BY r.position NULLS LAST, 1`,
      [eventId, session?.id ?? null],
    );
    const stillHere = await this.db.query<KidBoard['stillHere'][number]>(
      `SELECT c.id AS child_id, c.first_name || ' ' || c.last_name AS name, k.room, s.ends_at AS session_ended_at,
         COALESCE(g.first_name || ' ' || g.last_name, c.guardian_name) AS guardian,
         COALESCE(g.phone, c.guardian_phone) AS guardian_phone
       FROM kid_checkins k JOIN event_sessions s ON s.id = k.session_id JOIN attendees c ON c.id = k.child_id
       LEFT JOIN attendees g ON g.id = c.guardian_attendee_id
       WHERE k.event_id = $1 AND k.picked_at IS NULL AND s.ends_at < now()
       ORDER BY s.ends_at, name`,
      [eventId],
    );
    return { session: session ?? null, rooms, stillHere };
  }

  async saveRooms(ctx: Ctx, eventId: string, body: Parsed<'kidRooms'>) {
    const names = body.rooms.map((r) => r.name.toLowerCase());
    if (new Set(names).size !== names.length)
      throw new AppError('VALIDATION_FAILED', { title: 'Two rooms have the same name.' });
    await this.db.tx(async (q) => {
      await q('DELETE FROM event_kid_rooms WHERE event_id = $1', [eventId]);
      for (const [i, r] of body.rooms.entries())
        await q(
          `INSERT INTO event_kid_rooms (id, event_id, name, position, capacity, per_adult, min_age, max_age)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [uuidv7(), eventId, r.name, i, r.capacity, r.perAdult, r.minAge, r.maxAge],
        );
      await audit(q, ctx, 'nxtgen.rooms_changed', 'event', eventId, { after: body });
    });
    return {};
  }

  async setAdults(ctx: Ctx, eventId: string, body: Parsed<'roomAdults'>) {
    const rows = await this.db.query(
      `INSERT INTO kid_room_adults (session_id, room, adults, updated_by)
       SELECT id, $3, $4, $5 FROM event_sessions WHERE id = $2 AND event_id = $1
       ON CONFLICT (session_id, room) DO UPDATE SET adults = $4, updated_by = $5, updated_at = now()
       RETURNING session_id`,
      [eventId, body.sessionId, body.room, body.adults, ctx.actor.id],
    );
    if (!rows.length) throw new AppError('NOT_FOUND');
    return {};
  }

  /** Pickups and adults turned away, newest first: for one event, or one child at every event. */
  log(where: { eventId: string } | { childId: string }): Promise<PickupEntry[]> {
    const [col, id] = 'eventId' in where ? ['event_id', where.eventId] : ['child_id', where.childId];
    return this.db.query<PickupEntry>(
      `SELECT * FROM (
         SELECT 'pickup' AS kind, c.id AS child_id, c.first_name || ' ' || c.last_name AS child, e.name AS event_name, k.room,
           k.dropped_at, d.first_name || ' ' || d.last_name AS dropped_by, k.picked_at AS at,
           COALESCE(p.first_name || ' ' || p.last_name, CASE WHEN k.picked_at IS NOT NULL THEN 'Staff: ' || coalesce(u.full_name, '') END) AS by,
           k.picked_station AS station, k.release_reason
         FROM kid_checkins k JOIN attendees c ON c.id = k.child_id JOIN attendees d ON d.id = k.dropped_by
         JOIN events e ON e.id = k.event_id
         LEFT JOIN attendees p ON p.id = k.picked_by LEFT JOIN users u ON u.id = k.picked_staff
         WHERE k.${col} = $1
         UNION ALL
         SELECT 'refused', c.id, c.first_name || ' ' || c.last_name, e.name, NULL, NULL, NULL, r.at,
           a.first_name || ' ' || a.last_name, NULL, NULL
         FROM kid_pickup_refusals r JOIN events e ON e.id = r.event_id CROSS JOIN unnest(r.child_ids) x(id)
         JOIN attendees c ON c.id = x.id LEFT JOIN attendees a ON a.id = r.adult_id
         WHERE ${col === 'event_id' ? 'r.event_id = $1' : '$1 = ANY(r.child_ids) AND x.id = $1'}
       ) l ORDER BY COALESCE(at, dropped_at) DESC LIMIT 500`,
      [id],
    );
  }

  /** Only for a child who came to this event: kids staff see what they must know. */
  async eventCare(eventId: string, childId: string): Promise<ChildCare | null> {
    const [came] = await this.db.query(
      'SELECT 1 FROM kid_checkins WHERE event_id = $1 AND child_id = $2 LIMIT 1',
      [eventId, childId],
    );
    if (!came) throw new AppError('NOT_FOUND');
    return careOf(this.db.query, childId);
  }

  async care(childId: string): Promise<ChildCare> {
    return (await careOf(this.db.query, childId)) ?? { allergies: null, medical: null, custody: null };
  }

  async setCare(ctx: Ctx, childId: string, body: Parsed<'childCare'>) {
    const blank = (t: string | null) => t || null;
    await this.db.tx(async (q) => {
      await q(
        `INSERT INTO child_care (attendee_id, allergies, medical, custody, updated_by) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (attendee_id) DO UPDATE SET allergies = $2, medical = $3, custody = $4, updated_by = $5, updated_at = now()`,
        [childId, blank(body.allergies), blank(body.medical), blank(body.custody), ctx.actor.id],
      );
      // What changed, not the notes themselves: they are medical and custody details.
      await audit(q, ctx, 'attendee.care_changed', 'attendee', childId);
    });
    return {};
  }

  /** Head count, ratio breaches and pickups, for a service or every date. Null when no child came to a kids room. */
  async report(eventId: string, sessionId?: string): Promise<KidsReport | null> {
    const rooms = await this.db.query<KidsReport['rooms'][number]>(
      // shortcut: counts everyone checked in to the room at the session, not the most at one time; fine while children stay the whole service.
      `SELECT s.starts_at AS session_starts_at, k.room, count(*)::int AS children, a.adults, r.per_adult,
         COALESCE(count(*) > a.adults * r.per_adult, false) AS breach
       FROM kid_checkins k JOIN event_sessions s ON s.id = k.session_id
       LEFT JOIN event_kid_rooms r ON r.event_id = k.event_id AND lower(r.name) = lower(k.room)
       LEFT JOIN kid_room_adults a ON a.session_id = k.session_id AND lower(a.room) = lower(k.room)
       WHERE k.event_id = $1 AND ($2::uuid IS NULL OR k.session_id = $2)
       GROUP BY s.starts_at, k.room, a.adults, r.per_adult ORDER BY s.starts_at, k.room`,
      [eventId, sessionId ?? null],
    );
    if (!rooms.length) return null;
    const [t] = await this.db.query<{
      children: number;
      pickedUp: number;
      released: number;
      refused: number;
    }>(
      `SELECT count(DISTINCT child_id)::int AS children,
         count(*) FILTER (WHERE picked_by IS NOT NULL)::int AS picked_up,
         count(*) FILTER (WHERE picked_at IS NOT NULL AND picked_by IS NULL)::int AS released,
         (SELECT count(*)::int FROM kid_pickup_refusals r WHERE r.event_id = $1
            AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM event_sessions s WHERE s.id = $2 AND r.at BETWEEN s.starts_at - interval '3 hours' AND s.ends_at + interval '3 hours'))) AS refused
       FROM kid_checkins WHERE event_id = $1 AND ($2::uuid IS NULL OR session_id = $2)`,
      [eventId, sessionId ?? null],
    );
    return { ...t!, breaches: rooms.filter((r) => r.breach).length, rooms };
  }

  private named(q: Query, ids: string[]) {
    return q<{ id: string; name: string }>(
      `SELECT id, first_name || ' ' || last_name AS name FROM attendees WHERE id = ANY($1)`,
      [ids],
    );
  }

  private async tellParents(q: Query, childId: string, title: string, body: string) {
    const [row] = await q<{ guardianId: string | null }>(
      'SELECT guardian_attendee_id AS guardian_id FROM attendees WHERE id = $1',
      [childId],
    );
    if (row?.guardianId) await notify(q, row.guardianId, title, body, '/events?view=mine');
  }
}
