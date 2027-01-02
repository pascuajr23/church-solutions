-- Role refinements from ministry and life-stage coverage testing.
-- 1. Heads of a children's ministry (NXTGEN) can also run NxtGen child check-in/out on their ministry's events.
-- 2. Add "Life Stage Head" for overseeing every event and ministry of a life stage.
-- 3. Add "Core Team" for life-stage core team members assigned to a specific ministry within a life stage.
-- 4. Add "NxtGen Lead" as the step-up from NxtGen Personnel (check-in/out by name and linking guardians/pickups).
-- Production impact: additive only; existing roles and permissions stay unchanged.

CREATE OR REPLACE VIEW user_grants AS
  SELECT user_id, permission, branch_id, NULL::uuid AS ministry_id, NULL::uuid AS life_stage_id, NULL::uuid AS location_id, true AS allow
  FROM user_permissions
  UNION ALL
  SELECT ur.user_id, rp.permission, ur.branch_id, ur.ministry_id, ur.life_stage_id, ur.location_id, true
  FROM user_roles ur JOIN role_permissions rp USING (role_id)
  WHERE num_nonnulls(ur.ministry_id, ur.life_stage_id, ur.location_id) = 1
  UNION ALL
  -- Heading a ministry: their own events of its life stage (with none, their own events without one).
  SELECT u.id, p, m.branch_id, m.id, NULL, NULL, true FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  CROSS JOIN unnest(ARRAY['event.read', 'event.manage', 'volunteer.manage', 'registration.manage', 'registration.override',
    'checkin.perform', 'attendance.override', 'checkin.by_name', 'report.view', 'report.export']) p
  UNION ALL
  -- Heads of a children's ministry (NXTGEN) also run child check-in and check-out on its events.
  SELECT u.id, 'nxtgen.checkin', m.branch_id, m.id, NULL, NULL, true FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  JOIN life_stages l ON l.id = m.life_stage_id AND l.for_children
  UNION ALL
  SELECT user_id, permission, branch_id, ministry_id, life_stage_id, location_id, allow FROM user_exceptions
  WHERE NOT allow OR num_nonnulls(ministry_id, life_stage_id, location_id) = 1;

WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'Life Stage Head' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY[
  'attendee.search_limited', 'attendee.create',
  'event.read', 'event.manage', 'event.all', 'event.checkin_window',
  'volunteer.manage', 'registration.manage', 'registration.override',
  'checkin.perform', 'attendance.override', 'checkin.by_name',
  'ministry.manage', 'report.view', 'report.export'
]) FROM made;

WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'Core Team' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY[
  'attendee.search_limited', 'ministry.manage',
  'event.read', 'event.all', 'volunteer.manage',
  'registration.manage', 'checkin.perform', 'checkin.by_name',
  'report.view'
]) FROM made;

WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'NxtGen Lead' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY[
  'attendee.search_limited', 'attendee.minors',
  'event.read', 'event.all',
  'nxtgen.checkin', 'checkin.perform', 'checkin.by_name'
]) FROM made;
