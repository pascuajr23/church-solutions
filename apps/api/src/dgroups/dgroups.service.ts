import { Inject, Injectable } from '@nestjs/common';
import type { Dgroup, DgroupMeeting, DgroupSummary, OpenDgroup, Parsed } from '@church/api-contract';
import { AttendeesService } from '../attendees/attendees.service.js';
import { audit } from '../lib/audit.js';
import { notify } from '../lib/notify.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { isMinor, lockDgroups } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

/**
 * $1: places where the user manages every D-group. $2: the signed-in user, who also sees the ones they lead and all below,
 * in any satellite. Managing a place shows only the D-groups of that place.
 */
const VISIBLE = `(g.branch_id = ANY($1) OR g.id IN (SELECT id FROM mine))`;
const MINE = `WITH RECURSIVE me AS (SELECT attendee_id FROM users WHERE id = $2),
  mine AS (
    SELECT id FROM dgroups WHERE leader_attendee_id = (SELECT attendee_id FROM me)
    UNION
    SELECT below.id FROM mine v JOIN dgroup_members m ON m.dgroup_id = v.id JOIN dgroups below ON below.leader_attendee_id = m.attendee_id)`;
const SELECT = `${MINE}
  SELECT g.id, g.name, g.meeting, g.branch_id, b.name AS branch_name, g.leader_attendee_id AS leader_id,
    a.first_name || ' ' || a.last_name AS leader_name,
    (SELECT count(*)::int FROM dgroup_members m WHERE m.dgroup_id = g.id) AS member_count,
    (SELECT p.id FROM dgroup_members m JOIN dgroups p ON p.id = m.dgroup_id
     WHERE m.attendee_id = g.leader_attendee_id AND ${VISIBLE.replaceAll('g.', 'p.')}) AS parent_id,
    (g.branch_id = ANY($1) OR g.leader_attendee_id = (SELECT attendee_id FROM me)) IS TRUE AS can_edit
  FROM dgroups g JOIN branches b ON b.id = g.branch_id LEFT JOIN attendees a ON a.id = g.leader_attendee_id`;

@Injectable()
export class DgroupsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
  ) {}

  private scope({ actor: { access, id } }: Ctx) {
    return [[...access.places()].filter((place) => access.can('dgroup.manage', place)), id];
  }

  // shortcut: at most 2000 D-groups at once, add pages when one person needs more than that without choosing a satellite
  list(ctx: Ctx) {
    return this.db.query<DgroupSummary>(
      `${SELECT} WHERE g.branch_id = ANY($3) OR g.id IN (SELECT id FROM mine)
       ORDER BY g.id IN (SELECT id FROM mine) DESC, lower(g.name), g.id LIMIT 2000`,
      [...this.scope(ctx), ctx.actor.access.units('dgroup.manage')],
    );
  }

  private async find(q: Query, ctx: Ctx, id: string) {
    const [group] = await q<DgroupSummary>(`${SELECT} WHERE g.id = $3 AND ${VISIBLE}`, [
      ...this.scope(ctx),
      id,
    ]);
    if (!group) throw new AppError('NOT_FOUND');
    return group;
  }

  /** For whoever leads it or manages the D-groups there. */
  private async own(q: Query, ctx: Ctx, id: string) {
    const group = await this.find(q, ctx, id);
    if (!group.canEdit) throw new AppError('FORBIDDEN');
    return group;
  }

  async get(ctx: Ctx, id: string): Promise<Dgroup> {
    const group = await this.find(this.db.query, ctx, id);
    const members = await this.db.query<Omit<Dgroup['members'][number], 'isMinor'> & { birthDate: string }>(
      `SELECT a.id AS attendee_id, a.church_id, a.first_name, a.last_name, a.birth_date, m.joined_at
       FROM dgroup_members m JOIN attendees a ON a.id = m.attendee_id
       WHERE m.dgroup_id = $1 ORDER BY lower(a.last_name), lower(a.first_name)`,
      [id],
    );
    return {
      ...group,
      members: members.map(({ birthDate, ...m }) => ({ ...m, isMinor: isMinor(birthDate) })),
    };
  }

  private change<T>(fn: (q: Query) => Promise<T>) {
    return this.db.tx(async (q) => {
      await lockDgroups(q);
      return fn(q);
    });
  }

  private async assertActive(q: Query, attendeeId: string) {
    const [person] = await q<{ branchId: string }>(
      `SELECT branch_id FROM attendees WHERE id = $1 AND status = 'active' FOR KEY SHARE`,
      [attendeeId],
    );
    if (!person) throw new AppError('ID_NOT_FOUND');
    return person.branchId;
  }

  /** The D-group itself and every one above it. */
  private above(q: Query, id: string) {
    return q<{ id: string; leaderId: string | null }>(
      `WITH RECURSIVE up AS (
         SELECT id, leader_attendee_id FROM dgroups WHERE id = $1
         UNION
         SELECT g.id, g.leader_attendee_id FROM up JOIN dgroup_members m ON m.attendee_id = up.leader_attendee_id JOIN dgroups g ON g.id = m.dgroup_id)
       SELECT id, leader_attendee_id AS leader_id FROM up`,
      [id],
    );
  }

  private async groupOf(q: Query, attendeeId: string) {
    const [row] = await q<{ dgroupId: string }>(
      'SELECT dgroup_id FROM dgroup_members WHERE attendee_id = $1',
      [attendeeId],
    );
    return row?.dgroupId;
  }

  private async me(q: Query, ctx: Ctx) {
    const [me] = await q<{ id: string }>(
      `SELECT a.id FROM attendees a JOIN users u ON u.attendee_id = a.id WHERE u.id = $1 AND a.status = 'active' FOR KEY SHARE OF a`,
      [ctx.actor.id],
    );
    if (!me) throw new AppError('ACCOUNT_NOT_LINKED');
    return me.id;
  }

  /** The D-groups of their own satellite and the one they are in, with only what they need to choose one. */
  directory(ctx: Ctx) {
    return this.db.query<OpenDgroup>(
      `SELECT g.id, g.name, g.meeting, a.first_name || ' ' || a.last_name AS leader_name,
         (SELECT count(*)::int FROM dgroup_members m WHERE m.dgroup_id = g.id) AS member_count,
         EXISTS (SELECT 1 FROM dgroup_members m WHERE m.dgroup_id = g.id AND m.attendee_id = $2) AS joined,
         EXISTS (SELECT 1 FROM join_requests r WHERE r.target_id = g.id AND r.attendee_id = $2 AND r.status = 'pending') AS requested
       FROM dgroups g LEFT JOIN attendees a ON a.id = g.leader_attendee_id
       WHERE g.leader_attendee_id IS DISTINCT FROM $2
         AND (g.branch_id = $1 OR g.id = (SELECT dgroup_id FROM dgroup_members WHERE attendee_id = $2)) ORDER BY lower(g.name), g.id`,
      [ctx.actor.homeBranchId, ctx.actor.attendeeId],
    );
  }

  join(ctx: Ctx, id: string | null) {
    return this.change(async (q) => {
      const attendeeId = await this.me(q, ctx);
      const from = await this.groupOf(q, attendeeId);
      if (from === (id ?? undefined)) return;
      if (id) {
        // Someone from elsewhere is added by the leader, who then knows them.
        const here = await q('SELECT 1 FROM dgroups WHERE id = $1 AND branch_id = $2', [
          id,
          ctx.actor.homeBranchId,
        ]);
        if (!here.length) throw new AppError('NOT_FOUND');
        const above = await this.above(q, id);
        if (above.some((g) => g.leaderId === attendeeId)) throw new AppError('DGROUP_LOOP');
        // Joining waits for the leader, or someone who manages D-groups there, to accept.
        await q(
          `INSERT INTO join_requests (id, kind, target_id, attendee_id) VALUES ($1, 'dgroup', $2, $3) ON CONFLICT DO NOTHING`,
          [uuidv7(), id, attendeeId],
        );
        const [group] = await q<{ leaderId: string | null; name: string }>(
          'SELECT leader_attendee_id AS leader_id, name FROM dgroups WHERE id = $1',
          [id],
        );
        if (group?.leaderId)
          await notify(
            q,
            group.leaderId,
            `Someone asked to join ${group.name}`,
            'Answer under Events, Mine.',
            '/events?view=mine',
          );
      } else {
        await q('DELETE FROM dgroup_members WHERE attendee_id = $1', [attendeeId]);
        await q(
          `UPDATE join_requests SET status = 'cancelled' WHERE kind = 'dgroup' AND attendee_id = $1 AND status = 'pending'`,
          [attendeeId],
        );
      }
      await audit(q, ctx, id ? 'dgroup.join_requested' : 'dgroup.left', 'dgroup', id ?? from!, {
        after: { attendeeId, movedFrom: from },
      });
    });
  }

  private place(q: Query, attendeeId: string, id: string) {
    return q(
      `INSERT INTO dgroup_members (attendee_id, dgroup_id) VALUES ($1, $2)
       ON CONFLICT (attendee_id) DO UPDATE SET dgroup_id = $2, joined_at = now()`,
      [attendeeId, id],
    );
  }

  /** It belongs to the leader's own satellite. */
  create(ctx: Ctx, body: Parsed<'saveDgroup'>) {
    return this.change(async (q) => {
      const { access, attendeeId } = ctx.actor;
      const leaderId = body.leaderId ?? (await this.me(q, ctx));
      const others = leaderId !== attendeeId;
      if (others && !access.holdsAny(['dgroup.manage'])) throw new AppError('FORBIDDEN');
      const branchId = await this.assertActive(q, leaderId);
      if (others && !access.can('dgroup.manage', branchId)) throw new AppError('ID_NOT_FOUND');
      const id = uuidv7();
      // A new D-group has no members yet, so it cannot close a loop.
      await q(
        `INSERT INTO dgroups (id, name, meeting, leader_attendee_id, created_by, branch_id) VALUES ($1, $2, $3, $4, $5, $6)`,
        [id, body.name, body.meeting, leaderId, ctx.actor.id, branchId],
      );
      await audit(q, ctx, 'dgroup.created', 'dgroup', id, { after: { ...body, leaderId, branchId } });
      return { id };
    });
  }

  update(ctx: Ctx, id: string, body: Parsed<'saveDgroup'>) {
    return this.change(async (q) => {
      const { name, meeting, leaderId, branchId } = await this.own(q, ctx, id);
      const { access } = ctx.actor;
      const newLeader = body.leaderId ?? leaderId;
      if (newLeader && newLeader !== leaderId) {
        if (!access.can('dgroup.manage', branchId)) throw new AppError('FORBIDDEN');
        await this.assertActive(q, newLeader);
        const parent = await this.groupOf(q, newLeader);
        if (parent && (await this.above(q, parent)).some((g) => g.id === id))
          throw new AppError('DGROUP_LOOP');
      }
      if (body.branchId && body.branchId !== branchId) {
        if (!access.can('dgroup.manage', branchId)) throw new AppError('FORBIDDEN');
        const branch = await q(`SELECT 1 FROM branches WHERE id = $1 AND is_active AND kind = 'satellite'`, [
          body.branchId,
        ]);
        if (!branch.length || !access.can('dgroup.manage', body.branchId)) throw new AppError('NOT_FOUND');
      }
      await q(
        'UPDATE dgroups SET name = $2, meeting = $3, leader_attendee_id = $4, branch_id = COALESCE($5, branch_id) WHERE id = $1',
        [id, body.name, body.meeting, newLeader, body.branchId ?? null],
      );
      await audit(q, ctx, 'dgroup.updated', 'dgroup', id, {
        before: { name, meeting, leaderId, branchId },
        after: { ...body, leaderId: newLeader },
      });
    });
  }

  delete(ctx: Ctx, id: string) {
    return this.change(async (q) => {
      const { name, meeting, leaderId, branchId } = await this.own(q, ctx, id);
      const members = await q<{ attendeeId: string }>(
        'DELETE FROM dgroup_members WHERE dgroup_id = $1 RETURNING attendee_id',
        [id],
      );
      // Before it is gone, so the log still finds its satellite.
      await audit(q, ctx, 'dgroup.deleted', 'dgroup', id, {
        before: { name, meeting, leaderId, branchId, memberIds: members.map((m) => m.attendeeId) },
      });
      await q('DELETE FROM dgroups WHERE id = $1', [id]);
    });
  }

  /** They asked themselves, so this is joining as they used to, once the leader or a manager says yes. */
  acceptJoin(ctx: Ctx, id: string, attendeeId: string) {
    return this.change(async (q) => {
      await this.own(q, ctx, id);
      await this.assertActive(q, attendeeId);
      const from = await this.groupOf(q, attendeeId);
      if (from === id) return;
      if ((await this.above(q, id)).some((g) => g.leaderId === attendeeId)) throw new AppError('DGROUP_LOOP');
      await this.place(q, attendeeId, id);
      // One D-group at a time, so their other requests lapse.
      await q(
        `UPDATE join_requests SET status = 'cancelled' WHERE kind = 'dgroup' AND attendee_id = $1 AND target_id <> $2 AND status = 'pending'`,
        [attendeeId, id],
      );
      await audit(q, ctx, 'dgroup.joined', 'dgroup', id, { after: { attendeeId, movedFrom: from } });
    });
  }

  addMember(ctx: Ctx, id: string, { attendeeId, credential, move }: Parsed<'addDgroupMember'>) {
    return this.change(async (q) => {
      const { branchId } = await this.own(q, ctx, id);
      await this.assertActive(q, attendeeId);
      // Adding someone brings in every group below them, so a leader cannot pull in people from another tree.
      const foreign = await q(
        `${MINE} SELECT 1 FROM dgroups g WHERE g.leader_attendee_id = $3 AND NOT ${VISIBLE} LIMIT 1`,
        [...this.scope(ctx), attendeeId],
      );
      if (foreign.length)
        throw new AppError('FORBIDDEN', {
          title:
            'This person already leads a D-group. They can join by themselves, or an administrator can add them.',
        });
      const from = await this.groupOf(q, attendeeId);
      if (from) {
        const [current] = await q<DgroupSummary>(`${SELECT} WHERE g.id = $3 AND ${VISIBLE}`, [
          ...this.scope(ctx),
          from,
        ]);
        if (from === id || !move || !current?.canEdit) throw new AppError('ALREADY_IN_DGROUP');
      }
      if ((await this.above(q, id)).some((g) => g.leaderId === attendeeId)) throw new AppError('DGROUP_LOOP');
      // A leader may register their members for events, so nobody becomes one without their own card.
      if (!from && !ctx.actor.access.can('dgroup.manage', branchId)) {
        const card = await this.attendees.resolveScanned(q, credential ?? '');
        if (card.id !== attendeeId) throw new AppError('ID_NOT_FOUND');
      }
      await this.place(q, attendeeId, id);
      await audit(q, ctx, 'dgroup.member_added', 'dgroup', id, { after: { attendeeId, movedFrom: from } });
    });
  }

  removeMember(ctx: Ctx, id: string, attendeeId: string) {
    return this.change(async (q) => {
      await this.own(q, ctx, id);
      const rows = await q(
        'DELETE FROM dgroup_members WHERE dgroup_id = $1 AND attendee_id = $2 RETURNING attendee_id',
        [id, attendeeId],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'dgroup.member_removed', 'dgroup', id, { before: { attendeeId } });
    });
  }

  async meetings(ctx: Ctx, id: string) {
    await this.own(this.db.query, ctx, id);
    return this.db.query<DgroupMeeting>(
      `SELECT m.id, m.met_at, m.topic, m.notes, u.full_name AS recorded_by,
         ARRAY(SELECT attendee_id FROM dgroup_meeting_people WHERE meeting_id = m.id) AS attendee_ids
       FROM dgroup_meetings m LEFT JOIN users u ON u.id = m.created_by
       WHERE m.dgroup_id = $1 ORDER BY m.met_at DESC, m.id DESC LIMIT 200`,
      [id],
    );
  }

  saveMeeting(ctx: Ctx, id: string, meetingId: string | null, body: Parsed<'dgroupMeeting'>) {
    return this.db.tx(async (q) => {
      await this.own(q, ctx, id);
      if (Date.parse(body.metAt) > Date.now() + 86_400_000)
        throw new AppError('VALIDATION_FAILED', { fields: { metAt: 'This meeting has not happened yet.' } });
      if (meetingId) {
        const found = await q('SELECT 1 FROM dgroup_meetings WHERE id = $1 AND dgroup_id = $2 FOR UPDATE', [
          meetingId,
          id,
        ]);
        if (!found.length) throw new AppError('NOT_FOUND');
      }
      const attendeeIds = [...new Set(body.attendeeIds)];
      // Whoever has left the D-group since then stays on the meetings they came to.
      const known = await q(
        `SELECT attendee_id FROM dgroup_members WHERE dgroup_id = $1 AND attendee_id = ANY($3)
         UNION SELECT leader_attendee_id FROM dgroups WHERE id = $1 AND leader_attendee_id = ANY($3)
         UNION SELECT attendee_id FROM dgroup_meeting_people WHERE meeting_id = $2 AND attendee_id = ANY($3)`,
        [id, meetingId, attendeeIds],
      );
      if (known.length !== attendeeIds.length)
        throw new AppError('VALIDATION_FAILED', {
          fields: { attendeeIds: 'Choose only people from this D-group.' },
        });
      const savedId = meetingId ?? uuidv7();
      await q(
        `INSERT INTO dgroup_meetings (id, dgroup_id, met_at, topic, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET met_at = $3, topic = $4, notes = $5`,
        [savedId, id, body.metAt, body.topic, body.notes, ctx.actor.id],
      );
      await q('DELETE FROM dgroup_meeting_people WHERE meeting_id = $1', [savedId]);
      await q('INSERT INTO dgroup_meeting_people SELECT $1, unnest($2::uuid[])', [savedId, attendeeIds]);
      // The topic and notes stay out of the log, because leaders may write about people there.
      await audit(q, ctx, meetingId ? 'dgroup.meeting_updated' : 'dgroup.meeting_logged', 'dgroup', id, {
        after: { meetingId: savedId, metAt: body.metAt, attendeeIds },
      });
      return { id: savedId };
    });
  }

  deleteMeeting(ctx: Ctx, id: string, meetingId: string) {
    return this.db.tx(async (q) => {
      await this.own(q, ctx, id);
      const [before] = await q<{ metAt: Date }>(
        'DELETE FROM dgroup_meetings WHERE id = $1 AND dgroup_id = $2 RETURNING met_at',
        [meetingId, id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'dgroup.meeting_deleted', 'dgroup', id, { before: { meetingId, ...before } });
    });
  }
}
