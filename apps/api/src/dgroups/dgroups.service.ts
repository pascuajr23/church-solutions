import { Inject, Injectable } from '@nestjs/common';
import type { Dgroup, DgroupSummary, Parsed } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { isMinor } from '../lib/people.js';
import type { Ctx } from '../lib/route.js';

/** $1: may manage every D-group. $2: the signed-in user, who otherwise sees the ones they lead and all below. */
const SELECT = `WITH RECURSIVE me AS (SELECT attendee_id FROM users WHERE id = $2),
  visible AS (
    SELECT id FROM dgroups WHERE $1 OR leader_attendee_id = (SELECT attendee_id FROM me)
    UNION
    SELECT below.id FROM visible v JOIN dgroup_members m ON m.dgroup_id = v.id JOIN dgroups below ON below.leader_attendee_id = m.attendee_id)
  SELECT g.id, g.name, g.meeting, g.branch_id, b.name AS branch_name, g.leader_attendee_id AS leader_id,
    a.first_name || ' ' || a.last_name AS leader_name,
    (SELECT count(*)::int FROM dgroup_members m WHERE m.dgroup_id = g.id) AS member_count,
    (SELECT m.dgroup_id FROM dgroup_members m JOIN visible p ON p.id = m.dgroup_id WHERE m.attendee_id = g.leader_attendee_id) AS parent_id,
    ($1 OR g.leader_attendee_id = (SELECT attendee_id FROM me)) IS TRUE AS can_edit
  FROM visible JOIN dgroups g USING (id) JOIN branches b ON b.id = g.branch_id LEFT JOIN attendees a ON a.id = g.leader_attendee_id`;

@Injectable()
export class DgroupsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private scope(ctx: Ctx) {
    return [ctx.actor.permissions.has('dgroup.manage'), ctx.actor.id];
  }

  list(ctx: Ctx) {
    return this.db.query<DgroupSummary>(`${SELECT} ORDER BY lower(g.name), g.id`, this.scope(ctx));
  }

  private async find(q: Query, ctx: Ctx, id: string) {
    const [group] = await q<DgroupSummary>(`${SELECT} WHERE g.id = $3`, [...this.scope(ctx), id]);
    if (!group) throw new AppError('NOT_FOUND');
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

  /** One change to the tree at a time: two moves that are fine alone could close a loop together. */
  private change<T>(fn: (q: Query) => Promise<T>) {
    return this.db.tx(async (q) => {
      await q(`SELECT pg_advisory_xact_lock(hashtextextended('dgroups', 0))`);
      return fn(q);
    });
  }

  private async assertActive(q: Query, attendeeId: string) {
    const rows = await q(`SELECT 1 FROM attendees WHERE id = $1 AND status = 'active' FOR KEY SHARE`, [
      attendeeId,
    ]);
    if (!rows.length) throw new AppError('ID_NOT_FOUND');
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

  create(ctx: Ctx, body: Parsed<'saveDgroup'>) {
    return this.change(async (q) => {
      await this.assertActive(q, body.leaderId);
      const id = uuidv7();
      // A new D-group has no members yet, so it cannot close a loop.
      const rows = await q(
        `INSERT INTO dgroups (id, name, meeting, leader_attendee_id, created_by, branch_id)
         SELECT $1, $2, $3, $4, $5, id FROM branches
         WHERE is_active AND ($6::uuid IS NULL OR id = $6) ORDER BY created_at LIMIT 1 RETURNING id`,
        [id, body.name, body.meeting, body.leaderId, ctx.actor.id, body.branchId ?? null],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'dgroup.created', 'dgroup', id, { after: body });
      return { id };
    });
  }

  update(ctx: Ctx, id: string, body: Parsed<'saveDgroup'>) {
    return this.change(async (q) => {
      const { name, meeting, leaderId, branchId } = await this.find(q, ctx, id);
      if (body.leaderId !== leaderId) {
        await this.assertActive(q, body.leaderId);
        const parent = await this.groupOf(q, body.leaderId);
        if (parent && (await this.above(q, parent)).some((g) => g.id === id))
          throw new AppError('DGROUP_LOOP');
      }
      if (body.branchId) {
        const branch = await q('SELECT 1 FROM branches WHERE id = $1', [body.branchId]);
        if (!branch.length) throw new AppError('NOT_FOUND');
      }
      await q(
        'UPDATE dgroups SET name = $2, meeting = $3, leader_attendee_id = $4, branch_id = COALESCE($5, branch_id) WHERE id = $1',
        [id, body.name, body.meeting, body.leaderId, body.branchId ?? null],
      );
      await audit(q, ctx, 'dgroup.updated', 'dgroup', id, {
        before: { name, meeting, leaderId, branchId },
        after: body,
      });
    });
  }

  delete(ctx: Ctx, id: string) {
    return this.change(async (q) => {
      const { name, meeting, leaderId, branchId } = await this.find(q, ctx, id);
      const members = await q<{ attendeeId: string }>(
        'DELETE FROM dgroup_members WHERE dgroup_id = $1 RETURNING attendee_id',
        [id],
      );
      await q('DELETE FROM dgroups WHERE id = $1', [id]);
      await audit(q, ctx, 'dgroup.deleted', 'dgroup', id, {
        before: { name, meeting, leaderId, branchId, memberIds: members.map((m) => m.attendeeId) },
      });
    });
  }

  addMember(ctx: Ctx, id: string, { attendeeId, move }: Parsed<'addDgroupMember'>) {
    return this.change(async (q) => {
      if (!(await this.find(q, ctx, id)).canEdit) throw new AppError('FORBIDDEN');
      await this.assertActive(q, attendeeId);
      // Adding someone brings in every group below them, so a leader cannot pull in people from another tree.
      const visible = (await q<DgroupSummary>(SELECT, this.scope(ctx))).map((g) => g.id);
      const led = await q<{ id: string }>('SELECT id FROM dgroups WHERE leader_attendee_id = $1', [
        attendeeId,
      ]);
      if (led.some((g) => !visible.includes(g.id)))
        throw new AppError('FORBIDDEN', {
          title: 'This person already leads a D-group. Ask an administrator to add them.',
        });
      const from = await this.groupOf(q, attendeeId);
      if (from) {
        const [current] = await q<DgroupSummary>(`${SELECT} WHERE g.id = $3`, [...this.scope(ctx), from]);
        if (from === id || !move || !current?.canEdit) throw new AppError('ALREADY_IN_DGROUP');
      }
      if ((await this.above(q, id)).some((g) => g.leaderId === attendeeId)) throw new AppError('DGROUP_LOOP');
      await q(
        `INSERT INTO dgroup_members (attendee_id, dgroup_id) VALUES ($1, $2)
         ON CONFLICT (attendee_id) DO UPDATE SET dgroup_id = $2, joined_at = now()`,
        [attendeeId, id],
      );
      await audit(q, ctx, 'dgroup.member_added', 'dgroup', id, { after: { attendeeId, movedFrom: from } });
    });
  }

  removeMember(ctx: Ctx, id: string, attendeeId: string) {
    return this.change(async (q) => {
      if (!(await this.find(q, ctx, id)).canEdit) throw new AppError('FORBIDDEN');
      const rows = await q(
        'DELETE FROM dgroup_members WHERE dgroup_id = $1 AND attendee_id = $2 RETURNING attendee_id',
        [id, attendeeId],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'dgroup.member_removed', 'dgroup', id, { before: { attendeeId } });
    });
  }
}
