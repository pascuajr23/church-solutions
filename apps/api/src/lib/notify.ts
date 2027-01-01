import { type Query, uuidv7 } from './db.js';

/** Puts a notice on someone's events page, under Mine. There is no email or text message. */
export function notify(
  q: Query,
  attendeeId: string,
  title: string,
  body: string | null = null,
  link: string | null = null,
) {
  return q('INSERT INTO notifications (id, attendee_id, title, body, link) VALUES ($1, $2, $3, $4, $5)', [
    uuidv7(),
    attendeeId,
    title,
    body,
    link,
  ]);
}

/** The children someone may drop off and pick up: their own as parent or guardian, and those a parent named them for. */
export const MAY_PICK_UP = `(c.guardian_attendee_id = $1 OR EXISTS (SELECT 1 FROM pickup_people p WHERE p.child_id = c.id AND p.attendee_id = $1))`;

export const IN_ROOM = (
  child: string,
) => `(SELECT json_build_object('eventName', e.name, 'room', k.room, 'droppedAt', k.dropped_at, 'satelliteName', b.name)
  FROM kid_checkins k JOIN events e ON e.id = k.event_id JOIN branches b ON b.id = e.branch_id WHERE k.child_id = ${child} AND k.picked_at IS NULL)`;
