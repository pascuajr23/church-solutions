import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import { ERRORS } from '@church/api-contract';
import type {
  BackupDrill,
  MessageLogEntry,
  Parsed,
  Station,
  SyncConflict,
  SystemStatus,
} from '@church/api-contract';
import { CONFIG, type Config } from '../lib/config.js';
import { Db, uuidv7 } from '../lib/db.js';
import { AppError, recentErrors } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';
import { unitsLeft } from '../lib/sms.js';

/** A station not heard from for this long is shown as silent: closed, asleep, or out of signal. */
const SILENT_AFTER = "interval '2 minutes'";
const STATE = `CASE WHEN s.seen_at < now() - ${SILENT_AFTER} THEN 'silent' WHEN s.online THEN 'connected' ELSE 'offline' END`;
const ITS_PLACE = 'e.branch_id = ANY($1)';

@Injectable()
export class StationsService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
  ) {}

  async heartbeat(ctx: Ctx, eventId: string, body: Parsed<'stationHeartbeat'>) {
    await this.db.query(
      `INSERT INTO check_in_stations (device_id, event_id, label, user_id, waiting, last_sync_at, online)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (device_id) DO UPDATE SET event_id = $2, label = $3, user_id = $4, waiting = $5,
         last_sync_at = COALESCE($6, check_in_stations.last_sync_at), online = $7, seen_at = now()`,
      [body.deviceId, eventId, body.label || null, ctx.actor.id, body.waiting, body.lastSyncAt, body.online],
    );
    return {};
  }

  private places(ctx: Ctx) {
    return ctx.actor.access.units('event.manage');
  }

  list(ctx: Ctx): Promise<Station[]> {
    return this.db.query<Station>(
      `SELECT s.device_id, s.event_id, e.name AS event_name, b.name AS satellite_name, s.label, u.full_name AS staff,
         s.waiting, s.last_sync_at, s.seen_at, ${STATE} AS state
       FROM check_in_stations s JOIN events e ON e.id = s.event_id JOIN branches b ON b.id = e.branch_id
       LEFT JOIN users u ON u.id = s.user_id
       WHERE ${ITS_PLACE} AND s.seen_at > now() - interval '1 day'
       ORDER BY s.waiting > 0 DESC, ${STATE} = 'connected', lower(b.name), s.label`,
      [this.places(ctx)],
    );
  }

  /** Kept outside the check-in, which was rolled back, so a refused offline scan is not lost. */
  async conflict(ctx: Ctx, eventId: string, body: Parsed<'checkIn'>, e: unknown) {
    const code =
      e instanceof AppError
        ? e.code
        : (e as { constraint?: string })?.constraint === 'one_check_in'
          ? 'DUPLICATE_CHECKIN'
          : null;
    if (!code || code === 'RATE_LIMITED' || code === 'INTERNAL') return;
    const extra = e instanceof AppError ? e.extra : {};
    await this.db.query(
      `INSERT INTO sync_conflicts (id, event_id, device_id, station, attendee_id, who, code, title, scanned_at, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        uuidv7(),
        eventId,
        body.deviceId ?? null,
        body.stationLabel || null,
        extra.attendeeId ?? body.attendeeId ?? null,
        extra.displayName ?? null,
        code,
        (extra.title ?? ERRORS[code][1]).slice(0, 500),
        body.queuedAt,
        ctx.actor.id,
      ],
    );
  }

  conflicts(ctx: Ctx, all: boolean): Promise<SyncConflict[]> {
    return this.db.query<SyncConflict>(
      `SELECT c.id, c.event_id, e.name AS event_name, c.station, c.attendee_id,
         COALESCE(c.who, a.first_name || ' ' || a.last_name) AS who, c.code, c.title, c.scanned_at, c.sent_at,
         u.full_name AS staff, c.reviewed_at, r.full_name AS reviewed_by
       FROM sync_conflicts c JOIN events e ON e.id = c.event_id
       LEFT JOIN attendees a ON a.id = c.attendee_id LEFT JOIN users u ON u.id = c.user_id
       LEFT JOIN users r ON r.id = c.reviewed_by
       WHERE ${ITS_PLACE} AND ($2 OR c.reviewed_at IS NULL) AND c.sent_at > now() - interval '60 days'
       ORDER BY c.reviewed_at IS NOT NULL, c.sent_at DESC LIMIT 300`,
      [this.places(ctx), all],
    );
  }

  async review(ctx: Ctx, id: string) {
    const rows = await this.db.query(
      `UPDATE sync_conflicts c SET reviewed_by = $3, reviewed_at = now() FROM events e
       WHERE c.id = $1 AND e.id = c.event_id AND ${ITS_PLACE.replace('$1', '$2')} AND c.reviewed_at IS NULL RETURNING c.id`,
      [id, this.places(ctx), ctx.actor.id],
    );
    if (!rows.length) throw new AppError('NOT_FOUND');
    return {};
  }

  /** For staff: slow or failing parts make it degraded. When the server cannot answer, the page says it is down. */
  async status(ctx: Ctx): Promise<SystemStatus> {
    if (!ctx.actor.access.permissions.size) throw new AppError('FORBIDDEN');
    const began = performance.now();
    const [counts] = await this.db.query<{
      connected: number;
      offline: number;
      waiting: number;
      conflicts: number;
      texts: number;
    }>(
      `SELECT count(*) FILTER (WHERE seen_at > now() - ${SILENT_AFTER} AND online)::int AS connected,
         count(*) FILTER (WHERE seen_at > now() - ${SILENT_AFTER} AND NOT online)::int AS offline,
         COALESCE(sum(waiting) FILTER (WHERE seen_at > now() - interval '1 day'), 0)::int AS waiting,
         (SELECT count(*)::int FROM sync_conflicts WHERE reviewed_at IS NULL AND sent_at > now() - interval '60 days') AS conflicts,
         (SELECT count(*)::int FROM message_log WHERE channel = 'sms' AND status = 'sent'
            AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila') AS texts
       FROM check_in_stations`,
    );
    const databaseMs = Math.round(performance.now() - began);
    // Only a system admin tops up, so only they are shown the units left.
    const [lastBackupAt, drill, left] = await Promise.all([
      this.lastBackup(),
      this.drill(),
      ctx.actor.isSystemAdmin ? unitsLeft() : null,
    ]);
    const textsOn = !!process.env.PHILSMS_TOKEN && !!process.env.PHILSMS_SENDER;
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const errorsLastHour = recentErrors.filter((e) => e.where === 'server' && e.at > hourAgo).length;
    const reasons = [
      databaseMs > 500 && `The database took ${databaseMs} ms to answer.`,
      errorsLastHour >= 10 && `${errorsLastHour} server errors in the last hour.`,
      this.config.backupDir &&
        (!lastBackupAt || Date.parse(lastBackupAt) < Date.now() - 26 * 3_600_000) &&
        'No backup in the last day.',
      drill && !drill.ok && 'The last restore drill failed.',
      left !== null && left < 100 && `Only ${left} SMS units left: top up at PhilSMS.`,
    ].filter((r): r is string => !!r);
    return {
      state: reasons.length ? 'degraded' : 'live',
      reasons,
      checkedAt: new Date().toISOString(),
      databaseMs,
      lastBackupAt,
      drill,
      errorsLastHour,
      stations: { connected: counts!.connected, offline: counts!.offline, waiting: counts!.waiting },
      conflictsToReview: counts!.conflicts,
      texts: {
        today: counts!.texts,
        limit: Number(process.env.SMS_DAILY_LIMIT ?? 30),
        on: textsOn,
        unitsLeft: left,
      },
    };
  }

  /** The message log, newest first, 100 at a time. */
  messages(channel?: string, before?: string): Promise<MessageLogEntry[]> {
    return this.db.query<MessageLogEntry>(
      `SELECT id, channel, purpose, recipient, attendee_id, body, status, detail, created_at FROM message_log
       WHERE ($1::text IS NULL OR channel = $1) AND ($2::timestamptz IS NULL OR created_at < $2)
       ORDER BY created_at DESC LIMIT 100`,
      [
        ['sms', 'email', 'notice'].includes(channel ?? '') ? channel : null,
        before && !isNaN(Date.parse(before)) ? before : null,
      ],
    );
  }

  private async lastBackup() {
    const dir = this.config.backupDir;
    if (!dir) return null;
    const names = (await readdir(dir).catch(() => [])).filter((n) => /^(church|daily)-[\d-]+\.dump$/.test(n));
    const times = await Promise.all(
      names.map((n) =>
        stat(join(dir, n)).then(
          (f) => f.mtimeMs,
          () => 0,
        ),
      ),
    );
    const newest = Math.max(0, ...times);
    return newest ? new Date(newest).toISOString() : null;
  }

  private drill(): Promise<BackupDrill | null> {
    if (!this.config.backupDir) return Promise.resolve(null);
    return readFile(join(this.config.backupDir, 'drill.json'), 'utf8')
      .then((t) => JSON.parse(t) as BackupDrill)
      .catch(() => null);
  }
}
