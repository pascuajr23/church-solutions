import { Inject, Injectable } from '@nestjs/common';
import type { NxtgenChild, NxtgenKid, NxtgenLookup, Parsed } from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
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
      const rows = await q(
        // Check-out happens at the same scanner, so it needs check-in on.
        `UPDATE events SET registration = $2, checkin = $3 OR $4, checkout = $4, version = version + 1, updated_at = now()
         WHERE id = $1 AND NOT (recurring AND $2) RETURNING id`,
        [eventId, body.registration, body.checkin, body.checkout],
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
         d.first_name || ' ' || d.last_name AS dropped_by, k.picked_at, p.first_name || ' ' || p.last_name AS picked_by
       FROM kid_checkins k JOIN attendees c ON c.id = k.child_id JOIN attendees d ON d.id = k.dropped_by
       LEFT JOIN attendees p ON p.id = k.picked_by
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
           AND now() BETWEEN s.starts_at - interval '2 hours' AND s.ends_at + interval '2 hours'
         ORDER BY abs(extract(epoch FROM s.starts_at - now())) LIMIT 1`,
        [eventId, body.sessionId ?? null],
      );
      if (!session) throw new AppError('CHECKIN_NOT_OPEN');
      const children = await this.allowed(q, adult.id, body.childIds);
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
        after: { by: adult.id, children: body.childIds, room: body.room },
      });
      return this.children(q, adult.id);
    });
  }

  async pickUp(ctx: Ctx, eventId: string, body: Parsed<'nxtgenPickUp'>) {
    return this.db.tx(async (q) => {
      const adult = await this.attendees.resolveScanned(q, body.credential);
      const children = await this.allowed(q, adult.id, body.childIds);
      for (const child of children) {
        const done = await q(
          `UPDATE kid_checkins SET picked_by = $3, picked_at = now(), picked_staff = $4
           WHERE child_id = $1 AND event_id = $2 AND picked_at IS NULL RETURNING id`,
          [child.id, eventId, adult.id, ctx.actor.id],
        );
        if (!done.length) throw new AppError('NOT_DROPPED_OFF');
        await this.tellParents(
          q,
          child.id,
          `${child.name} was checked out`,
          `By ${adult.firstName} ${adult.lastName}.`,
        );
      }
      await audit(q, ctx, 'nxtgen.picked_up', 'event', eventId, {
        after: { by: adult.id, children: body.childIds },
      });
      return this.children(q, adult.id);
    });
  }

  private async tellParents(q: Query, childId: string, title: string, body: string) {
    const [row] = await q<{ guardianId: string | null }>(
      'SELECT guardian_attendee_id AS guardian_id FROM attendees WHERE id = $1',
      [childId],
    );
    if (row?.guardianId) await notify(q, row.guardianId, title, body, '/events?view=mine');
  }
}
