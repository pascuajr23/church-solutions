import nodemailer from 'nodemailer';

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

/** Sends a plain-text email and says whether it went. Never throws. */
export async function sendEmail(to: string, subject: string, text: string): Promise<boolean> {
  if (!mail) return false;
  try {
    await mail.sendMail({ from: `Church Solutions <${user}>`, to, subject, text });
    return true;
  } catch (e) {
    console.error('email failed:', (e as Error).message);
    return false;
  }
}

/** The password-link email, the same words the Users page shows for copying. */
export function sendLink(to: string, name: string, token: string, lasts = '3 days') {
  return sendEmail(
    to,
    'Your Church Solutions sign-in link',
    `Hello ${name},\n\nUse this link to choose your password and sign in. It works once, for ${lasts}. Please do not forward it.\n\n${process.env.APP_ORIGIN ?? ''}/set-password#${token}\n\nIf you did not ask for this, ignore this email: your password stays the same.\n`,
  );
}
