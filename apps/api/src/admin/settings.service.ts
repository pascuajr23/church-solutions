import { Inject, Injectable } from '@nestjs/common';
import type { AuditEntry, Booking, Branch, Location, Parsed, PublicSettings } from '@church/api-contract';
import { AuthService } from '../auth/auth.service.js';
import { audit } from '../lib/audit.js';
import { Db, PAGE_SIZE, type Query, toPage, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

@Injectable()
export class SettingsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async settings(): Promise<PublicSettings> {
    return (
      await this.db.query<PublicSettings>(
        'SELECT church_name, about, privacy_notice, privacy_contact, terms, notice_version, pickup_min_age FROM settings',
      )
    )[0]!;
  }

  async updateSettings(ctx: Ctx, body: Parsed<'settings'>) {
    const before = await this.settings();
    await this.db.tx(async (q) => {
      await q(
        `UPDATE settings SET church_name = $1, privacy_notice = $2, privacy_contact = $3, about = COALESCE($4, about),
           terms = COALESCE($5, terms), notice_version = notice_version + (privacy_notice <> $2)::int,
           pickup_min_age = COALESCE($6, pickup_min_age)`,
        [
          body.churchName,
          body.privacyNotice,
          body.privacyContact,
          body.about ?? null,
          body.terms ?? null,
          body.pickupMinAge ?? null,
        ],
      );
      await audit(q, ctx, 'settings.updated', 'settings', null, { before, after: body });
    });
  }

  /** Their own satellite and the places where they have a role, so nobody sees satellites they do not work with. */
  branches({ actor }: Ctx) {
    return this.db.query<Branch>(
      `SELECT id, code, name, is_active, kind, parent_id, address, contact, dgroup_warning_months FROM branches WHERE id = ANY($1)
       ORDER BY (SELECT count(*) FROM branch_tree t WHERE t.descendant_id = branches.id), created_at`,
      [[...actor.access.places(), actor.homeBranchId]],
    );
  }

  createBranch(ctx: Ctx, body: Parsed<'createBranch'>) {
    if (!ctx.actor.access.can('branch.manage', body.parentId)) throw new AppError('NOT_FOUND');
    return this.db
      .tx(async (q) => {
        const id = uuidv7();
        await q('INSERT INTO branches (id, code, name, kind, parent_id) VALUES ($1, $2, $3, $4, $5)', [
          id,
          body.code,
          body.name,
          body.kind,
          body.parentId,
        ]);
        if (body.kind === 'satellite') await q('SELECT add_default_ministries($1)', [id]);
        await audit(q, ctx, 'branch.created', 'branch', id, { after: body });
        return { id };
      })
      .finally(() => this.auth.branchesChanged());
  }

  updateBranch(ctx: Ctx, id: string, body: Parsed<'updateBranch'>) {
    const { access } = ctx.actor;
    return this.db
      .tx(async (q) => {
        const [before] = await q<Branch>(
          'SELECT name, code, address, contact, dgroup_warning_months, is_active, kind, parent_id FROM branches WHERE id = $1 FOR UPDATE',
          [id],
        );
        if (!before) throw new AppError('NOT_FOUND');
        const next = {
          isActive: body.isActive ?? before.isActive,
          kind: body.kind ?? before.kind,
          parentId: body.parentId ?? before.parentId,
        };
        const moved = next.kind !== before.kind || next.parentId !== before.parentId;
        // The place someone manages is itself placed by whoever manages the one above it.
        if (
          moved &&
          (before.kind === 'church' ||
            !access.can('branch.manage', before.parentId) ||
            !access.can('branch.manage', next.parentId))
        )
          throw new AppError('FORBIDDEN');
        // A satellite administrator may take the satellites under theirs out of use, but not their own.
        if (
          next.isActive !== before.isActive &&
          (before.kind === 'church' ||
            !(access.can('branch.manage', before.parentId) || access.can('branch.settings', before.parentId)))
        )
          throw new AppError('FORBIDDEN');
        if (next.kind === 'hub' && before.kind === 'satellite') {
          const people = await q('SELECT 1 FROM attendees WHERE branch_id = $1 LIMIT 1', [id]);
          if (people.length)
            throw new AppError('CONFLICT', {
              title:
                'People belong to this satellite, so it stays one. Place other satellites under it instead.',
            });
        }
        await q(
          `UPDATE branches SET name = $2, address = $3, contact = $4, dgroup_warning_months = $5, is_active = $6, kind = $7, parent_id = $8, code = $9 WHERE id = $1`,
          [
            id,
            body.name,
            body.address,
            body.contact,
            body.dgroupWarningMonths,
            next.isActive,
            next.kind,
            next.parentId,
            body.code ?? before.code,
          ],
        );
        if (next.kind === 'satellite' && before.kind === 'hub')
          await q('SELECT add_default_ministries($1)', [id]);
        await audit(q, ctx, 'branch.updated', 'branch', id, { before, after: body });
      })
      .finally(() => this.auth.branchesChanged());
  }

  /** Only for a place nobody uses yet: people, events, groups or places under it keep it, so take it out of use instead. */
  async deleteBranch(ctx: Ctx, id: string) {
    if (!ctx.actor.access.canEverywhere('branch.manage')) throw new AppError('FORBIDDEN');
    await this.db
      .tx(async (q) => {
        const [before] = await q<Branch>('SELECT name, code, kind, parent_id FROM branches WHERE id = $1', [
          id,
        ]);
        if (!before || before.kind === 'church') throw new AppError('NOT_FOUND');
        try {
          await q('SELECT delete_branch($1)', [id]);
        } catch (e) {
          if ((e as { code?: string }).code !== '23503') throw e;
          throw new AppError('CONFLICT', {
            title: `${before.name} still has people, events, groups or places under it. Take it out of use instead.`,
          });
        }
        await audit(q, ctx, 'branch.deleted', 'branch', id, { before });
      })
      .finally(() => this.auth.branchesChanged());
  }

  private places({ actor: { access } }: Ctx) {
    return [...access.units('event.manage', 'location.manage', 'glc.manage'), ...access.audience];
  }

  locations(ctx: Ctx) {
    return this.db.query<Location>(
      `SELECT l.id, l.branch_id, b.name AS branch_name, l.name, l.address, l.seats, l.is_active FROM locations l JOIN branches b ON b.id = l.branch_id
       WHERE l.branch_id = ANY($1) ORDER BY lower(b.name), lower(l.name)`,
      [this.places(ctx)],
    );
  }

  /** Weekly services count on every date, also beyond the weeks already planned. */
  bookings(ctx: Ctx, from = '', to = '') {
    const [start, end] = [Date.parse(from), Date.parse(to)];
    if (!(start < end) || end - start > 400 * 86_400_000) throw new AppError('VALIDATION_FAILED');
    return takenTimes(
      this.db.query,
      new Date(start),
      new Date(end),
      ctx.actor.access.units('event.all'),
      ctx.actor.id,
      this.places(ctx),
    );
  }

  saveLocation(ctx: Ctx, id: string | null, body: Parsed<'saveLocation'>) {
    return this.db.tx(async (q) => {
      const locationId = id ?? uuidv7();
      if (id) {
        const rows = await q(
          'UPDATE locations SET name = $2, address = $3, is_active = $4, seats = $5 WHERE id = $1 RETURNING id',
          [id, body.name, body.address, body.isActive, body.seats ?? null],
        );
        if (!rows.length) throw new AppError('NOT_FOUND');
        // Finished events keep the name the place had then.
        await q(
          `UPDATE events SET location_text = concat_ws(', ', $2::text, $3::text)
           WHERE location_id = $1 AND (ends_at > now() OR (recurring AND status = 'published'))`,
          [id, body.name, body.address],
        );
        await q(
          `UPDATE glc_classes SET location_text = concat_ws(', ', $2::text, $3::text) WHERE location_id = $1 AND status = 'open'`,
          [id, body.name, body.address],
        );
      } else {
        if (!ctx.actor.access.can('location.manage', body.branchId)) throw new AppError('NOT_FOUND');
        await q(
          'INSERT INTO locations (id, branch_id, name, address, is_active, seats) VALUES ($1, $2, $3, $4, $5, $6)',
          [locationId, body.branchId, body.name, body.address, body.isActive, body.seats ?? null],
        );
      }
      await audit(q, ctx, id ? 'location.updated' : 'location.created', 'location', locationId, {
        after: body,
      });
      return { id: locationId };
    });
  }

  async auditLog(ctx: Ctx, filter: { entityId?: string; action?: string; cursor?: string }) {
    const actionPrefix = filter.action ? filter.action.replace(/[\\%_]/g, '\\$&') : null;
    const rows = await this.db.query<AuditEntry>(
      `SELECT a.id, a.created_at, u.full_name AS actor_name, action, entity_type, entity_id, reason, before_json AS before, after_json AS after
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE ($1::text IS NULL OR entity_id = $1) AND ($2::text IS NULL OR action LIKE $2 || '%' ESCAPE '\\') AND ($3::bigint IS NULL OR a.id < $3)
         AND (a.branch_id = ANY($4) OR (a.branch_id IS NULL AND $5))
       ORDER BY a.id DESC LIMIT ${PAGE_SIZE + 1}`,
      [
        filter.entityId || null,
        actionPrefix,
        /^\d{1,18}$/.test(filter.cursor ?? '') ? filter.cursor : null,
        ctx.actor.access.units('audit.read'),
        ctx.actor.access.canEverywhere('audit.read'),
      ],
    );
    return toPage(rows);
  }
}

/**
 * When locations are taken by events, weekly services, GLC classes and approved room bookings, between two times.
 * `places` null: every location. `location`: only that one. `except`: leaves out that room booking.
 */
export function takenTimes(
  q: Query,
  from: Date,
  to: Date,
  seeDrafts: string[],
  userId: string,
  places: string[] | null,
  location: string | null = null,
  except: string | null = null,
) {
  return q<Booking>(
    `SELECT s.location_id, e.id AS event_id, CASE WHEN v.may_see THEN s.name END AS session_name, s.starts_at, s.ends_at,
         CASE WHEN v.may_see THEN e.name END AS event_name
       FROM events e CROSS JOIN LATERAL (
         -- A session in a room of its own books that room instead of the event's.
         SELECT COALESCE(location_id, e.location_id) AS location_id, name, starts_at, ends_at FROM event_sessions WHERE event_id = e.id AND NOT e.recurring
         UNION ALL
         SELECT e.location_id, w.name, (d::date + w.start_time) AT TIME ZONE e.timezone, (d::date + w.end_time) AT TIME ZONE e.timezone
         FROM weekly_times w
         CROSS JOIN generate_series(($1::timestamptz AT TIME ZONE e.timezone)::date, ($2::timestamptz AT TIME ZONE e.timezone)::date, interval '1 day') d
         WHERE w.event_id = e.id AND e.recurring AND held_on(w, d::date) AND d >= (e.created_at AT TIME ZONE e.timezone)::date
           AND NOT EXISTS (SELECT 1 FROM service_changes c WHERE c.weekly_time_id = w.id AND c.service_date = d::date)
         UNION ALL
         SELECT e.location_id, w.name, c.starts_at, c.ends_at FROM service_changes c JOIN weekly_times w ON w.id = c.weekly_time_id
         WHERE w.event_id = e.id AND c.starts_at IS NOT NULL) s
       JOIN locations l ON l.id = s.location_id AND ($5::uuid[] IS NULL OR l.branch_id = ANY($5)) AND ($6::uuid IS NULL OR l.id = $6)
       CROSS JOIN LATERAL (SELECT e.status <> 'draft' OR e.branch_id = ANY($3) OR EXISTS (
         SELECT 1 FROM event_staff f WHERE f.event_id = e.id AND f.user_id = $4) AS may_see) v
       WHERE e.status IN ('draft', 'published', 'closed') AND s.starts_at < $2 AND s.ends_at > $1
       UNION ALL
       SELECT c.location_id, NULL, s.topic, s.starts_at, s.ends_at, c.name
       FROM glc_sessions s JOIN glc_classes c ON c.id = s.class_id JOIN locations l ON l.id = c.location_id AND ($5::uuid[] IS NULL OR l.branch_id = ANY($5)) AND ($6::uuid IS NULL OR l.id = $6)
       WHERE c.status <> 'cancelled' AND s.starts_at < $2 AND s.ends_at > $1
       UNION ALL
       SELECT k.location_id, NULL, NULL, k.starts_at, k.ends_at, k.title
       FROM room_bookings k JOIN locations l ON l.id = k.location_id AND ($5::uuid[] IS NULL OR l.branch_id = ANY($5)) AND ($6::uuid IS NULL OR l.id = $6)
       WHERE k.status = 'approved' AND k.starts_at < $2 AND k.ends_at > $1 AND k.id IS DISTINCT FROM $7
       ORDER BY 4, 2`,
    [from, to, seeDrafts, userId, places, location, except],
  );
}
