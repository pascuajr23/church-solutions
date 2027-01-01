/** When a session takes check-ins: its own hours before and after, and always the whole of its day in the
 *  event's time zone, so a child left early or someone who stays late is never turned away. Needs s and e. */
export const IN_WINDOW = `now() BETWEEN LEAST(s.starts_at - make_interval(mins => e.checkin_opens_minutes_before),
    date_trunc('day', s.starts_at AT TIME ZONE e.timezone) AT TIME ZONE e.timezone)
  AND GREATEST(s.ends_at + make_interval(mins => e.checkin_closes_minutes_after),
    (date_trunc('day', s.ends_at AT TIME ZONE e.timezone) + interval '1 day') AT TIME ZONE e.timezone)`;
