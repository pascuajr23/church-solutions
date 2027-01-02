import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Db } from '../lib/db.js';
import { firstTimerText, sendText } from '../lib/sms.js';

/**
 * One thank-you text to each adult first-timer, a few hours after they check in, in daytime Manila hours.
 * Never more than once a person (a unique index says so), and within the daily text cap.
 */
@Injectable()
export class FirstTimersService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(@Inject(Db) private readonly db: Db) {}

  onModuleInit() {
    if (!process.env.PHILSMS_TOKEN) return;
    this.timer = setInterval(() => void this.run(), 15 * 60_000);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Sends what is due now; returns how many went. */
  async run(at = new Date()): Promise<number> {
    // Daytime in Manila only, 9 AM to 8 PM: a thank-you at night is not welcome.
    const hour = Number(
      new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Manila' }).format(
        at,
      ),
    );
    if (this.running || hour < 9 || hour >= 20) return 0;
    this.running = true;
    let sent = 0;
    try {
      const due = await this.db.query<{
        id: string;
        firstName: string;
        phone: string;
        place: string;
        church: string;
      }>(
        `SELECT DISTINCT ON (a.id) a.id, a.first_name, a.phone_normalized AS phone, b.name AS place,
                (SELECT church_name FROM settings) AS church
           FROM attendance_records r
           JOIN attendees a ON a.id = r.attendee_id
           JOIN events e ON e.id = r.event_id
           JOIN branches b ON b.id = e.branch_id
          WHERE a.first_visit AND a.status = 'active' AND a.consent_recorded_at IS NOT NULL
            AND a.phone_normalized ~ '^\\+639[0-9]{9}$'
            AND (a.birth_date IS NULL OR a.birth_date <= current_date - interval '18 years')
            AND r.status = 'valid'
            AND r.checked_in_at BETWEEN now() - interval '3 days' AND now() - interval '3 hours'
            AND NOT EXISTS (SELECT 1 FROM message_log m WHERE m.attendee_id = a.id AND m.channel = 'sms' AND m.purpose = 'first_timer')
          ORDER BY a.id, r.checked_in_at
          LIMIT 50`,
      );
      for (const p of due) {
        const body = firstTimerText(p.firstName, p.church, p.place);
        if (
          await this.db.tx((q) =>
            sendText(q, { purpose: 'first_timer', phone: p.phone, attendeeId: p.id, body }),
          )
        )
          sent++;
      }
    } catch (e) {
      console.error(
        JSON.stringify({ level: 'error', event: 'first_timer_texts_failed', message: (e as Error).message }),
      );
    } finally {
      this.running = false;
    }
    return sent;
  }
}
