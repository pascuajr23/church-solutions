import { Inject, Injectable } from '@nestjs/common';
import { IN_WINDOW } from '../lib/window.js';
import type { NxtgenChild, NxtgenKid, NxtgenLookup, Parsed } from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { eventAccess } from '../lib/access.js';
import { allowed } from '../lib/approval.js';
import { AppError } from '../lib/errors.js';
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
          `UPDATE kid_checkins SET picked_by = $3, picked_at = now(), picked_staff = $4, release_reason = $5
           WHERE child_id = $1 AND event_id = $2 AND picked_at IS NULL RETURNING id`,
          [child.id, eventId, adult?.id ?? null, ctx.actor.id, body.overrideReason ?? null],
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
