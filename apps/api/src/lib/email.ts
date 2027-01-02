import nodemailer from 'nodemailer';
import type Mail from 'nodemailer/lib/mailer/index.js';
import { logEmail } from './message-log.js';

const user = process.env.GMAIL_USER;
// Without both settings (local dev, tests) no email is sent.
const mail =
  user && process.env.GMAIL_APP_PASSWORD
    ? nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user, pass: process.env.GMAIL_APP_PASSWORD },
      })
    : null;

/**
 * Sends an email with its plain-text part, and the HTML and attachments in `more`. Says whether it went; never throws.
 * From is always the Gmail account itself, so Gmail's own SPF and DKIM vouch for it.
 */
export async function sendEmail(
  to: string | string[],
  subject: string,
  text: string,
  more: Pick<Mail.Options, 'html' | 'attachments' | 'headers'> = {},
  purpose = 'email',
): Promise<boolean> {
  const log = (status: 'sent' | 'failed', detail: string | null) =>
    logEmail({ purpose, recipient: [to].flat().join(', '), body: subject, status, detail });
  if (!mail) {
    log('failed', 'Email is not set up here');
    return false;
  }
  try {
    await mail.sendMail({ from: `Church Solutions <${user}>`, to, subject, text, ...more });
    log('sent', null);
    return true;
  } catch (e) {
    console.error('email failed:', (e as Error).message);
    log('failed', (e as Error).message);
    return false;
  }
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The website's palette and faces. Mail apps rarely load web fonts, so each face falls back to a close system one.
const INK = '#0d0d0e';
const MUTED = '#5c5853';
const STONE = '#f5f2ec';
const LINE = '#e4dfd4';
// Readable on a light or a dark mail page, as the footer sits outside the card.
const FOOT = '#8a857d';
const GOLD = '#86672b';
const SANS = "Manrope, 'Segoe UI', Helvetica, Arial, sans-serif";
const DISPLAY = "'Inter Tight', Manrope, 'Segoe UI', Helvetica, Arial, sans-serif";
const SERIF = "'Instrument Serif', Georgia, 'Times New Roman', serif";

/**
 * One stone card on no background, so it sits on the mail app's own page, light or dark: a serif gold kicker,
 * a display heading, then the body. Tables and inline styles only, since that is all every mail app draws. Spacing is in 8px steps.
 */
export function layout(kicker: string, heading: string, body: string) {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escape(heading)}</title></head>
<body style="margin:0;padding:0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${STONE};border:1px solid ${LINE};border-radius:16px;">
<tr><td style="padding:40px 40px 32px;font:16px/1.5 ${SANS};color:${INK};">
<p style="margin:0 0 8px;font:italic 20px/1.2 ${SERIF};color:${GOLD};">${escape(kicker)}</p>
<h1 style="margin:0 0 24px;font:500 28px/1.15 ${DISPLAY};letter-spacing:-0.03em;color:${INK};">${escape(heading)}</h1>
${body}
</td></tr></table>
<p style="margin:24px 0 0;font:13px/1.5 ${SANS};color:${FOOT};">Church Solutions</p>
</td></tr></table></body></html>`;
}

export const paragraph = (html: string) => `<p style="margin:0 0 16px;">${html}</p>`;
export const small = (html: string) =>
  `<p style="margin:24px 0 0;padding-top:16px;border-top:1px solid ${LINE};font-size:14px;color:${MUTED};">${html}</p>`;
const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr>
<td style="background:${INK};border-radius:999px;"><a href="${escape(href)}" style="display:inline-block;padding:16px 32px;font:600 16px/1 ${SANS};color:${STONE};text-decoration:none;">${escape(label)}</a></td>
</tr></table>`;

/** The password-link email, the same words the Users page shows for copying. A reset says so instead of welcoming. */
export function sendLink(to: string, name: string, token: string, lasts = '3 days', reset = false) {
  const link = `${process.env.APP_ORIGIN ?? ''}/set-password#${token}`;
  const html = layout(
    reset ? 'Password reset' : 'Welcome',
    reset ? 'Choose a new password' : 'Choose your password',
    paragraph(`Hello ${escape(name)},`) +
      paragraph(
        `Your sign-in email is <strong>${escape(to)}</strong>. Use this link to choose your password and sign in. It works once, for ${escape(lasts)}. Please do not forward it.`,
      ) +
      button(link, 'Choose my password') +
      `<p style="margin:0;font-size:14px;color:${MUTED};word-break:break-all;">Or open this address: <a href="${escape(link)}" style="color:${INK};">${escape(link)}</a></p>` +
      small('If you did not ask for this, ignore this email: your password stays the same.'),
  );
  return sendEmail(
    to,
    reset ? 'Reset your Church Solutions password' : 'Your Church Solutions sign-in link',
    `Hello ${name},\n\nYour sign-in email is ${to}.\n\nUse this link to choose your password and sign in. It works once, for ${lasts}. Please do not forward it.\n\n${link}\n\nIf you did not ask for this, ignore this email: your password stays the same.\n`,
    { html },
    reset ? 'password_reset' : 'password_link',
  );
}
