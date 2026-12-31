-- Production impact: replaces the user_permissions view and moves roles, ministries and locations under a satellite, so
-- versions from before this migration do not work with it. To roll back past it, restore the backup taken before the deploy.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- One tree: the whole church, hubs, and satellites. A satellite can also have satellites under it.
-- A role, event, ministry or location belongs to one place. A role there also counts for every place under it.
ALTER TABLE branches
  ADD COLUMN kind text NOT NULL DEFAULT 'satellite' CHECK (kind IN ('church', 'hub', 'satellite')),
  ADD COLUMN parent_id uuid REFERENCES branches,
  ADD COLUMN address text,
  ADD COLUMN contact text,
  -- Volunteers get a warning after this many months without a D-group meeting.
  ADD COLUMN dgroup_warning_months int NOT NULL DEFAULT 3 CHECK (dgroup_warning_months BETWEEN 1 AND 24);
CREATE UNIQUE INDEX one_church ON branches (kind) WHERE kind = 'church';

-- Every place with each place under it, and itself.
CREATE TABLE branch_tree (
  ancestor_id uuid NOT NULL REFERENCES branches ON DELETE CASCADE,
  descendant_id uuid NOT NULL REFERENCES branches ON DELETE CASCADE,
  PRIMARY KEY (ancestor_id, descendant_id)
);
CREATE INDEX ON branch_tree (descendant_id);
CREATE FUNCTION rebuild_branch_tree() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('branch_tree', 0));
  DELETE FROM branch_tree;
  INSERT INTO branch_tree
    WITH RECURSIVE t(ancestor_id, descendant_id) AS (
      SELECT id, id FROM branches
      UNION SELECT t.ancestor_id, b.id FROM t JOIN branches b ON b.parent_id = t.descendant_id)
    SELECT * FROM t;
  IF EXISTS (SELECT 1 FROM branch_tree a JOIN branch_tree b ON a.ancestor_id = b.descendant_id AND a.descendant_id = b.ancestor_id
             WHERE a.ancestor_id <> a.descendant_id) THEN
    RAISE EXCEPTION 'branch loop' USING ERRCODE = 'check_violation', CONSTRAINT = 'no_branch_loop';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER rebuild_branch_tree AFTER INSERT OR UPDATE OF parent_id OR DELETE ON branches
  FOR EACH STATEMENT EXECUTE FUNCTION rebuild_branch_tree();

-- A new database gets its first places from the seed instead.
INSERT INTO branches (id, code, name, kind)
  SELECT gen_random_uuid(), 'CCF', 'Christ''s Commission Fellowship', 'church' WHERE EXISTS (SELECT 1 FROM branches);
UPDATE branches SET parent_id = (SELECT id FROM branches WHERE kind = 'church') WHERE kind <> 'church';
ALTER TABLE branches ADD CONSTRAINT church_on_top CHECK ((kind = 'church') = (parent_id IS NULL));

-- Where each role counts. Until now every role counted everywhere: administrators keep that, others get their own satellite.
ALTER TABLE user_roles ADD COLUMN branch_id uuid REFERENCES branches;
UPDATE user_roles ur SET branch_id = CASE WHEN r.is_system THEN (SELECT id FROM branches WHERE kind = 'church') ELSE COALESCE(a.branch_id, (SELECT id FROM branches WHERE kind = 'satellite' ORDER BY created_at LIMIT 1)) END
  FROM roles r, users u LEFT JOIN attendees a ON a.id = u.attendee_id WHERE r.id = ur.role_id AND u.id = ur.user_id;
ALTER TABLE user_roles ALTER COLUMN branch_id SET NOT NULL, DROP CONSTRAINT user_roles_pkey, ADD PRIMARY KEY (user_id, role_id, branch_id);

-- What existed before belongs to the first satellite.
ALTER TABLE locations ADD COLUMN branch_id uuid REFERENCES branches;
ALTER TABLE ministries ADD COLUMN branch_id uuid REFERENCES branches;
ALTER TABLE ministry_roles ADD COLUMN branch_id uuid REFERENCES branches;
UPDATE locations SET branch_id = (SELECT id FROM branches WHERE kind = 'satellite' ORDER BY created_at LIMIT 1);
UPDATE ministries SET branch_id = (SELECT id FROM branches WHERE kind = 'satellite' ORDER BY created_at LIMIT 1);
-- In a new database there is no satellite yet. The seed adds the ministries together with the satellite.
DELETE FROM ministries WHERE branch_id IS NULL;
UPDATE ministry_roles r SET branch_id = m.branch_id FROM ministries m WHERE m.id = r.ministry_id;
ALTER TABLE locations ALTER COLUMN branch_id SET NOT NULL, DROP CONSTRAINT one_location_name;
CREATE UNIQUE INDEX one_location_name ON locations (branch_id, lower(name));
ALTER TABLE ministries ALTER COLUMN branch_id SET NOT NULL;
ALTER TABLE ministry_roles ALTER COLUMN branch_id SET NOT NULL;
DROP INDEX one_ministry_name;
CREATE UNIQUE INDEX one_ministry_name ON ministries (branch_id, lower(name));
DROP INDEX one_ministry_role;
CREATE UNIQUE INDEX one_ministry_role ON ministry_roles (branch_id, lower(name));

-- The ministries a satellite starts with, leaving out any it already has. They can be changed or removed.
CREATE FUNCTION add_default_ministries(satellite uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  item record;
  made uuid;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('NXTGEN', ARRAY['Kids teacher', 'Kids assistant']),
    ('Elevate', ARRAY['Elevate host', 'Elevate facilitator']),
    ('B1G', ARRAY['B1G host', 'B1G facilitator']),
    ('Ushers', ARRAY['Usher', 'Greeter']),
    ('Registration', ARRAY['Registration', 'Check-in']),
    ('Music', ARRAY['Vocals', 'Acoustic guitar', 'Electric guitar', 'Bass', 'Drums', 'Keyboard']),
    ('Live production', ARRAY['Sound', 'Lights', 'Camera', 'Slides'])) d(name, roles)
  LOOP
    INSERT INTO ministries (id, name, branch_id) VALUES (gen_random_uuid(), item.name, satellite) ON CONFLICT DO NOTHING RETURNING id INTO made;
    IF made IS NOT NULL THEN
      INSERT INTO ministry_roles (ministry_id, name, position, branch_id)
        SELECT made, r, n, satellite FROM unnest(item.roles) WITH ORDINALITY x(r, n) ON CONFLICT DO NOTHING;
      IF NOT EXISTS (SELECT 1 FROM ministry_roles WHERE ministry_id = made) THEN DELETE FROM ministries WHERE id = made; END IF;
    END IF;
  END LOOP;
END $$;
SELECT add_default_ministries(id) FROM branches WHERE kind = 'satellite';

-- People needed on one date only, such as a guest instrument or a choir that sings every other week.
ALTER TABLE volunteer_needs ADD COLUMN session_id uuid REFERENCES event_sessions ON DELETE CASCADE, DROP CONSTRAINT volunteer_needs_pkey;
CREATE UNIQUE INDEX one_need ON volunteer_needs (event_id, lower(role), session_id) NULLS NOT DISTINCT;
CREATE INDEX ON volunteer_needs (session_id);

-- Registration can stay open until the event is over.
ALTER TABLE events DROP CONSTRAINT events_check1;
ALTER TABLE events ADD CONSTRAINT registration_ends CHECK (reg_closes_at <= ends_at);

-- What a D-group leader writes down about each meeting.
CREATE TABLE dgroup_meetings (
  id uuid PRIMARY KEY,
  dgroup_id uuid REFERENCES dgroups ON DELETE SET NULL, -- kept without its D-group, because it still says who came
  met_at timestamptz NOT NULL,
  topic text NOT NULL,
  notes text,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON dgroup_meetings (dgroup_id, met_at);
-- Includes the leader, when they were there.
CREATE TABLE dgroup_meeting_people (
  meeting_id uuid NOT NULL REFERENCES dgroup_meetings ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES attendees,
  PRIMARY KEY (meeting_id, attendee_id)
);
CREATE INDEX ON dgroup_meeting_people (attendee_id);

-- GLC. The courses are the same for the whole church, and every satellite holds its own classes.
CREATE TABLE glc_courses (
  id uuid PRIMARY KEY,
  position int NOT NULL,
  name text NOT NULL,
  description text,
  -- Books and other work to finish, in order.
  requirements text[] NOT NULL DEFAULT '{}',
  min_attendance int NOT NULL DEFAULT 80 CHECK (min_attendance BETWEEN 0 AND 100), -- percent of the class sessions
  is_active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX one_glc_course ON glc_courses (lower(name));
INSERT INTO glc_courses (id, position, name) VALUES
  (gen_random_uuid(), 1, 'GLC 1'), (gen_random_uuid(), 2, 'GLC 2'), (gen_random_uuid(), 3, 'GLC 3');
CREATE TABLE glc_classes (
  id uuid PRIMARY KEY,
  course_id uuid NOT NULL REFERENCES glc_courses,
  branch_id uuid NOT NULL REFERENCES branches,
  name text NOT NULL,
  teacher_id uuid REFERENCES attendees,
  location_id uuid REFERENCES locations,
  location_text text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished', 'cancelled')),
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON glc_classes (branch_id);
CREATE INDEX ON glc_classes (location_id);
CREATE INDEX ON glc_classes (teacher_id);
CREATE TABLE glc_sessions (
  id uuid PRIMARY KEY,
  class_id uuid NOT NULL REFERENCES glc_classes ON DELETE CASCADE,
  topic text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX ON glc_sessions (class_id, starts_at);
CREATE TABLE glc_enrollments (
  class_id uuid NOT NULL REFERENCES glc_classes ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES attendees,
  status text NOT NULL DEFAULT 'enrolled' CHECK (status IN ('enrolled', 'completed', 'dropped')),
  requirements_done text[] NOT NULL DEFAULT '{}',
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  PRIMARY KEY (class_id, attendee_id),
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE INDEX ON glc_enrollments (attendee_id);
CREATE TABLE glc_attendance (
  session_id uuid NOT NULL REFERENCES glc_sessions ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES attendees,
  PRIMARY KEY (session_id, attendee_id)
);
CREATE INDEX ON glc_attendance (attendee_id);

-- Which place a record belongs to. Used to decide who may open it, and which satellite sees it in its audit log.
CREATE FUNCTION branch_of(kind text, record text) RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE
  target uuid;
BEGIN
  IF record IS NULL OR record !~ '^[0-9a-fA-F-]{36}$' THEN RETURN NULL; END IF;
  target := record::uuid;
  RETURN CASE kind
    WHEN 'branch' THEN (SELECT id FROM branches WHERE id = target)
    WHEN 'event' THEN (SELECT branch_id FROM events WHERE id = target)
    WHEN 'attendee' THEN (SELECT branch_id FROM attendees WHERE id = target)
    WHEN 'user' THEN (SELECT a.branch_id FROM users u JOIN attendees a ON a.id = u.attendee_id WHERE u.id = target)
    WHEN 'location' THEN (SELECT branch_id FROM locations WHERE id = target)
    WHEN 'ministry' THEN (SELECT branch_id FROM ministries WHERE id = target)
    WHEN 'dgroup' THEN (SELECT branch_id FROM dgroups WHERE id = target)
    WHEN 'glc_class' THEN (SELECT branch_id FROM glc_classes WHERE id = target)
    WHEN 'registration' THEN (SELECT e.branch_id FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.id = target)
    WHEN 'attendance' THEN (SELECT e.branch_id FROM attendance_records r JOIN events e ON e.id = r.event_id WHERE r.id = target)
    WHEN 'check_in_request' THEN (SELECT e.branch_id FROM check_in_requests r JOIN events e ON e.id = r.event_id WHERE r.id = target)
  END;
END $$;
ALTER TABLE audit_logs ADD COLUMN branch_id uuid REFERENCES branches;
UPDATE audit_logs SET branch_id = branch_of(entity_type, entity_id);
CREATE INDEX ON audit_logs (branch_id, id);

-- What someone may do, and where: their roles, and for a ministry head also making events at that satellite.
DROP VIEW user_permissions;
CREATE VIEW user_permissions AS
  SELECT ur.user_id, rp.permission, ur.branch_id FROM user_roles ur JOIN role_permissions rp USING (role_id)
  UNION
  SELECT u.id, p, m.branch_id FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  CROSS JOIN unnest(ARRAY['attendee.search_limited', 'attendee.create', 'event.read', 'event.manage', 'volunteer.manage',
    'registration.manage', 'checkin.perform', 'attendance.override', 'report.view', 'report.export']) p;

-- Volunteers who serve as Registration or Check-in may do that work, at that event only, until a day after they serve.
CREATE VIEW event_duties AS
  SELECT DISTINCT u.id AS user_id, s.event_id, p AS permission
  FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
  JOIN users u ON u.attendee_id = v.attendee_id JOIN attendees a ON a.id = v.attendee_id AND a.status = 'active'
  CROSS JOIN unnest(CASE lower(v.role)
    WHEN 'registration' THEN ARRAY['event.read', 'registration.manage', 'checkin.perform']
    WHEN 'check-in' THEN ARRAY['event.read', 'checkin.perform'] ELSE '{}' END) p
  WHERE e.status IN ('published', 'closed') AND s.ends_at > now() - interval '1 day';

-- Some permissions are new, so everyone keeps what they could do.
INSERT INTO role_permissions SELECT role_id, new FROM role_permissions JOIN (VALUES ('branch.manage', 'branch.settings')) x(old, new)
  ON old = permission ON CONFLICT DO NOTHING;
UPDATE roles SET name = 'Satellite Administrator' WHERE name = 'Church Administrator' AND NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Satellite Administrator');
UPDATE roles SET name = 'Ministry Head' WHERE name = 'Minister Head' AND NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Ministry Head');
INSERT INTO role_permissions SELECT r.id, p FROM roles r, unnest(ARRAY['user.manage', 'branch.settings', 'glc.manage', 'attendee.erase']) p
  WHERE r.name = 'Satellite Administrator' ON CONFLICT DO NOTHING;
-- Lists of event staff are gone, so these work at every event of their place.
INSERT INTO role_permissions SELECT id, 'event.all' FROM roles WHERE name IN ('Registration Personnel', 'Check-in Personnel') ON CONFLICT DO NOTHING;
WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'Hub Administrator' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, p.permission FROM made, (
  SELECT permission FROM role_permissions JOIN roles r ON r.id = role_id WHERE r.name = 'Satellite Administrator'
  UNION SELECT unnest(ARRAY['branch.manage', 'volunteer.cross'])) p;
WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'GLC Head' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY['attendee.search_limited', 'glc.manage']) FROM made;

-- Which privacy notice someone agreed to.
ALTER TABLE settings ADD COLUMN terms text NOT NULL DEFAULT '', ADD COLUMN notice_version int NOT NULL DEFAULT 1;
ALTER TABLE attendees ADD COLUMN consent_version int;

-- Erasing and merging also cover the new tables.
CREATE OR REPLACE FUNCTION forget_volunteer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  -- What a leader may have written about them. Taken literally.
  name text := regexp_replace(OLD.first_name, '(\W)', '\\\1', 'g') || '\s+' || regexp_replace(OLD.last_name, '(\W)', '\\\1', 'g');
BEGIN
  DELETE FROM ministry_members WHERE attendee_id = NEW.id;
  DELETE FROM availability WHERE attendee_id = NEW.id;
  UPDATE dgroup_meetings SET topic = regexp_replace(topic, name, '-', 'gi'), notes = regexp_replace(notes, name, '-', 'gi')
    WHERE id IN (SELECT meeting_id FROM dgroup_meeting_people WHERE attendee_id = NEW.id);
  DELETE FROM dgroup_meeting_people WHERE attendee_id = NEW.id;
  DELETE FROM glc_attendance WHERE attendee_id = NEW.id;
  DELETE FROM glc_enrollments WHERE attendee_id = NEW.id;
  UPDATE glc_classes SET teacher_id = NULL WHERE teacher_id = NEW.id;
  RETURN NULL;
END $$;
ALTER FUNCTION merge_attendee(uuid, uuid, uuid) RENAME TO merge_attendee_before_007;
REVOKE ALL ON FUNCTION merge_attendee_before_007(uuid, uuid, uuid) FROM church_app;
CREATE FUNCTION merge_attendee(kept uuid, duplicate uuid, merged_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO dgroup_meeting_people SELECT meeting_id, kept FROM dgroup_meeting_people WHERE attendee_id = duplicate ON CONFLICT DO NOTHING;
  INSERT INTO glc_attendance SELECT session_id, kept FROM glc_attendance WHERE attendee_id = duplicate ON CONFLICT DO NOTHING;
  INSERT INTO glc_enrollments AS k (class_id, attendee_id, status, requirements_done, enrolled_at, completed_at)
    SELECT class_id, kept, status, requirements_done, enrolled_at, completed_at FROM glc_enrollments WHERE attendee_id = duplicate
    ON CONFLICT (class_id, attendee_id) DO UPDATE SET
      requirements_done = ARRAY(SELECT DISTINCT unnest(k.requirements_done || EXCLUDED.requirements_done)),
      status = CASE WHEN 'completed' IN (k.status, EXCLUDED.status) THEN 'completed' ELSE k.status END,
      completed_at = COALESCE(k.completed_at, EXCLUDED.completed_at);
  UPDATE glc_classes SET teacher_id = kept WHERE teacher_id = duplicate;
  RETURN QUERY SELECT * FROM merge_attendee_before_007(kept, duplicate, merged_by);
END $$;
REVOKE ALL ON FUNCTION merge_attendee(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION merge_attendee(uuid, uuid, uuid) TO church_app;

-- For about 150 satellites and several hundred thousand people.
CREATE INDEX attendee_names ON attendees USING gin ((first_name || ' ' || last_name) gin_trgm_ops);
CREATE INDEX ON attendees (branch_id, id);
CREATE INDEX ON events (branch_id, starts_at);
CREATE INDEX ON events (ends_at) WHERE status IN ('published', 'closed');
CREATE INDEX ON event_sessions (starts_at);
CREATE INDEX ON event_sessions (ends_at);
CREATE INDEX ON dgroups (branch_id);
CREATE INDEX ON user_roles (branch_id);

GRANT SELECT ON user_permissions, event_duties, branch_tree TO church_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON dgroup_meetings, dgroup_meeting_people, glc_sessions, glc_enrollments, glc_attendance TO church_app;
GRANT SELECT, INSERT, UPDATE ON glc_courses, glc_classes TO church_app;
