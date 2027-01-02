import { Inject, Injectable } from '@nestjs/common';
import type { Ministry, MinistrySchedule, MinistrySummary, Parsed, Permission } from '@church/api-contract';
import { assertHolds } from '../admin/users.service.js';
import { limitedMinistriesByStage, matchesMinistryEvents } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { dgroupLate, lastDgroup } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';
import {
  isAway,
  isBusy,
  ITS_REQUESTS,
  VolunteersService,
  WAITING,
} from '../volunteers/volunteers.service.js';

/** $1: places where the user manages every ministry, and ministries they manage through a ministry-limited role. $2: the signed-in user. $4: life-stage-limited ministry.manage grants. */
const SELECT = `SELECT m.id, m.name, m.branch_id, b.name AS branch_name, m.life_stage_id, ARRAY(SELECT name FROM ministry_roles WHERE ministry_id = m.id ORDER BY position) AS roles,
  ARRAY(SELECT a.first_name || ' ' || a.last_name FROM ministry_members mm JOIN attendees a ON a.id = mm.attendee_id
        WHERE mm.ministry_id = m.id AND mm.is_head ORDER BY 1) AS heads,
  (SELECT count(*)::int FROM ministry_members mm WHERE mm.ministry_id = m.id) AS member_count,
  c.can_edit, CASE WHEN c.can_edit THEN ${WAITING} ELSE 0 END AS pending
  FROM ministries m JOIN branches b ON b.id = m.branch_id CROSS JOIN LATERAL (SELECT m.branch_id = ANY($1) OR m.id = ANY($1) OR ${limitedMinistriesByStage('m', '$4')} OR EXISTS (
    SELECT 1 FROM ministry_members h JOIN users u USING (attendee_id) JOIN attendees a ON a.id = h.attendee_id AND a.status = 'active'
    WHERE h.ministry_id = m.id AND h.is_head AND u.id = $2) AS can_edit) c`;
/** Ministries of their own satellite ($3), and where they serve or are the head. */
const THEIRS = `(m.branch_id = $3 OR EXISTS (
  SELECT 1 FROM ministry_members t JOIN users u USING (attendee_id) WHERE t.ministry_id = m.id AND u.id = $2))`;

@Injectable()
export class MinistriesService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(VolunteersService) private readonly volunteers: VolunteersService,
  ) {}

  private manages = (ctx: Ctx, { id, branchId, lifeStageId }: MinistrySummary) =>
    ctx.actor.access.canMinistry('ministry.manage', { id, branchId, lifeStageId });

  private scope({ actor: { access, id, homeBranchId } }: Ctx) {
    return [
      [
        ...[...access.places()].filter((p) => access.can('ministry.manage', p)),
        ...access.limitedMinistries('ministry.manage'),
      ],
      id,
      homeBranchId,
      access.ministryStageLimits('ministry.manage'),
    ];
  }

  /** What the signed-in user may do beyond editing it, so the page shows only buttons that work. */
  private flags = (ctx: Ctx, m: MinistrySummary): MinistrySummary => {
    const manages = this.manages(ctx, m);
    return {
      ...m,
      // As setMember checks: heading a life stage's ministry also needs managing its events.
      manages: manages && (!m.lifeStageId || ctx.actor.access.canMinistry('event.manage', m)),
      deletable: manages && ctx.actor.access.ministryLimitAt('ministry.manage', m.branchId) !== undefined,
    };
  };

  async list(ctx: Ctx) {
    return (
      await this.db.query<MinistrySummary>(
        `${SELECT} WHERE m.branch_id = ANY($5) OR m.id = ANY($1) OR ${limitedMinistriesByStage('m', '$4')} OR ${THEIRS} ORDER BY lower(m.name), lower(b.name)`,
        [...this.scope(ctx), ctx.actor.access.units('ministry.manage')],
      )
    ).map((m) => this.flags(ctx, m));
  }

  /** The ministry, for someone who may change it. */
  private async own(q: Query, ctx: Ctx, id: string) {
    const [ministry] = await q<MinistrySummary>(`${SELECT} WHERE m.id = $5 AND (c.can_edit OR ${THEIRS})`, [
      ...this.scope(ctx),
      id,
    ]);
    if (!ministry) throw new AppError('NOT_FOUND');
    if (!ministry.canEdit) throw new AppError('FORBIDDEN');
    return ministry;
  }

  async get(ctx: Ctx, id: string): Promise<Ministry> {
    const ministry = await this.own(this.db.query, ctx, id);
    const members = await this.db.query<Ministry['members'][number]>(
      `SELECT a.id AS attendee_id, a.church_id, a.first_name || ' ' || a.last_name AS display_name, mm.roles, mm.is_head,
         ${lastDgroup('a')} AS last_dgroup_at, ${dgroupLate('a')} AS dgroup_late,
         EXISTS (SELECT 1 FROM users u WHERE u.attendee_id = a.id AND u.status = 'active') AS has_account
       FROM ministry_members mm JOIN attendees a ON a.id = mm.attendee_id
       WHERE mm.ministry_id = $1 ORDER BY mm.is_head DESC, lower(a.last_name), lower(a.first_name)`,
      [id],
    );
    return { ...this.flags(ctx, ministry), members };
  }

  private async lock(q: Query, id: string) {
    await q('SELECT 1 FROM ministries WHERE id = $1 FOR UPDATE', [id]);
  }

  /** Without its ministry, a role at an upcoming event would have no head to decide about it. */
  private async assertUnused(q: Query, branchId: string, roles: string[]) {
    const used = await q(
      `SELECT 1 FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
       WHERE lower(v.role) = ANY($1) AND e.branch_id = $2 AND s.ends_at > now() AND e.status IN ('draft', 'published', 'closed')
       UNION ALL
       SELECT 1 FROM volunteer_needs n JOIN events e ON e.id = n.event_id
       WHERE lower(n.role) = ANY($1) AND e.branch_id = $2 AND (e.recurring OR e.ends_at > now()) AND e.status IN ('draft', 'published', 'closed') LIMIT 1`,
      [roles.map((r) => r.toLowerCase()), branchId],
    );
    if (used.length) throw new AppError('ROLE_IN_USE');
  }

  /** Serving as Registration or Check-in opens an event's lists (event_duties), so a head cannot hand those out alone. */
  private async assertMayGive(q: Query, ctx: Ctx, branchId: string, roles: string[]) {
    if (ctx.actor.access.can('ministry.manage', branchId)) return;
    // Compared in SQL, exactly as the view does.
    const duties = await q(
      `SELECT 1 FROM unnest($1::text[]) r WHERE lower(r) IN ('registration', 'check-in', 'check-in lead')`,
      [roles],
    );
    if (duties.length)
      throw new AppError('FORBIDDEN', {
        title:
          'Only someone who manages every ministry can give the roles Registration, Check-in and Check-in lead.',
      });
  }

  save(ctx: Ctx, id: string | null, { name, roles, branchId, lifeStageId }: Parsed<'saveMinistry'>) {
    return this.db.tx(async (q) => {
      const ministryId = id ?? uuidv7();
      let before: MinistrySummary | undefined;
      let nextStage = lifeStageId;
      if (id) {
        await this.lock(q, id);
        before = await this.own(q, ctx, id);
        if (
          nextStage !== undefined &&
          nextStage !== before.lifeStageId &&
          !ctx.actor.access.can('ministry.manage', before.branchId)
        )
          throw new AppError('FORBIDDEN');
        const kept = roles.map((r) => r.toLowerCase());
        const gone = before.roles.filter((r) => !kept.includes(r.toLowerCase()));
        if (gone.length) await this.assertUnused(q, before.branchId, gone);
        const old = before.roles.map((r) => r.toLowerCase());
        await this.assertMayGive(
          q,
          ctx,
          before.branchId,
          roles.filter((r) => !old.includes(r.toLowerCase())),
        );
        await q('UPDATE ministries SET name = $2 WHERE id = $1', [id, name]);
        await q('DELETE FROM ministry_roles WHERE ministry_id = $1', [id]);
        await q(
          `UPDATE ministry_members SET roles = ARRAY(SELECT r FROM unnest($2::text[]) r WHERE lower(r) IN (SELECT lower(x) FROM unnest(roles) x))
           WHERE ministry_id = $1`,
          [id, roles],
        );
      } else {
        if (!branchId)
          throw new AppError('VALIDATION_FAILED', { fields: { branchId: 'Choose a satellite.' } });
        const limit = ctx.actor.access.ministryLimitAt('ministry.manage', branchId);
        if (limit === undefined) throw new AppError('NOT_FOUND');
        if (limit) nextStage = limit.lifeStageId;
        await this.assertMayGive(q, ctx, branchId, roles);
        await q('INSERT INTO ministries (id, name, branch_id) VALUES ($1, $2, $3)', [
          ministryId,
          name,
          branchId,
        ]);
      }
      await q(
        `INSERT INTO ministry_roles (ministry_id, name, position, branch_id)
         SELECT $1, r, n, $3 FROM unnest($2::text[]) WITH ORDINALITY x(r, n)`,
        [ministryId, roles, before?.branchId ?? branchId],
      );
      if (nextStage !== undefined) {
        if (nextStage && !(await q('SELECT 1 FROM life_stages WHERE id = $1', [nextStage])).length)
          throw new AppError('VALIDATION_FAILED', {
            fields: { lifeStageId: 'Choose a life stage from the list.' },
          });
        await q('UPDATE ministries SET life_stage_id = $2 WHERE id = $1', [ministryId, nextStage]);
      }
      await audit(q, ctx, id ? 'ministry.updated' : 'ministry.created', 'ministry', ministryId, {
        before: before && { name: before.name, roles: before.roles },
        after: { name, roles },
      });
      return { id: ministryId };
    });
  }

  delete(ctx: Ctx, id: string) {
    return this.db.tx(async (q) => {
      await this.lock(q, id);
      const { name, roles, branchId } = await this.own(q, ctx, id);
      if (ctx.actor.access.ministryLimitAt('ministry.manage', branchId) === undefined)
        throw new AppError('FORBIDDEN');
      await this.assertUnused(q, branchId, roles);
      // Before it is gone, so the log still finds its satellite.
      await audit(q, ctx, 'ministry.deleted', 'ministry', id, { before: { name, roles } });
      await q('DELETE FROM ministries WHERE id = $1', [id]);
    });
  }

  /** The id of someone from elsewhere is only known to people who may look them up: by volunteer.cross or the whole Church ID. */
  setMember(ctx: Ctx, id: string, { attendeeId, roles, isHead }: Parsed<'ministryMember'>) {
    return this.db.tx(async (q) => {
      await this.lock(q, id);
      const ministry = await this.own(q, ctx, id);
      const wanted = roles.map((r) => r.toLowerCase());
      const chosen = ministry.roles.filter((r) => wanted.includes(r.toLowerCase()));
      if (chosen.length !== new Set(wanted).size)
        throw new AppError('VALIDATION_FAILED', {
          fields: { roles: 'This ministry does not have that role.' },
        });
      const person = await q(`SELECT 1 FROM attendees WHERE id = $1 AND status = 'active' FOR KEY SHARE`, [
        attendeeId,
      ]);
      if (!person.length) throw new AppError('ID_NOT_FOUND');
      const [before] = await q<{ roles: string[]; isHead: boolean }>(
        'SELECT roles, is_head FROM ministry_members WHERE ministry_id = $1 AND attendee_id = $2',
        [id, attendeeId],
      );
      const head = isHead ?? before?.isHead ?? false;
      if (head !== (before?.isHead ?? false) && !this.manages(ctx, ministry)) throw new AppError('FORBIDDEN');
      const kept = before?.roles.map((r) => r.toLowerCase()) ?? [];
      await this.assertMayGive(
        q,
        ctx,
        ministry.branchId,
        chosen.filter((r) => !kept.includes(r.toLowerCase())),
      );
      await q(
        `INSERT INTO ministry_members (ministry_id, attendee_id, roles, is_head) VALUES ($1, $2, $3, $4)
         ON CONFLICT (ministry_id, attendee_id) DO UPDATE SET roles = $3, is_head = $4`,
        [id, attendeeId, chosen, head],
      );
      if (head && !before?.isHead) {
        // Leading adds event rights. With "every event" they reach other people's events, so only someone who holds them may do that.
        // Limited grants count too: a Core Team member must not make themselves a head.
        const held = await q<{ permission: Permission; branchId: string }>(
          `SELECT DISTINCT p.permission, t.descendant_id AS branch_id FROM user_grants p JOIN users u ON u.id = p.user_id
           JOIN branch_tree t ON (t.ancestor_id = p.branch_id AND t.descendant_id = $2) OR (t.ancestor_id = $2 AND t.descendant_id = p.branch_id)
           WHERE u.attendee_id = $1 AND p.allow`,
          [attendeeId, ministry.branchId],
        );
        if (held.some((h) => h.permission === 'event.all'))
          for (const h of held) assertHolds(ctx, [h.permission], h.branchId);
        // Heading a ministry of a life stage manages every event of it, so only someone who manages those events may give that.
        if (ministry.lifeStageId && !ctx.actor.access.canMinistry('event.manage', ministry))
          throw new AppError('FORBIDDEN');
      }
      await audit(q, ctx, 'ministry.member_saved', 'ministry', id, {
        before,
        after: { attendeeId, roles: chosen, isHead: head },
      });
    });
  }

  removeMember(ctx: Ctx, id: string, attendeeId: string) {
    return this.db.tx(async (q) => {
      await this.lock(q, id);
      const ministry = await this.own(q, ctx, id);
      const [gone] = await q<{ roles: string[]; isHead: boolean }>(
        'DELETE FROM ministry_members WHERE ministry_id = $1 AND attendee_id = $2 RETURNING roles, is_head',
        [id, attendeeId],
      );
      if (!gone) throw new AppError('NOT_FOUND');
      if (gone.isHead && !this.manages(ctx, ministry)) throw new AppError('FORBIDDEN');
      await audit(q, ctx, 'ministry.member_removed', 'ministry', id, { before: { attendeeId, ...gone } });
    });
  }

  async schedule(ctx: Ctx, id: string, month = ''): Promise<MinistrySchedule> {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new AppError('VALIDATION_FAILED');
    const ministry = await this.own(this.db.query, ctx, id);
    const eventScope = ctx.actor.access.ministryEventLimits(ministry);
    const its = (role: string) =>
      `EXISTS (SELECT 1 FROM ministry_roles mr WHERE mr.ministry_id = $1 AND lower(mr.name) = lower(${role}))`;
    const sessions = await this.db.query<MinistrySchedule['sessions'][number]>(
      `SELECT e.id AS event_id, e.name AS event_name, e.location_text, s.id AS session_id, s.name AS session_name, s.starts_at, s.ends_at,
         COALESCE((SELECT json_agg(json_build_object('role', n.role, 'needed', n.needed, 'sessionIds', '[]'::json) ORDER BY lower(n.role))
                   FROM (SELECT DISTINCT ON (lower(role)) role, needed FROM volunteer_needs
                         WHERE event_id = e.id AND (session_id IS NULL OR session_id = s.id)
                         ORDER BY lower(role), session_id NULLS LAST) n
                   WHERE ${its('n.role')}), '[]') AS needs,
         COALESCE((SELECT json_agg(json_build_object('attendeeId', a.id, 'displayName', a.first_name || ' ' || a.last_name, 'role', v.role)
                                   ORDER BY lower(v.role), lower(a.last_name))
                   FROM session_volunteers v JOIN attendees a ON a.id = v.attendee_id
                   WHERE v.session_id = s.id AND ${its('v.role')}), '[]') AS volunteers,
         ARRAY(SELECT mm.attendee_id FROM ministry_members mm WHERE mm.ministry_id = $1 AND ${isAway('mm.attendee_id')}) AS away,
         ARRAY(SELECT mm.attendee_id FROM ministry_members mm WHERE mm.ministry_id = $1 AND ${isBusy('mm.attendee_id')}) AS busy
       FROM event_sessions s JOIN events e ON e.id = s.event_id
       WHERE e.branch_id = $3 AND e.status IN ('published', 'closed') AND s.ends_at > now()
         AND to_char(s.starts_at AT TIME ZONE e.timezone, 'YYYY-MM') = $2
         AND ${matchesMinistryEvents('e', '$4')}
       ORDER BY s.starts_at, lower(e.name), s.id`,
      [id, month, ministry.branchId, eventScope],
    );
    const requests = await this.db.query<MinistrySchedule['requests'][number]>(
      `SELECT x.*, a.first_name || ' ' || a.last_name AS display_name, t.starts_at AS to_starts_at
       FROM ministries m CROSS JOIN LATERAL (
         SELECT r.id, r.attendee_id, r.session_id, v.role, r.signup, r.to_session_id, r.to_role, r.reason, r.requested_at,
           e.name AS event_name, s.starts_at
         FROM ${ITS_REQUESTS} AND ${matchesMinistryEvents('e', '$2')}) x
       JOIN attendees a ON a.id = x.attendee_id LEFT JOIN event_sessions t ON t.id = x.to_session_id
       WHERE m.id = $1 ORDER BY x.starts_at, x.id`,
      [id, eventScope],
    );
    return { sessions, requests };
  }

  private assertRole(ministry: MinistrySummary, role: string) {
    const known = ministry.roles.find((r) => r.toLowerCase() === role.toLowerCase());
    if (!known) throw new AppError('FORBIDDEN');
    return known;
  }

  assign(ctx: Ctx, id: string, body: Parsed<'assignVolunteer'>) {
    return this.db.tx(async (q) => {
      const ministry = await this.own(q, ctx, id);
      const eventScope = ctx.actor.access.ministryEventLimits(ministry);
      const role = this.assertRole(ministry, body.role);
      const [member] = await q<{ roles: string[] }>(
        'SELECT roles FROM ministry_members WHERE ministry_id = $1 AND attendee_id = $2',
        [id, body.attendeeId],
      );
      if (!member) throw new AppError('NOT_FOUND');
      if (!member.roles.some((r) => r.toLowerCase() === role.toLowerCase()))
        await this.assertMayGive(q, ctx, ministry.branchId, [role]);
      const sessions = await q<{ id: string; eventId: string; role: string | null }>(
        `SELECT s.id, s.event_id, v.role FROM event_sessions s JOIN events e ON e.id = s.event_id
         LEFT JOIN session_volunteers v ON v.session_id = s.id AND v.attendee_id = $2
         WHERE s.id = ANY($1) AND e.branch_id = $3 AND s.ends_at > now() AND e.status IN ('published', 'closed')
           AND ${matchesMinistryEvents('e', '$4')}`,
        [body.sessionIds, body.attendeeId, ministry.branchId, eventScope],
      );
      if (sessions.length !== new Set(body.sessionIds).size) throw new AppError('NOT_FOUND');
      // A head may not take someone away from another ministry.
      if (
        sessions.some((s) => s.role && !ministry.roles.some((r) => r.toLowerCase() === s.role!.toLowerCase()))
      )
        throw new AppError('CONFLICT', { title: 'They already serve in another role at that session.' });
      // Always in the same order, so two heads saving at once cannot block each other.
      for (const eventId of [...new Set(sessions.map((s) => s.eventId))].sort())
        await this.volunteers.assignIn(q, ctx, eventId, {
          ...body,
          role,
          sessionIds: sessions.filter((s) => s.eventId === eventId).map((s) => s.id),
        });
    });
  }

  unassign(ctx: Ctx, id: string, body: Parsed<'removeVolunteer'>) {
    return this.db.tx(async (q) => {
      const ministry = await this.own(q, ctx, id);
      const eventScope = ctx.actor.access.ministryEventLimits(ministry);
      const [slot] = await q<{ eventId: string; role: string }>(
        `SELECT s.event_id, v.role FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
         WHERE v.session_id = $1 AND v.attendee_id = $2 AND e.branch_id = $3 AND ${matchesMinistryEvents('e', '$4')}`,
        [body.sessionId, body.attendeeId, ministry.branchId, eventScope],
      );
      if (!slot) throw new AppError('NOT_FOUND');
      this.assertRole(ministry, slot.role);
      await this.volunteers.removeIn(q, ctx, slot.eventId, body);
    });
  }

  decide(ctx: Ctx, id: string, requestId: string, approve: boolean) {
    return this.db.tx(async (q) => {
      const ministry = await this.own(q, ctx, id);
      const eventScope = ctx.actor.access.ministryEventLimits(ministry);
      const [request] = await q<{ eventId: string }>(
        `SELECT x.event_id FROM ministries m CROSS JOIN LATERAL (SELECT r.id, r.event_id FROM ${ITS_REQUESTS} AND ${matchesMinistryEvents('e', '$3')}) x
         WHERE m.id = $1 AND x.id = $2`,
        [id, requestId, eventScope],
      );
      if (!request) throw new AppError('NOT_FOUND');
      await this.volunteers.decideIn(q, ctx, request.eventId, requestId, approve);
    });
  }
}
