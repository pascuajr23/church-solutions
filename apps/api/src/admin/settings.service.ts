import { Inject, Injectable } from '@nestjs/common';
import type { AuditEntry, Booking, Branch, Location, Parsed, PublicSettings } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, PAGE_SIZE, toPage, uuidv7 } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';

@Injectable()
export class SettingsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async settings(): Promise<PublicSettings> {
    return (
      await this.db.query<PublicSettings>(
        'SELECT church_name, about, privacy_notice, privacy_contact FROM settings',
      )
    )[0]!;
  }

  async updateSettings(ctx: Ctx, body: Parsed<'settings'>) {
    const before = await this.settings();
    await this.db.tx(async (q) => {
      await q(
        'UPDATE settings SET church_name = $1, privacy_notice = $2, privacy_contact = $3, about = COALESCE($4, about)',
        [body.churchName, body.privacyNotice, body.privacyContact, body.about ?? null],
      );
      await audit(q, ctx, 'settings.updated', 'settings', null, { before, after: body });
    });
  }

  branches() {
    return this.db.query<Branch>('SELECT id, code, name, is_active FROM branches ORDER BY created_at');
  }

  createBranch(ctx: Ctx, body: Parsed<'createBranch'>) {
    return this.db.tx(async (q) => {
      const id = uuidv7();
      await q('INSERT INTO branches (id, code, name) VALUES ($1, $2, $3)', [id, body.code, body.name]);
      await audit(q, ctx, 'branch.created', 'branch', id, { after: body });
      return { id };
    });
  }

  updateBranch(ctx: Ctx, id: string, body: Parsed<'updateBranch'>) {
    return this.db.tx(async (q) => {
      const rows = await q('UPDATE branches SET name = $2, is_active = $3 WHERE id = $1 RETURNING id', [
        id,
        body.name,
        body.isActive,
      ]);
      if (!rows.length) throw new AppError('NOT_FOUND');
      await audit(q, ctx, 'branch.updated', 'branch', id, { after: body });
    });
  }

  locations() {
    return this.db.query<Location>(
      'SELECT id, name, address, seats, is_active FROM locations ORDER BY lower(name)',
    );
  }

  /** Weekly services count on every date, also beyond the weeks already planned. */
  bookings(ctx: Ctx, from = '', to = '') {
    const [start, end] = [Date.parse(from), Date.parse(to)];
    if (!(start < end) || end - start > 400 * 86_400_000) throw new AppError('VALIDATION_FAILED');
    return this.db.query<Booking>(
      `SELECT e.location_id, e.id AS event_id, CASE WHEN v.may_see THEN s.name END AS session_name, s.starts_at, s.ends_at,
         CASE WHEN v.may_see THEN e.name END AS event_name
       FROM events e CROSS JOIN LATERAL (
         SELECT name, starts_at, ends_at FROM event_sessions WHERE event_id = e.id AND NOT e.recurring
         UNION ALL
         SELECT w.name, (d::date + w.start_time) AT TIME ZONE e.timezone, (d::date + w.end_time) AT TIME ZONE e.timezone
         FROM weekly_times w
         CROSS JOIN generate_series(($1::timestamptz AT TIME ZONE e.timezone)::date, ($2::timestamptz AT TIME ZONE e.timezone)::date, interval '1 day') d
         WHERE w.event_id = e.id AND e.recurring AND held_on(w, d::date) AND d >= (e.created_at AT TIME ZONE e.timezone)::date
           AND NOT EXISTS (SELECT 1 FROM service_changes c WHERE c.weekly_time_id = w.id AND c.service_date = d::date)
         UNION ALL
         SELECT w.name, c.starts_at, c.ends_at FROM service_changes c JOIN weekly_times w ON w.id = c.weekly_time_id
         WHERE w.event_id = e.id AND c.starts_at IS NOT NULL) s
       CROSS JOIN LATERAL (SELECT e.status <> 'draft' OR $3 OR EXISTS (
         SELECT 1 FROM event_staff f WHERE f.event_id = e.id AND f.user_id = $4) AS may_see) v
       WHERE e.location_id IS NOT NULL AND e.status IN ('draft', 'published', 'closed') AND s.starts_at < $2 AND s.ends_at > $1
       ORDER BY s.starts_at, e.id`,
      [new Date(start), new Date(end), ctx.actor.permissions.has('event.all'), ctx.actor.id],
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
      } else
        await q('INSERT INTO locations (id, name, address, is_active, seats) VALUES ($1, $2, $3, $4, $5)', [
          locationId,
          body.name,
          body.address,
          body.isActive,
          body.seats ?? null,
        ]);
      await audit(q, ctx, id ? 'location.updated' : 'location.created', 'location', locationId, {
        after: body,
      });
      return { id: locationId };
    });
  }

  async auditLog(filter: { entityId?: string; action?: string; cursor?: string }) {
    const actionPrefix = filter.action ? filter.action.replace(/[\\%_]/g, '\\$&') : null;
    const rows = await this.db.query<AuditEntry>(
      `SELECT a.id, a.created_at, u.full_name AS actor_name, action, entity_type, entity_id, reason, before_json AS before, after_json AS after
       FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_user_id
       WHERE ($1::text IS NULL OR entity_id = $1) AND ($2::text IS NULL OR action LIKE $2 || '%' ESCAPE '\\') AND ($3::bigint IS NULL OR a.id < $3)
       ORDER BY a.id DESC LIMIT ${PAGE_SIZE + 1}`,
      [filter.entityId || null, actionPrefix, /^\d{1,18}$/.test(filter.cursor ?? '') ? filter.cursor : null],
    );
    return toPage(rows);
  }
}
