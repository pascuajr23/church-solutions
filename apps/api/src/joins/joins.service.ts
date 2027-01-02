import { Inject, Injectable } from '@nestjs/common';
import type { JoinRequest, OpenMinistry, Parsed } from '@church/api-contract';
import { DgroupsService } from '../dgroups/dgroups.service.js';
import { limitedMinistriesByStage } from '../lib/access.js';
import { audit } from '../lib/audit.js';
import { Db, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import type { Ctx } from '../lib/route.js';
import { MinistriesService } from '../ministries/ministries.service.js';

/** Who may answer request r: the D-group's leader or the ministry's head, or who manages them at that place. */
const ANSWERS = `(
  (r.kind = 'dgroup' AND EXISTS (SELECT 1 FROM dgroups g WHERE g.id = r.target_id
     AND (g.leader_attendee_id = $1 OR g.branch_id = ANY($2))))
  OR (r.kind = 'ministry' AND EXISTS (SELECT 1 FROM ministries m WHERE m.id = r.target_id
     AND (m.branch_id = ANY($3) OR m.id = ANY($4) OR ${limitedMinistriesByStage('m', '$5')} OR EXISTS (SELECT 1 FROM ministry_members h WHERE h.ministry_id = m.id AND h.attendee_id = $1 AND h.is_head)))))`;
const COLUMNS = `r.id, r.kind, r.target_id, COALESCE((SELECT name FROM dgroups WHERE id = r.target_id), (SELECT name FROM ministries WHERE id = r.target_id)) AS target_name,
  r.attendee_id, a.first_name || ' ' || a.last_name AS name, a.church_id, r.roles, r.message, r.requested_at
  FROM join_requests r JOIN attendees a ON a.id = r.attendee_id`;

@Injectable()
export class JoinsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(DgroupsService) private readonly dgroups: DgroupsService,
    @Inject(MinistriesService) private readonly ministries: MinistriesService,
  ) {}

  private me(ctx: Ctx) {
    if (!ctx.actor.attendeeId) throw new AppError('ACCOUNT_NOT_LINKED');
    return ctx.actor.attendeeId;
  }

  toAnswer(ctx: Ctx) {
    const { access, attendeeId } = ctx.actor;
    return this.db.query<JoinRequest>(
      `SELECT ${COLUMNS} WHERE r.status = 'pending' AND a.status = 'active' AND ${ANSWERS} ORDER BY r.requested_at`,
      [
        attendeeId,
        access.units('dgroup.manage'),
        access.units('ministry.manage'),
        access.limitedMinistries('ministry.manage'),
        access.ministryStageLimits('ministry.manage'),
      ],
    );
  }

  mine(ctx: Ctx) {
    return this.db.query<JoinRequest>(
      `SELECT ${COLUMNS} WHERE r.status = 'pending' AND r.attendee_id = $1 ORDER BY r.requested_at`,
      [this.me(ctx)],
    );
  }

  directory(ctx: Ctx) {
    return this.db.query<OpenMinistry>(
      `SELECT m.id, m.name, b.name AS branch_name,
         COALESCE((SELECT array_agg(r.name ORDER BY r.position) FROM ministry_roles r WHERE r.ministry_id = m.id), '{}') AS roles,
         COALESCE((SELECT array_agg(a.first_name || ' ' || a.last_name ORDER BY a.last_name) FROM ministry_members h
           JOIN attendees a ON a.id = h.attendee_id WHERE h.ministry_id = m.id AND h.is_head), '{}') AS heads,
         EXISTS (SELECT 1 FROM ministry_members x WHERE x.ministry_id = m.id AND x.attendee_id = $2) AS joined,
         EXISTS (SELECT 1 FROM join_requests r WHERE r.target_id = m.id AND r.attendee_id = $2 AND r.status = 'pending') AS requested
       FROM ministries m JOIN branches b ON b.id = m.branch_id WHERE m.branch_id = ANY($1) ORDER BY lower(m.name), lower(b.name)`,
      [ctx.actor.access.around, ctx.actor.attendeeId || null],
    );
  }

  /** Ministries of their own satellite and the places above it. */
  joinMinistry(ctx: Ctx, id: string, { roles, message }: Parsed<'joinMinistry'>) {
    const attendeeId = this.me(ctx);
    return this.db.tx(async (q) => {
      const [ministry] = await q<{ name: string; roles: string[] }>(
        `SELECT m.name, COALESCE((SELECT array_agg(r.name) FROM ministry_roles r WHERE r.ministry_id = m.id), '{}') AS roles
         FROM ministries m WHERE m.id = $1 AND m.branch_id = ANY($2)`,
        [id, ctx.actor.access.around],
      );
      if (!ministry) throw new AppError('NOT_FOUND');
      const known = ministry.roles.map((r) => r.toLowerCase());
      if (!roles.every((r) => known.includes(r.toLowerCase())))
        throw new AppError('VALIDATION_FAILED', {
          fields: { roles: 'This ministry does not have that role.' },
        });
      await q(
        `INSERT INTO join_requests (id, kind, target_id, attendee_id, roles, message) VALUES ($1, 'ministry', $2, $3, $4, $5)
         ON CONFLICT (kind, target_id, attendee_id) WHERE status = 'pending' DO UPDATE SET roles = $4, message = $5`,
        [uuidv7(), id, attendeeId, roles, message || null],
      );
      const heads = await q<{ attendeeId: string }>(
        'SELECT attendee_id FROM ministry_members WHERE ministry_id = $1 AND is_head AND attendee_id <> $2',
        [id, attendeeId],
      );
      for (const h of heads)
        await notify(
          q,
          h.attendeeId,
          `Someone asked to join ${ministry.name}`,
          'Answer under Events, Mine.',
          '/events?view=mine',
        );
      await audit(q, ctx, 'ministry.join_requested', 'ministry', id, { after: { attendeeId, roles } });
    });
  }

  async cancel(ctx: Ctx, id: string) {
    const done = await this.db.query(
      `UPDATE join_requests SET status = 'cancelled' WHERE id = $1 AND attendee_id = $2 AND status = 'pending' RETURNING id`,
      [id, this.me(ctx)],
    );
    if (!done.length) throw new AppError('NOT_FOUND');
  }

  /** Accepting adds them the usual way, with every check the D-group or ministry makes itself. */
  async decide(ctx: Ctx, id: string, approve: boolean) {
    const { access, attendeeId } = ctx.actor;
    // Atomically claim the pending request first so concurrent approve/decline calls cannot both proceed.
    const request = await this.db.tx(async (q) => {
      const [found] = await q<JoinRequest>(
        `SELECT ${COLUMNS} WHERE r.id = $6 AND r.status = 'pending' AND a.status = 'active' AND ${ANSWERS} FOR UPDATE OF r`,
        [
          attendeeId,
          access.units('dgroup.manage'),
          access.units('ministry.manage'),
          access.limitedMinistries('ministry.manage'),
          access.ministryStageLimits('ministry.manage'),
          id,
        ],
      );
      if (!found) throw new AppError('NOT_FOUND');
      await q(`UPDATE join_requests SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [
        id,
        approve ? 'accepted' : 'declined',
        ctx.actor.id,
      ]);
      return found;
    });
    if (approve) {
      try {
        if (request.kind === 'dgroup')
          await this.dgroups.acceptJoin(ctx, request.targetId, request.attendeeId);
        if (request.kind === 'ministry') {
          const [before] = await this.db.query<{ roles: string[] }>(
            'SELECT roles FROM ministry_members WHERE ministry_id = $1 AND attendee_id = $2',
            [request.targetId, request.attendeeId],
          );
          const roles = [...new Set([...(before?.roles ?? []), ...request.roles])];
          await this.ministries.setMember(ctx, request.targetId, { attendeeId: request.attendeeId, roles });
        }
      } catch (e) {
        await this.db.query(
          `UPDATE join_requests SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = $1`,
          [id],
        );
        throw e;
      }
    }
    await this.db.tx(async (q) => {
      await notify(
        q,
        request.attendeeId,
        approve
          ? `You are now in ${request.targetName}`
          : `Your request to join ${request.targetName} was declined`,
        null,
        '/events?view=mine',
      );
      await audit(q, ctx, approve ? 'join.accepted' : 'join.declined', request.kind, request.targetId, {
        after: { attendeeId: request.attendeeId },
      });
    });
  }
}
