-- Production impact: quick, it only adds. The previous version keeps working, but plans every service each week again.

-- How often a service is held: every week, every two weeks counted from first_date, or once a month.
ALTER TABLE weekly_times
  ADD COLUMN repeats text NOT NULL DEFAULT 'weekly'
    CHECK (repeats IN ('weekly', 'biweekly', 'first', 'second', 'third', 'fourth', 'last')),
  ADD COLUMN first_date date,
  ADD CHECK (repeats <> 'biweekly' OR first_date IS NOT NULL);

CREATE FUNCTION held_on(w weekly_times, d date) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT extract(dow FROM d) = w.weekday AND CASE w.repeats
    WHEN 'weekly' THEN true
    WHEN 'biweekly' THEN (d - w.first_date) % 14 = 0
    WHEN 'last' THEN extract(month FROM d + 7) <> extract(month FROM d)
    ELSE (extract(day FROM d)::int + 6) / 7 = array_position(ARRAY['first', 'second', 'third', 'fourth'], w.repeats)
  END
$$;

-- One date that differs from the rule: moved to another time, or not held when both times are empty.
CREATE TABLE service_changes (
  weekly_time_id uuid NOT NULL REFERENCES weekly_times ON DELETE CASCADE,
  service_date date NOT NULL,
  starts_at timestamptz,
  ends_at timestamptz,
  PRIMARY KEY (weekly_time_id, service_date),
  CHECK ((starts_at IS NULL) = (ends_at IS NULL)),
  CHECK (ends_at > starts_at)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON service_changes TO church_app;

-- A notice about a date that is not held outlives its session, so it keeps the details itself.
ALTER TABLE volunteer_notices ALTER COLUMN session_id DROP NOT NULL,
  ADD COLUMN event_id uuid REFERENCES events, ADD COLUMN session_name text, ADD COLUMN starts_at timestamptz,
  ADD CHECK (session_id IS NOT NULL OR (event_id IS NOT NULL AND starts_at IS NOT NULL)),
  DROP CONSTRAINT volunteer_notices_kind_check,
  ADD CONSTRAINT volunteer_notices_kind_check
    CHECK (kind IN ('assigned', 'role_changed', 'removed', 'approved', 'declined', 'signup_declined', 'cancelled', 'moved'));
