import { type Query, uuidv7 } from './db.js';

export type Message = {
  channel: 'sms' | 'email' | 'notice';
  purpose: string;
  attendeeId?: string | null;
  userId?: string | null;
  recipient: string;
  body: string;
  status: 'sent' | 'failed' | 'opted_out';
  detail?: string | null;
};

/** Writes one row of the message log, kept apart from the audit log. A sign-in link in the body is never kept. */
export function logMessage(q: Query, m: Message) {
  return q(
    `INSERT INTO message_log (id, channel, purpose, attendee_id, user_id, recipient, body, status, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING`,
    [
      uuidv7(),
      m.channel,
      m.purpose,
      m.attendeeId ?? null,
      m.userId ?? null,
      m.recipient.slice(0, 2000),
      m.body.replace(/\/set-password#\S+/g, '/set-password#…').slice(0, 2000),
      m.status,
      m.detail?.slice(0, 500) ?? null,
    ],
  );
}

// Email is sent from places with no transaction at hand, so it logs through the app's pool, set once at start.
let pool: Query | null = null;
export function logEmailsWith(q: Query) {
  pool = q;
}
export function logEmail(m: Omit<Message, 'channel'>) {
  if (!pool) return;
  void logMessage(pool, { channel: 'email', ...m }).catch((e) =>
    console.error('message log failed:', (e as Error).message),
  );
}
