/** Made-up people belong on a developer's own computer only, never in a real database. */
export function localOnly(url) {
  const { hostname, pathname } = new URL(url || 'http://missing');
  if (!['127.0.0.1', 'localhost'].includes(hostname) || !pathname.includes('load')) {
    console.error('Refused. Set DATABASE_URL to a database on 127.0.0.1 with "load" in its name.');
    process.exit(1);
  }
  return url;
}
/** The same number always gives the same ID, so no script has to look anything up. */
export const id = (kind, n) => `0000000${kind}-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
export const KIND = { branch: 1, person: 2, user: 3, event: 4, session: 5, dgroup: 7 };
export const SATELLITES = 141;
export const HUBS = 12;
export const PEOPLE = 300_000;
/** Church-wide events, each with every 15th person registered. */
export const BIG_EVENTS = 2;
