-- Separate ministry, life stage and location limits so they can be combined
-- (e.g., Music ministry head for NXTGEN, vs Music ministry head with no life stage for the whole satellite),
-- and fix role permission gaps found in the role audit.
-- Production impact: relaxes one_limit check constraints, updates user_grants view, and adds missing permissions.

ALTER TABLE user_roles DROP CONSTRAINT IF EXISTS one_limit;
ALTER TABLE user_exceptions DROP CONSTRAINT IF EXISTS one_limit;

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
  -- Heads of a children's ministry (NXTGEN) also run child check-in and check-out on its events.
  SELECT u.id, 'nxtgen.checkin', m.branch_id, m.id, NULL, NULL, true FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  JOIN life_stages l ON l.id = m.life_stage_id AND l.for_children
  UNION ALL
  SELECT user_id, permission, branch_id, ministry_id, life_stage_id, location_id, allow FROM user_exceptions
  WHERE NOT allow OR num_nonnulls(ministry_id, life_stage_id, location_id) >= 1;

-- Ministry Head manages their ministry (or all ministries at the satellite when unscoped).
INSERT INTO role_permissions (role_id, permission)
SELECT id, 'ministry.manage' FROM roles WHERE name = 'Ministry Head'
ON CONFLICT DO NOTHING;

-- Satellite and Hub Administrators need attendee.minors so they can assign NxtGen Lead and manage NXTGEN heads' accounts.
INSERT INTO role_permissions (role_id, permission)
SELECT id, 'attendee.minors' FROM roles WHERE name IN ('Satellite Administrator', 'Hub Administrator')
ON CONFLICT DO NOTHING;
