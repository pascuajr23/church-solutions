import { Inject, Injectable } from '@nestjs/common';
import type {
  FamilyChild,
  MissingMember,
  MyProfile,
  Parsed,
  Pickup,
  PortalNotice,
} from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { audit } from '../lib/audit.js';
import { Db, type Query } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { IN_ROOM, notify } from '../lib/notify.js';
import { ageOn, lastDgroup, missedDgroup, missedServices, normalizePhone } from '../lib/people.js';
import { rateLimit } from '../lib/rate-limit.js';
import type { Ctx } from '../lib/route.js';

@Injectable()
export class PortalService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
  ) {}

  /** Staff link a child to the parent's own record, so one Church ID does everything for the family. */
  linkGuardian(ctx: Ctx, childId: string, churchId: string) {
    return this.db.tx(async (q) =>
      this.link(q, ctx, childId, (await this.attendees.resolve(q, churchId)).id),
    );
  }

  /** The same link made from the parent's record: the Church ID is the child's. */
  linkChild(ctx: Ctx, parentId: string, churchId: string) {
    return this.db.tx(async (q) => {
      const child = await this.attendees.resolve(q, churchId);
      const [at] = await q<{ branchId: string }>('SELECT branch_id FROM attendees WHERE id = $1', [child.id]);
      // Changing someone's family is changing their record, so it needs the right where they belong.
      if (!at || !ctx.actor.access.can('attendee.write', at.branchId)) throw new AppError('ID_NOT_FOUND');
      return this.link(q, ctx, child.id, parentId);
    });
  }

  /** Takes the link away. What was written about the guardian stays, so a child still has someone to call. */
  unlinkGuardian(ctx: Ctx, childId: string) {
    return this.db.tx(async (q) => {
      const rows = await q(
        `UPDATE attendees SET guardian_attendee_id = NULL, updated_at = now(), updated_by = $2
         WHERE id = $1 AND guardian_attendee_id IS NOT NULL RETURNING id`,
        [childId, ctx.actor.id],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'attendee.guardian_unlinked', 'attendee', childId);
      return {};
    });
  }

  private async link(q: Query, ctx: Ctx, childId: string, parentId: string) {
    const [child] = await q<{ firstName: string; birthDate: string }>(
      `SELECT first_name, birth_date FROM attendees WHERE id = $1 AND status = 'active'`,
      [childId],
    );
    const [parent] = await q<{ birthDate: string | null; guardianId: string | null }>(
      `SELECT birth_date, guardian_attendee_id AS guardian_id FROM attendees WHERE id = $1 AND status = 'active'`,
      [parentId],
    );
    if (!child || !parent || parentId === childId) throw new AppError('NOT_FOUND');
    if (parent.birthDate && ageOn(parent.birthDate) < 18) throw new AppError('ID_NOT_FOUND');
    // A family tree runs one way: nobody is the parent of their own parent.
    if (parent.guardianId === childId)
      throw new AppError('VALIDATION_FAILED', { title: 'This person is already their parent or guardian.' });
    await q(
      `UPDATE attendees c SET guardian_attendee_id = p.id, guardian_name = p.first_name || ' ' || p.last_name,
         guardian_phone = COALESCE(p.phone, c.guardian_phone), guardian_consent_at = COALESCE(c.guardian_consent_at, now()),
         guardian_consent_by = COALESCE(c.guardian_consent_by, 'staff'), updated_at = now(), updated_by = $3
       FROM attendees p WHERE c.id = $1 AND p.id = $2`,
      [childId, parentId, ctx.actor.id],
    );
    await audit(q, ctx, 'attendee.guardian_linked', 'attendee', childId, { after: { guardianId: parentId } });
    await notify(
      q,
      parentId,
      `${child.firstName} is now linked to you`,
      child.birthDate && ageOn(child.birthDate) < 18
        ? 'You can check them in and out at events with your own Church ID.'
        : 'You are their emergency contact, so the church may call you if something happens.',
      '/events?view=mine',
    );
    return {};
  }

  /** Right of access: their record and what it links to, for them and their children. Staff notes about them are left out. */
  async myData(ctx: Ctx) {
    const me = ctx.actor.attendeeId;
    if (!me) throw new AppError('ACCOUNT_NOT_LINKED');
    const one = (sql: string) => `COALESCE((SELECT jsonb_agg(x) FROM (${sql}) x), '[]'::jsonb)`;
    const [row] = await this.db.query<{ data: unknown }>(
      `SELECT jsonb_build_object(
         'exportedAt', now(),
         'account', (SELECT jsonb_build_object('email', email, 'fullName', full_name, 'createdAt', created_at) FROM users WHERE id = $2),
         'people', ${one(`SELECT to_jsonb(a) - 'search_text' AS record,
             ${one(`SELECT e.name, r.registered_at, r.status, r.payment, r.assignment FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.attendee_id = a.id`)} AS registrations,
             ${one(`SELECT e.name, t.checked_in_at, t.method FROM attendance_records t JOIN events e ON e.id = t.event_id WHERE t.attendee_id = a.id AND t.status = 'valid'`)} AS attendance,
             ${one(`SELECT c.kind, c.body, c.status, c.created_at FROM care_requests c WHERE c.attendee_id = a.id`)} AS care_requests_sent,
             ${one(`SELECT g.name, m.joined_at FROM dgroup_members m JOIN dgroups g ON g.id = m.dgroup_id WHERE m.attendee_id = a.id`)} AS dgroup,
             ${one(`SELECT k.name AS course, e.status, e.completed_at FROM glc_enrollments e JOIN glc_classes c ON c.id = e.class_id JOIN glc_courses k ON k.id = c.course_id WHERE e.attendee_id = a.id`)} AS glc
           FROM attendees a WHERE a.id = $1 OR a.guardian_attendee_id = $1`)}
       ) AS data`,
      [me, ctx.actor.id],
    );
    return row!.data;
  }

  async notifications(ctx: Ctx): Promise<PortalNotice[]> {
    return this.db.query<PortalNotice>(
      `SELECT id, title, body, link, created_at, read_at IS NOT NULL AS read FROM notifications
       WHERE attendee_id = $1 AND (read_at IS NULL OR created_at > now() - interval '90 days')
       ORDER BY id DESC LIMIT 50`,
      [ctx.actor.attendeeId],
    );
  }

  async readNotifications(ctx: Ctx) {
    await this.db.query(
      'UPDATE notifications SET read_at = now() WHERE attendee_id = $1 AND read_at IS NULL',
      [ctx.actor.attendeeId],
    );
    return {};
  }

  async profile(ctx: Ctx): Promise<MyProfile> {
    const [row] = await this.db.query<MyProfile>(
      `SELECT a.church_id, a.first_name, a.last_name, a.birth_date, a.phone, a.email, b.name AS home_name
       FROM attendees a JOIN branches b ON b.id = a.branch_id WHERE a.id = $1`,
      [ctx.actor.attendeeId],
    );
    if (!row) throw new AppError('ACCOUNT_NOT_LINKED');
    return row;
  }

  /** Names and birth dates stay with staff, since the Church ID card is printed from them. */
  async updateProfile(ctx: Ctx, body: Parsed<'myProfile'>) {
    await this.db.tx(async (q) => {
      await q(
        `UPDATE attendees SET phone = $2, phone_normalized = $3, email = $4, updated_at = now(), updated_by = $5 WHERE id = $1`,
        [ctx.actor.attendeeId, body.phone, normalizePhone(body.phone), body.email, ctx.actor.id],
      );
      await audit(q, ctx, 'attendee.self_updated', 'attendee', ctx.actor.attendeeId);
    });
    return this.profile(ctx);
  }

  /** Worked out when asked, so a leader sees it as soon as someone has been away 3 times. */
  missing(ctx: Ctx) {
    return this.db.query<MissingMember>(
      `SELECT * FROM (SELECT a.id, a.first_name || ' ' || a.last_name AS name, g.name AS dgroup_name,
         ${missedServices('a')} AS missed_services, ${missedDgroup('a')} AS missed_dgroup,
         GREATEST(${lastDgroup('a')},
           (SELECT max(r.checked_in_at) FROM attendance_records r JOIN events e ON e.id = r.event_id
            WHERE r.attendee_id = a.id AND r.status = 'valid' AND e.recurring)) AS last_came
       FROM dgroups g JOIN dgroup_members m ON m.dgroup_id = g.id JOIN attendees a ON a.id = m.attendee_id
       WHERE g.leader_attendee_id = $1 AND a.id <> $1) x
       WHERE missed_services OR missed_dgroup ORDER BY last_came NULLS FIRST, name`,
      [ctx.actor.attendeeId],
    );
  }

  async family(ctx: Ctx): Promise<FamilyChild[]> {
    return this.db.query<FamilyChild>(
      `SELECT c.id, c.church_id, c.first_name || ' ' || c.last_name AS name, c.birth_date, ${IN_ROOM('c.id')} AS in_room,
         COALESCE((SELECT json_agg(json_build_object('attendeeId', a.id, 'name', a.first_name || ' ' || a.last_name,
             'churchId', a.church_id, 'relation', p.relation) ORDER BY p.added_at)
           FROM pickup_people p JOIN attendees a ON a.id = p.attendee_id WHERE p.child_id = c.id), '[]') AS pickups,
         (SELECT json_build_object('allergies', k.allergies, 'medical', k.medical) FROM child_care k
          WHERE k.attendee_id = c.id AND (k.allergies IS NOT NULL OR k.medical IS NOT NULL)) AS care
       FROM attendees c WHERE c.guardian_attendee_id = $1 AND c.status = 'active' ORDER BY c.birth_date DESC`,
      [ctx.actor.attendeeId],
    );
  }

  /** Who may take a child, for their record in People. */
  pickups(childId: string) {
    return this.db.query<Pickup>(
      `SELECT a.id AS attendee_id, a.first_name || ' ' || a.last_name AS name, a.church_id, p.relation
       FROM pickup_people p JOIN attendees a ON a.id = p.attendee_id WHERE p.child_id = $1 ORDER BY p.added_at`,
      [childId],
    );
  }

  private async anyChild(q: Parameters<Parameters<Db['tx']>[0]>[0], childId: string) {
    const [child] = await q<{ firstName: string }>(
      `SELECT first_name FROM attendees WHERE id = $1 AND status = 'active'`,
      [childId],
    );
    if (!child) throw new AppError('NOT_FOUND');
    return child;
  }

  private async ownChild(q: Parameters<Parameters<Db['tx']>[0]>[0], ctx: Ctx, childId: string) {
    const [child] = await q<{ firstName: string }>(
      `SELECT first_name FROM attendees WHERE id = $1 AND guardian_attendee_id = $2 AND status = 'active'`,
      [childId, ctx.actor.attendeeId],
    );
    if (!child) throw new AppError('NOT_FOUND');
    return child;
  }

  /** Staff may name pickups for a child too, for families who do not use the app. The route checks their right to the child's record. */
  async addPickup(ctx: Ctx, childId: string, body: Parsed<'addPickup'>, staff = false) {
    rateLimit('pickup', ctx.actor.id, 20);
    await this.db.tx(async (q) => {
      const child = staff ? await this.anyChild(q, childId) : await this.ownChild(q, ctx, childId);
      const person = await this.attendees.resolve(q, body.churchId);
      if (person.id === childId || (!staff && person.id === ctx.actor.attendeeId))
        throw new AppError('ID_NOT_FOUND');
      // Checked when they are authorized. Changing the setting later does not remove anyone.
      const [{ pickupMinAge }] = await q<{ pickupMinAge: number }>('SELECT pickup_min_age FROM settings');
      if (person.birthDate && ageOn(person.birthDate) < pickupMinAge!) throw new AppError('TOO_YOUNG');
      await q(
        `INSERT INTO pickup_people (child_id, attendee_id, relation, added_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (child_id, attendee_id) DO UPDATE SET relation = EXCLUDED.relation`,
        [childId, person.id, body.relation, ctx.actor.id],
      );
      await audit(q, ctx, 'pickup.added', 'attendee', childId, {
        after: { attendeeId: person.id, relation: body.relation },
      });
      await notify(
        q,
        person.id,
        `You may now check ${child.firstName} out at church events`,
        `${ctx.actor.fullName} added you.`,
      );
    });
    return this.family(ctx);
  }

  async removePickup(ctx: Ctx, childId: string, attendeeId: string, staff = false) {
    await this.db.tx(async (q) => {
      if (staff) await this.anyChild(q, childId);
      else await this.ownChild(q, ctx, childId);
      const gone = await q(
        'DELETE FROM pickup_people WHERE child_id = $1 AND attendee_id = $2 RETURNING child_id',
        [childId, attendeeId],
      );
      if (!gone.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'pickup.removed', 'attendee', childId, { before: { attendeeId } });
    });
    return this.family(ctx);
  }
}
