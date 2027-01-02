import type { ChildCare } from '@church/api-contract';
import type { Query } from './db.js';
import { AppError } from './errors.js';

const AGE = `date_part('year', age(current_date, c.birth_date))::int`;

/**
 * Before a child goes in to a room of the event: a full room turns them away and names the next open room that fits
 * their age. Rooms the event has not set up, and children already inside, pass.
 */
export async function assertRoomOpen(q: Query, eventId: string, room: string, childId: string) {
  // The room is locked first, then counted, so two scanners at one door cannot both take the last place.
  const [room_] = await q<{ name: string; capacity: number }>(
    `SELECT r.name, r.capacity FROM event_kid_rooms r
     WHERE r.event_id = $1 AND lower(r.name) = lower($2) AND r.capacity IS NOT NULL
       AND EXISTS (SELECT 1 FROM events e, attendees c WHERE e.id = $1 AND e.checkout AND c.id = $3
                   AND c.birth_date > current_date - interval '18 years')
       AND NOT EXISTS (SELECT 1 FROM kid_checkins k WHERE k.event_id = $1 AND k.child_id = $3 AND k.picked_at IS NULL)
     FOR UPDATE OF r`,
    [eventId, room, childId],
  );
  if (!room_) return;
  const [{ n }] = (await q<{ n: number }>(
    'SELECT count(*)::int AS n FROM kid_checkins WHERE event_id = $1 AND lower(room) = lower($2) AND picked_at IS NULL',
    [eventId, room_.name],
  )) as [{ n: number }];
  const full = n >= room_.capacity ? room_ : null;
  if (!full) return;
  const [next] = await q<{ name: string }>(
    `SELECT r.name FROM event_kid_rooms r, attendees c
     WHERE r.event_id = $1 AND c.id = $2 AND lower(r.name) <> lower($3)
       AND (r.min_age IS NULL OR c.birth_date IS NULL OR ${AGE} >= r.min_age)
       AND (r.max_age IS NULL OR c.birth_date IS NULL OR ${AGE} <= r.max_age)
       AND (r.capacity IS NULL OR r.capacity >
            (SELECT count(*) FROM kid_checkins k WHERE k.event_id = $1 AND lower(k.room) = lower(r.name) AND k.picked_at IS NULL))
     ORDER BY r.position LIMIT 1`,
    [eventId, childId, room],
  );
  throw new AppError('ROOM_FULL', {
    title: `${full.name} is full: all ${full.capacity} places are taken.${next ? ` ${next.name} has room.` : ' No other room has places.'}`,
  });
}

/** A child's care notes, or null when there are none. */
export async function careOf(q: Query, childId: string): Promise<ChildCare | null> {
  const [care] = await q<ChildCare>(
    `SELECT allergies, medical, custody FROM child_care
     WHERE attendee_id = $1 AND (allergies IS NOT NULL OR medical IS NOT NULL OR custody IS NOT NULL)`,
    [childId],
  );
  return care ?? null;
}
