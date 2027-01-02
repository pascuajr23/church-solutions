-- Finer permissions.
-- 1. A role given to someone can be limited to one ministry, one life stage or one location at its place.
-- 2. One person can be given a permission, or have one taken away, on top of their roles ("exceptions").
-- 3. "Look after children" (attendee.minors), which heads of a children's ministry (NXTGEN) hold on their own.
-- 4. A ministry head's events are those of their ministry's life stage: they make events of it, and manage their own.
-- Production impact: new columns and a table, no data changes beyond marking NXTGEN as the children's life stage.
-- Apart from 4, what anyone may do today stays the same.

ALTER TABLE life_stages ADD COLUMN for_children boolean NOT NULL DEFAULT false;
UPDATE life_stages SET for_children = true WHERE upper(name) = 'NXTGEN';

ALTER TABLE user_roles
  ADD COLUMN ministry_id uuid REFERENCES ministries ON DELETE CASCADE,
  ADD COLUMN life_stage_id uuid REFERENCES life_stages ON DELETE CASCADE,
  ADD COLUMN location_id uuid REFERENCES locations ON DELETE CASCADE,
  ADD CONSTRAINT one_limit CHECK (num_nonnulls(ministry_id, life_stage_id, location_id) <= 1),
  DROP CONSTRAINT user_roles_pkey;
-- The same role can be given twice at a place, each time for another ministry, life stage or location.
CREATE UNIQUE INDEX one_user_role ON user_roles (user_id, role_id, branch_id, ministry_id, life_stage_id, location_id) NULLS NOT DISTINCT;

CREATE TABLE user_exceptions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  permission text NOT NULL,
  branch_id uuid NOT NULL REFERENCES branches ON DELETE CASCADE,
  -- false takes the permission away at that place and everything under it, whatever their roles say.
  allow boolean NOT NULL,
  ministry_id uuid REFERENCES ministries ON DELETE CASCADE,
  life_stage_id uuid REFERENCES life_stages ON DELETE CASCADE,
  location_id uuid REFERENCES locations ON DELETE CASCADE,
  note text CHECK (length(note) <= 200),
  granted_by uuid REFERENCES users ON DELETE SET NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT one_limit CHECK (num_nonnulls(ministry_id, life_stage_id, location_id) <= 1),
  -- Taking a permission away is for the whole place; a limit only narrows what is given.
  CONSTRAINT removal_is_whole CHECK (allow OR num_nonnulls(ministry_id, life_stage_id, location_id) = 0)
);
CREATE UNIQUE INDEX one_exception ON user_exceptions (user_id, permission, branch_id, ministry_id, life_stage_id, location_id) NULLS NOT DISTINCT;

-- What someone may do at a whole place: roles without a limit, what heading a ministry brings, and extra permissions
-- given to them alone. Limited roles and removals are in user_grants.
CREATE OR REPLACE VIEW user_permissions AS
  SELECT ur.user_id, rp.permission, ur.branch_id FROM user_roles ur JOIN role_permissions rp USING (role_id)
    WHERE num_nonnulls(ur.ministry_id, ur.life_stage_id, ur.location_id) = 0
  UNION
  -- A head finds and adds people anywhere at the ministry's place. What they do at events is in user_grants, for that ministry.
  SELECT u.id, p, m.branch_id FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  CROSS JOIN unnest(ARRAY['attendee.search_limited', 'attendee.create']) p
  UNION
  SELECT u.id, 'attendee.minors', m.branch_id FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  JOIN life_stages l ON l.id = m.life_stage_id AND l.for_children
  UNION
  SELECT user_id, permission, branch_id FROM user_exceptions
    WHERE allow AND num_nonnulls(ministry_id, life_stage_id, location_id) = 0;

-- Everything that decides what someone may do. ministry_stage is the life stage of a limiting ministry: its events.
CREATE VIEW user_grants AS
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
    'checkin.perform', 'attendance.override', 'checkin.by_name', 'report.view', 'report.export']) p  UNION ALL
  SELECT user_id, permission, branch_id, ministry_id, life_stage_id, location_id, allow FROM user_exceptions
  WHERE NOT allow OR num_nonnulls(ministry_id, life_stage_id, location_id) = 1;

GRANT SELECT, INSERT, DELETE ON user_exceptions TO church_app;
GRANT SELECT ON user_permissions, user_grants TO church_app;

-- Testing as a role can be limited the same way.
ALTER TABLE sessions
  ADD COLUMN view_as_ministry_id uuid REFERENCES ministries ON DELETE SET NULL,
  ADD COLUMN view_as_life_stage_id uuid REFERENCES life_stages ON DELETE SET NULL,
  ADD COLUMN view_as_location_id uuid REFERENCES locations ON DELETE SET NULL;
