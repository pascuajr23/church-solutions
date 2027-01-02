import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { MessageChoices, Parsed } from '@church/api-contract';
import { audit } from '../lib/audit.js';
import { Db, type Query } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';
import { readReplies } from '../lib/sms.js';
import { unsubscribeUser } from '../lib/unsubscribe.js';

/** Every message but a password email is optional: texts, in-app notices and report emails can each be turned off. */
@Injectable()
export class MessagesService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private pruner?: NodeJS.Timeout;

  constructor(@Inject(Db) private readonly db: Db) {}

  onModuleInit() {
    // The privacy notice says the message log is kept for one year.
    const prune = () =>
      void this.db
        .query(`DELETE FROM message_log WHERE created_at < now() - interval '1 year'`)
        .catch((e) => console.error('message log prune failed:', (e as Error).message));
    prune();
    this.pruner = setInterval(prune, 24 * 3_600_000);
    if (process.env.PHILSMS_TOKEN) this.timer = setInterval(() => void this.readStops(), 15 * 60_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
    clearInterval(this.pruner);
  }

  private async choices(q: Query, attendeeId: string | null, userId: string | null): Promise<MessageChoices> {
    const [row] = await q<MessageChoices>(
      `SELECT NOT EXISTS (SELECT 1 FROM sms_opt_outs o WHERE o.phone = a.phone_normalized) AS texts,
              NOT COALESCE(a.notices_off, false) AS notices,
              -- Only pastors and administrators get report emails at all.
              (SELECT CASE WHEN EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                  WHERE ur.user_id = u.id AND r.name IN ('Pastor', 'Satellite Administrator')) THEN NOT u.reports_off END
                 FROM users u WHERE u.id = $2) AS reports
         FROM (SELECT 1) one LEFT JOIN attendees a ON a.id = $1`,
      [attendeeId, userId],
    );
    return row!;
  }

  mine(ctx: Ctx) {
    return this.choices(this.db.query, ctx.actor.attendeeId, ctx.actor.id);
  }

  setMine(ctx: Ctx, body: Parsed<'myMessages'>) {
    return this.db.tx(async (q) => {
      if (ctx.actor.attendeeId) await this.set(q, ctx.actor.attendeeId, body, 'person');
      if (body.reports !== undefined)
        await q('UPDATE users SET reports_off = $2 WHERE id = $1', [ctx.actor.id, !body.reports]);
      await audit(q, ctx, 'messages.changed', 'user', ctx.actor.id, { after: body });
      return this.choices(q, ctx.actor.attendeeId, ctx.actor.id);
    });
  }

  async person(id: string) {
    const [u] = await this.db.query<{ id: string }>('SELECT id FROM users WHERE attendee_id = $1', [id]);
    return this.choices(this.db.query, id, u?.id ?? null);
  }

  setPerson(ctx: Ctx, id: string, body: Parsed<'personMessages'>) {
    return this.db.tx(async (q) => {
      await this.set(q, id, body, 'staff');
      const [u] = await q<{ id: string }>('SELECT id FROM users WHERE attendee_id = $1', [id]);
      if (body.reports !== undefined && u)
        await q('UPDATE users SET reports_off = $2 WHERE id = $1', [u.id, !body.reports]);
      await audit(q, ctx, 'attendee.messages_changed', 'attendee', id, { after: body });
      return this.choices(q, id, u?.id ?? null);
    });
  }

  private async set(
    q: Query,
    attendeeId: string,
    body: { texts?: boolean; notices?: boolean },
    by: 'person' | 'staff',
  ) {
    const [a] = await q<{ phone: string | null }>(
      `SELECT phone_normalized AS phone FROM attendees WHERE id = $1 AND status = 'active'`,
      [attendeeId],
    );
    if (!a) throw new AppError('NOT_FOUND');
    if (body.notices !== undefined)
      await q('UPDATE attendees SET notices_off = $2 WHERE id = $1', [attendeeId, !body.notices]);
    if (body.texts !== undefined && a.phone) {
      if (body.texts) await q('DELETE FROM sms_opt_outs WHERE phone = $1', [a.phone]);
      else
        await q(`INSERT INTO sms_opt_outs (phone, source) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
          a.phone,
          by,
        ]);
    }
  }

  /** From the signed link in a report email, or the mail app's own one-click Unsubscribe. */
  unsubscribe(token: string) {
    const userId = unsubscribeUser(token);
    if (!userId)
      throw new AppError('LINK_EXPIRED', {
        title: 'This link is not right. Sign in to turn the emails off.',
      });
    return this.db.tx(async (q) => {
      await q('UPDATE users SET reports_off = true WHERE id = $1', [userId]);
      await audit(q, {}, 'messages.unsubscribed', 'user', userId);
      return {};
    });
  }

  /** Replies of STOP (or similar) turn texts off for that number. Returns how many numbers were opted out. */
  async readStops(): Promise<number> {
    let added = 0;
    try {
      for (const r of await readReplies()) {
        const fresh = await this.db.query(
          'INSERT INTO sms_replies_seen (uid) VALUES ($1) ON CONFLICT DO NOTHING RETURNING uid',
          [r.uid],
        );
        if (!fresh.length || !/^\s*(stop|unsubscribe|end|quit|cancel|ayoko|tigil)\b/i.test(r.message))
          continue;
        const rows = await this.db.query(
          `INSERT INTO sms_opt_outs (phone, source) VALUES ($1, 'reply') ON CONFLICT DO NOTHING RETURNING phone`,
          [r.phone],
        );
        added += rows.length;
      }
    } catch (e) {
      console.error(
        JSON.stringify({ level: 'error', event: 'sms_replies_failed', message: (e as Error).message }),
      );
    }
    return added;
  }
}
