import type { Query } from './db.js';
import { logMessage } from './message-log.js';

/** A Philippine mobile number, the only kind a text goes to. */
export const isMobile = (phone: string | null | undefined): phone is string =>
  !!phone && /^\+639\d{9}$/.test(phone);

/**
 * Texts cost money (PhilSMS, about 0.35 PHP each), so there are only two uses: one follow-up text to a first-timer,
 * and a password link when the reset email did not arrive after three tries. Never bulk. Each try is logged, and no
 * more than SMS_DAILY_LIMIT go out in a Manila day. Without PHILSMS_TOKEN (local, tests) nothing is sent.
 */
export async function sendText(
  q: Query,
  text: {
    purpose: 'first_timer' | 'password_reset';
    phone: string;
    body: string;
    attendeeId?: string;
    userId?: string;
  },
): Promise<boolean> {
  const token = process.env.PHILSMS_TOKEN;
  const sender = process.env.PHILSMS_SENDER; // the approved sender ID, at most 11 characters
  const limit = Number(process.env.SMS_DAILY_LIMIT ?? 30);
  const [today] = await q<{ n: number }>(
    `SELECT count(*)::int AS n FROM message_log WHERE channel = 'sms' AND status = 'sent'
       AND created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Manila') AT TIME ZONE 'Asia/Manila'`,
  );
  // One Philippine mobile only: PhilSMS would send to every number in a comma list.
  if (!isMobile(text.phone)) return false;
  const phone = text.phone.slice(1); // PhilSMS takes 639XXXXXXXXX
  // Not tried, so not logged: a first-timer held back by the cap still gets their text on a later day.
  if (!token || !sender || today!.n >= limit) return false;
  // Never more than one unit a text: callers build their text with fit().
  if (text.body.length > ONE_TEXT || plain(text.body) !== text.body)
    throw new Error('A text must be plain and fit one SMS');
  const [off] = await q(`SELECT 1 FROM sms_opt_outs WHERE phone = $1`, [text.phone]);
  if (off) {
    await logMessage(q, {
      channel: 'sms',
      purpose: text.purpose,
      attendeeId: text.attendeeId,
      userId: text.userId,
      recipient: text.phone.slice(1),
      body: text.body,
      status: 'opted_out',
      detail: 'This number asked for no texts',
    });
    return false;
  }
  let status: 'sent' | 'failed';
  let detail: string;
  {
    try {
      const res = await fetch(process.env.PHILSMS_URL ?? 'https://dashboard.philsms.com/api/v3/sms/send', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          recipient: phone,
          sender_id: sender,
          type: 'plain',
          message: text.body,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const reply = await res.text();
      const ok = res.ok && /"status"\s*:\s*"success"/i.test(reply);
      status = ok ? 'sent' : 'failed';
      // PhilSMS's own words, such as why it refused, rather than its whole reply.
      const said = (() => {
        try {
          return (JSON.parse(reply) as { message?: unknown }).message;
        } catch {
          return null;
        }
      })();
      detail = (typeof said === 'string' && said ? said : reply).slice(0, 500);
    } catch (e) {
      status = 'failed';
      detail = (e as Error).message.slice(0, 500);
    }
  }
  await logMessage(q, {
    channel: 'sms',
    purpose: text.purpose,
    attendeeId: text.attendeeId,
    userId: text.userId,
    recipient: phone,
    body: text.body,
    status,
    detail,
  });
  return status === 'sent';
}

// Asked of PhilSMS at most every 10 minutes, as the status page checks every 30 seconds.
let units: { at: number; left: number | null } = { at: 0, left: null };

/** SMS units left on the PhilSMS account, or null when texting is not set up or PhilSMS did not say. */
export async function unitsLeft(): Promise<number | null> {
  const token = process.env.PHILSMS_TOKEN;
  if (!token) return null;
  if (Date.now() - units.at < 10 * 60_000) return units.left;
  let left: number | null = null;
  try {
    const res = await fetch(
      process.env.PHILSMS_BALANCE_URL ?? 'https://dashboard.philsms.com/api/v3/balance',
      {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(5_000),
      },
    );
    const body = (await res.json()) as { status?: string; data?: unknown };
    if (res.ok && body.status === 'success') left = firstNumber(body.data);
  } catch (e) {
    console.error('sms balance failed:', (e as Error).message);
  }
  units = { at: Date.now(), left };
  return left;
}

/** The docs do not show the shape of `data`: a number, a numeric string, or an object with a remaining count. */
export function firstNumber(data: unknown): number | null {
  if (typeof data === 'number') return data;
  if (typeof data === 'string') {
    const n = Number(data.replace(/[^\d.-]/g, '')); // PhilSMS writes it like "₱286"
    if (!/\d/.test(data)) return null;
    return Number.isFinite(n) ? n : null;
  }
  if (data && typeof data === 'object') {
    const entries = Object.entries(data as Record<string, unknown>);
    const pick = entries.find(([k]) => /remain|balance|left|unit/i.test(k) && !/used/i.test(k)) ?? entries[0];
    return pick ? firstNumber(pick[1]) : null;
  }
  return null;
}

/**
 * Texts people sent back, from PhilSMS's message list (it has no webhook). The docs do not show the list's shape,
 * so a reply is any message marked inbound, with its sender and text under the usual names.
 * shortcut: reads only the newest page, enough at 15-minute checks for a church's few replies.
 */
export async function readReplies(): Promise<{ uid: string; phone: string; message: string }[]> {
  const token = process.env.PHILSMS_TOKEN;
  if (!token) return [];
  const res = await fetch(process.env.PHILSMS_LIST_URL ?? 'https://dashboard.philsms.com/api/v3/sms', {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json()) as { status?: string; data?: unknown };
  if (!res.ok || body.status !== 'success') return [];
  const page = body.data as { data?: unknown } | unknown[];
  const items = (Array.isArray(page) ? page : Array.isArray(page?.data) ? page.data : []) as Record<
    string,
    unknown
  >[];
  return items.flatMap((m) => {
    const inbound = Object.values(m).some(
      (v) => typeof v === 'string' && /^(inbound|incoming|received?)$/i.test(v),
    );
    const from = String(m.from ?? m.sender ?? m.phone ?? '').replace(/\D/g, '');
    const uid = String(m.uid ?? m.id ?? '');
    const message = String(m.message ?? m.body ?? m.text ?? '');
    const phone = /^(63|0)?9\d{9}$/.test(from) ? '+639' + from.slice(-9) : null;
    return inbound && uid && phone ? [{ uid, phone, message }] : [];
  });
}

/** One SMS unit holds 160 plain (GSM-7) characters; a single curly quote or emoji drops it to 70, so texts stay plain. */
export const ONE_TEXT = 160;

/** Plain characters only: quotes and dashes made straight, accents dropped, anything else removed. */
export function plain(text: string): string {
  return text
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e\n]|[\^{}\\[\]~|`]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** The first of these that fits one text, or the last one cut to fit. */
export function fit(...choices: string[]): string {
  const texts = choices.map(plain);
  return texts.find((t) => t.length <= ONE_TEXT) ?? texts.at(-1)!.slice(0, ONE_TEXT);
}

/** The thank-you to a first-timer, as long as one text allows: with the satellite when it fits. */
export function firstTimerText(firstName: string, church: string, place: string) {
  const name = plain(firstName).split(' ')[0]!.slice(0, 15);
  const stop = 'Reply STOP to opt out.';
  return fit(
    `Hi ${name}! Thank you for worshipping with us at ${church} ${place}. We hope to see you again soon. God bless! ${stop}`,
    `Hi ${name}! Thank you for worshipping with us at ${church}. We hope to see you again soon. God bless! ${stop}`,
    `Hi ${name}! Thanks for worshipping with us. Hope to see you again soon. God bless! ${stop}`,
  );
}

/** The password link by text: the link must never be cut, so the words around it give way. */
export function passwordText(link: string) {
  return fit(
    `Church Solutions: your password link, good for 1 hour. Do not share it. ${link}`,
    `Your password link (1 hour, do not share): ${link}`,
    link,
  );
}
