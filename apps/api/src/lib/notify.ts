import { type Query, uuidv7 } from './db.js';

/** Puts a notice on someone's events page, under Mine. Logged in the message log too. */
export function notify(
  q: Query,
  attendeeId: string,
  title: string,
  body: string | null = null,
  link: string | null = null,
) {
  return q(
    // Someone who turned notices off gets none; the log still shows it would have gone.
    `WITH n AS (INSERT INTO notifications (id, attendee_id, title, body, link)
                SELECT $1, $2, $3, $4, $5 WHERE NOT (SELECT notices_off FROM attendees WHERE id = $2))
     INSERT INTO message_log (id, channel, purpose, attendee_id, recipient, body, status)
     SELECT $6, 'notice', 'notice', a.id, a.first_name || ' ' || a.last_name, left($3 || COALESCE(': ' || $4, ''), 2000),
            CASE WHEN a.notices_off THEN 'opted_out' ELSE 'sent' END
       FROM attendees a WHERE a.id = $2`,
    [uuidv7(), attendeeId, title, body, link, uuidv7()],
  );
}

/** The children someone may drop off and pick up: their own as parent or guardian, and those a parent named them for. */
export const MAY_PICK_UP = `(c.guardian_attendee_id = $1 OR EXISTS (SELECT 1 FROM pickup_people p WHERE p.child_id = c.id AND p.attendee_id = $1))`;

export const IN_ROOM = (
  child: string,
) => `(SELECT json_build_object('eventName', e.name, 'room', k.room, 'droppedAt', k.dropped_at, 'satelliteName', b.name)
  FROM kid_checkins k JOIN events e ON e.id = k.event_id JOIN branches b ON b.id = e.branch_id WHERE k.child_id = ${child} AND k.picked_at IS NULL)`;
