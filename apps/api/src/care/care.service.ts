import { Inject, Injectable } from '@nestjs/common';
import type { CareNote, CareRequest, MyCareRequest, Parsed } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, type Query, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { notify } from '../lib/notify.js';
import type { Ctx } from '../lib/route.js';

/** Request c is for the care team where they care, or for pastors where they may read private ones. */
const SEES = `((c.privacy = 'team' AND c.branch_id = ANY($1)) OR c.branch_id = ANY($2))`;
const COLUMNS = `c.id, c.kind, c.body, c.privacy, c.status, c.created_at, c.attendee_id, a.first_name || ' ' || a.last_name AS name,
  a.church_id, a.phone, b.name AS branch_name, c.notes, c.updated_at, u.full_name AS updated_by
  FROM care_requests c JOIN attendees a ON a.id = c.attendee_id JOIN branches b ON b.id = c.branch_id
  LEFT JOIN users u ON u.id = c.updated_by`;

/** The words of a request are never written to the audit log, only that it happened. */
@Injectable()
export class CareService {
  constructor(@Inject(Db) private readonly db: Db) {}

  private scope(ctx: Ctx) {
    const { access } = ctx.actor;
    return [access.units('care.manage'), access.units('care.private')];
  }

  mine(ctx: Ctx) {
    return this.db.query<MyCareRequest>(
      `SELECT id, kind, body, privacy, status, created_at FROM care_requests WHERE attendee_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [ctx.actor.attendeeId || null],
    );
  }

  private async insert(q: Query, ctx: Ctx, attendeeId: string, branchId: string, body: Parsed<'myCare'>) {
    const id = uuidv7();
    await q(
      `INSERT INTO care_requests (id, branch_id, attendee_id, kind, body, privacy, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
      [id, branchId, attendeeId, body.kind, body.body, body.privacy, ctx.actor.id],
    );
    await audit(q, ctx, 'care.requested', 'care_request', id, {
      after: { kind: body.kind, privacy: body.privacy },
    });
    return { id };
  }

  /** Goes to their own satellite. */
  send(ctx: Ctx, body: Parsed<'myCare'>) {
    if (!ctx.actor.attendeeId) throw new AppError('ACCOUNT_NOT_LINKED');
    return this.db.tx(async (q) => {
      const [me] = await q<{ branchId: string }>(
        `SELECT branch_id FROM attendees WHERE id = $1 AND status = 'active'`,
        [ctx.actor.attendeeId],
      );
      if (!me) throw new AppError('ACCOUNT_NOT_LINKED');
      return this.insert(q, ctx, ctx.actor.attendeeId, me.branchId, body);
    });
  }

  /** For someone at a place the user cares for. A pastors-only one needs the right to read those. */
  log(ctx: Ctx, { attendeeId, ...body }: Parsed<'logCare'>) {
    return this.db.tx(async (q) => {
      const [person] = await q<{ branchId: string }>(
        `SELECT branch_id FROM attendees WHERE id = $1 AND status = 'active'`,
        [attendeeId],
      );
      const { access } = ctx.actor;
      if (!person || !access.can('care.manage', person.branchId)) throw new AppError('ID_NOT_FOUND');
      if (body.privacy === 'pastors' && !access.can('care.private', person.branchId))
        throw new AppError('FORBIDDEN');
      return this.insert(q, ctx, attendeeId, person.branchId, body);
    });
  }

  /** Notes are read like requests: the Care Team's where they care, pastors-only ones where one may read private care. */
  private notes(where: string, params: unknown[], ctx: Ctx) {
    return this.db.query<CareNote>(
      `SELECT c.id, c.attendee_id, a.first_name || ' ' || a.last_name AS name, c.body, c.privacy, c.follow_up_on::text,
         c.followed_up_at, u.full_name AS written_by, c.written_at
       FROM care_notes c JOIN attendees a ON a.id = c.attendee_id JOIN users u ON u.id = c.written_by
       WHERE ${SEES} AND ${where}`,
      [...this.scope(ctx), ...params],
    );
  }

  notesOf(ctx: Ctx, attendeeId: string) {
    return this.notes('c.attendee_id = $3 ORDER BY c.written_at DESC LIMIT 200', [attendeeId], ctx);
  }

  due(ctx: Ctx) {
    return this.notes(
      `c.followed_up_at IS NULL AND c.follow_up_on <= current_date + 7 AND a.status = 'active' ORDER BY c.follow_up_on LIMIT 200`,
      [],
      ctx,
    );
  }

  /** The words are never audited, only that a note was written. */
  addNote(ctx: Ctx, attendeeId: string, body: Parsed<'careNote'>) {
    return this.db.tx(async (q) => {
      const [person] = await q<{ branchId: string }>(
        `SELECT branch_id FROM attendees WHERE id = $1 AND status = 'active'`,
        [attendeeId],
      );
      const { access } = ctx.actor;
      if (!person || !access.can('care.manage', person.branchId)) throw new AppError('NOT_FOUND');
      if (body.privacy === 'pastors' && !access.can('care.private', person.branchId))
        throw new AppError('FORBIDDEN');
      const id = uuidv7();
      await q(
        `INSERT INTO care_notes (id, attendee_id, branch_id, body, privacy, follow_up_on, written_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [id, attendeeId, person.branchId, body.body, body.privacy, body.followUpOn, ctx.actor.id],
      );
      await audit(q, ctx, 'care.note_written', 'attendee', attendeeId, { after: { privacy: body.privacy } });
      return { id };
    });
  }

  noteDone(ctx: Ctx, id: string) {
    return this.db.tx(async (q) => {
      const rows = await q(
        `UPDATE care_notes c SET followed_up_at = now() WHERE c.id = $3 AND ${SEES} AND followed_up_at IS NULL RETURNING attendee_id`,
        [...this.scope(ctx), id],
      );
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'care.note_followed_up', 'care_note', id);
    });
  }

  list(ctx: Ctx, done?: string) {
    return this.db.query<CareRequest>(
      `SELECT ${COLUMNS} WHERE ${SEES} AND (c.status <> 'closed' OR $3) AND a.status = 'active'
       ORDER BY c.status = 'closed', c.created_at DESC LIMIT 300`,
      [...this.scope(ctx), done === '1'],
    );
  }

  /** They are told when someone followed up, never what the notes say. */
  update(ctx: Ctx, id: string, { status, notes }: Parsed<'updateCare'>) {
    return this.db.tx(async (q) => {
      const [before] = await q<{ status: string; attendeeId: string; kind: string }>(
        `SELECT c.status, c.attendee_id, c.kind FROM care_requests c WHERE c.id = $3 AND ${SEES} FOR UPDATE`,
        [...this.scope(ctx), id],
      );
      if (!before) throw new AppError('NOT_FOUND');
      await q(
        `UPDATE care_requests SET status = $2, notes = $3, updated_by = $4, updated_at = now() WHERE id = $1`,
        [id, status, notes, ctx.actor.id],
      );
      if (status !== before.status && (status === 'praying' || status === 'followed_up'))
        await notify(
          q,
          before.attendeeId,
          status === 'praying'
            ? `The church is praying for your ${before.kind === 'prayer' ? 'request' : 'need'}`
            : 'Someone from the church followed up on your request',
          null,
          '/events?view=mine',
        );
      await audit(q, ctx, 'care.updated', 'care_request', id, {
        before: { status: before.status },
        after: { status },
      });
    });
  }
}
