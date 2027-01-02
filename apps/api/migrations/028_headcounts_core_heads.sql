-- 1. A manual head count for each date of an event that has no check-in (a Sunday service, for example):
--    how many men and women came, how many of each were there for the first time, and a few other figures.
-- 2. Heading a ministry of a life stage puts someone on that life stage's core team: they serve on every event of it,
--    not only their own (event.all), as the Core Team role does.
-- Production impact: one new table, and heads of ministries that have a life stage gain event.all for that life stage.

CREATE TABLE session_headcounts (
  session_id uuid PRIMARY KEY REFERENCES event_sessions ON DELETE CASCADE,
  event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  male integer NOT NULL DEFAULT 0 CHECK (male BETWEEN 0 AND 100000),
  female integer NOT NULL DEFAULT 0 CHECK (female BETWEEN 0 AND 100000),
  first_timers_male integer NOT NULL DEFAULT 0 CHECK (first_timers_male >= 0),
  first_timers_female integer NOT NULL DEFAULT 0 CHECK (first_timers_female >= 0),
  new_believers integer NOT NULL DEFAULT 0 CHECK (new_believers BETWEEN 0 AND 100000),
  notes text CHECK (length(notes) <= 500),
  recorded_by uuid REFERENCES users ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT first_timers_are_among_them CHECK (first_timers_male <= male AND first_timers_female <= female)
);
CREATE INDEX session_headcounts_event ON session_headcounts (event_id);
GRANT SELECT, INSERT, UPDATE ON session_headcounts TO church_app;

CREATE OR REPLACE VIEW user_grants AS
  SELECT user_id, permission, branch_id, NULL::uuid AS ministry_id, NULL::uuid AS life_stage_id, NULL::uuid AS location_id, true AS allow
  FROM user_permissions
  UNION ALL
  SELECT ur.user_id, rp.permission, ur.branch_id, ur.ministry_id, ur.life_stage_id, ur.location_id, true
  FROM user_roles ur JOIN role_permissions rp USING (role_id)
  WHERE num_nonnulls(ur.ministry_id, ur.life_stage_id, ur.location_id) >= 1
  UNION ALL
  -- Heading a ministry: their own events of its life stage (with none, the whole satellite).
  SELECT u.id, p, m.branch_id, m.id, NULL, NULL, true FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  CROSS JOIN unnest(ARRAY['event.read', 'event.manage', 'volunteer.manage', 'registration.manage', 'registration.override',
    'checkin.perform', 'attendance.override', 'checkin.by_name', 'report.view', 'report.export']) p
  UNION ALL
  -- The core team of a life stage serves on all of its events.
  SELECT u.id, 'event.all', m.branch_id, m.id, NULL, NULL, true FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id AND m.life_stage_id IS NOT NULL
  UNION ALL
  -- Heads of a children's ministry (NXTGEN) also run child check-in and check-out on its events.
  SELECT u.id, 'nxtgen.checkin', m.branch_id, m.id, NULL, NULL, true FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  JOIN life_stages l ON l.id = m.life_stage_id AND l.for_children
  UNION ALL
  SELECT user_id, permission, branch_id, ministry_id, life_stage_id, location_id, allow FROM user_exceptions
  WHERE NOT allow OR num_nonnulls(ministry_id, life_stage_id, location_id) >= 1;
