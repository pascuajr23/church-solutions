import { createHmac } from 'node:crypto';
import { safeEqual } from './crypto.js';

// A link that stops report emails for one account, without signing in. Signed, so nobody can stop someone else's.
const mac = (userId: string) =>
  createHmac('sha256', process.env.APP_SECRET ?? '')
    .update('reports-off:' + userId)
    .digest('base64url')
    .slice(0, 32);

export const unsubscribeToken = (userId: string) => `${userId}.${mac(userId)}`;

/** The account a token stops emails for, or null when it was not made here. */
export function unsubscribeUser(token: string): string | null {
  const [id, sig] = token.split('.');
  return id && sig && /^[0-9a-f-]{36}$/.test(id) && safeEqual(sig, mac(id)) ? id : null;
}

/** The page with the Stop button: a plain link must not stop anything, as mail scanners open links. */
export const unsubscribeUrl = (userId: string) =>
  `${process.env.APP_ORIGIN ?? ''}/unsubscribe#${unsubscribeToken(userId)}`;
/** For mail apps' own one-click Unsubscribe, which sends a POST here. */
export const unsubscribePost = (userId: string) =>
  `${process.env.APP_ORIGIN ?? ''}/api/v1/public/unsubscribe/${unsubscribeToken(userId)}`;
