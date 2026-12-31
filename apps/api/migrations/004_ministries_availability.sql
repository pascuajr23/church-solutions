-- Production impact: quick on a small database. After the SQL files, migrate.ts gives every account without a church
-- record one of its own. To roll back past this, restore the backup taken before the deploy.

-- Not known for people whose record was made from their account.
ALTER TABLE attendees ALTER COLUMN birth_date DROP NOT NULL, ALTER COLUMN consent_recorded_at DROP NOT NULL;

CREATE TABLE ministries (
  id uuid PRIMARY KEY,
  name text NOT NULL
);
CREATE UNIQUE INDEX one_ministry_name ON ministries (lower(name));
-- Each role belongs to one ministry, so a role on an event says which head decides about it.
CREATE TABLE ministry_roles (
  ministry_id uuid NOT NULL REFERENCES ministries ON DELETE CASCADE,
  name text NOT NULL,
  position int NOT NULL
);
CREATE UNIQUE INDEX one_ministry_role ON ministry_roles (lower(name));
CREATE INDEX ON ministry_roles (ministry_id);
CREATE TABLE ministry_members (
  ministry_id uuid NOT NULL REFERENCES ministries ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES attendees,
  roles text[] NOT NULL DEFAULT '{}',
  is_head boolean NOT NULL DEFAULT false,
  PRIMARY KEY (ministry_id, attendee_id)
);
CREATE INDEX ON ministry_members (attendee_id);

WITH list (name, roles) AS (VALUES
  ('Ushers', ARRAY['Usher']),
  ('Music', ARRAY['Vocals', 'Acoustic guitar', 'Electric guitar', 'Bass', 'Drums', 'Keyboard']),
  ('Live production', ARRAY['Sound', 'Lights', 'Camera', 'Slides'])),
made AS (INSERT INTO ministries SELECT gen_random_uuid(), name FROM list RETURNING id, name)
INSERT INTO ministry_roles SELECT made.id, r.name, r.n FROM made JOIN list USING (name), unnest(list.roles) WITH ORDINALITY r(name, n);

-- Volunteer work typed on a person moves to the ministry with that role. The old column is no longer used.
WITH typed AS (
  SELECT DISTINCT ON (lower(r)) trim(r) AS name FROM attendees, unnest(volunteer_roles) r
  WHERE trim(r) <> '' AND NOT EXISTS (SELECT 1 FROM ministry_roles m WHERE lower(m.name) = lower(trim(r)))),
made AS (INSERT INTO ministries SELECT gen_random_uuid(), 'Other volunteers' WHERE EXISTS (SELECT 1 FROM typed) RETURNING id)
INSERT INTO ministry_roles SELECT made.id, typed.name, row_number() OVER (ORDER BY lower(typed.name)) FROM made, typed;
INSERT INTO ministry_members (ministry_id, attendee_id, roles)
  SELECT m.ministry_id, a.id, array_agg(DISTINCT m.name) FROM attendees a, unnest(a.volunteer_roles) r
  JOIN ministry_roles m ON lower(m.name) = lower(trim(r)) GROUP BY 1, 2;

-- Nobody without a row has said they are away.
CREATE TABLE availability (
  attendee_id uuid PRIMARY KEY REFERENCES attendees,
  weekdays int[] NOT NULL, -- the days they can serve, 0 is Sunday
  away datemultirange NOT NULL DEFAULT '{}'
);

-- Signing up now waits for approval too. For a sign-up, both sessions are the one they want to serve at.
ALTER TABLE volunteer_requests ADD COLUMN signup boolean NOT NULL DEFAULT false;
ALTER TABLE volunteer_notices DROP CONSTRAINT volunteer_notices_kind_check;
ALTER TABLE volunteer_notices ADD CONSTRAINT volunteer_notices_kind_check
  CHECK (kind IN ('assigned', 'role_changed', 'removed', 'approved', 'declined', 'signup_declined'));

-- What the home page says about the church.
ALTER TABLE settings ADD COLUMN about text NOT NULL DEFAULT '';

-- The photo above an event's sign-up page. Kept here so the database backup has it too.
CREATE TABLE event_banners (
  event_id uuid PRIMARY KEY REFERENCES events,
  image bytea NOT NULL,
  type text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON event_banners TO church_app;

-- Erasing someone also takes them out of ministries.
CREATE FUNCTION forget_volunteer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM ministry_members WHERE attendee_id = NEW.id;
  DELETE FROM availability WHERE attendee_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER forget_volunteer AFTER UPDATE OF status ON attendees
  FOR EACH ROW WHEN (NEW.status = 'erased') EXECUTE FUNCTION forget_volunteer();

-- Some permissions were split, so everyone keeps what they could do.
INSERT INTO role_permissions SELECT role_id, new FROM role_permissions JOIN (VALUES
  ('event.manage', 'volunteer.manage'), ('report.export', 'report.view'), ('settings.manage', 'branch.manage')) split(old, new)
  ON old = permission ON CONFLICT DO NOTHING;
-- More ready-made roles. A new database gets them from the seed instead.
WITH list (name, permissions) AS (VALUES
  ('Volunteer Coordinator', ARRAY['attendee.search_limited', 'event.read', 'event.all', 'volunteer.manage', 'ministry.manage']),
  ('D-group Coordinator', ARRAY['attendee.search_limited', 'dgroup.manage']),
  ('Reports Viewer', ARRAY['event.read', 'event.all', 'report.view', 'report.export']),
  ('Facilities Manager', ARRAY['location.manage'])),
made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), name FROM list WHERE EXISTS (SELECT 1 FROM roles)
         ON CONFLICT DO NOTHING RETURNING id, name)
INSERT INTO role_permissions SELECT made.id, unnest(list.permissions) FROM made JOIN list USING (name);

-- Leading a D-group is not a staff role: whoever leads one can register its members. Kept while someone still has it.
DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles r WHERE name = 'D-group Leader' AND NOT is_system
  AND NOT EXISTS (SELECT 1 FROM user_roles u WHERE u.role_id = r.id));
DELETE FROM roles r WHERE name = 'D-group Leader' AND NOT is_system AND NOT EXISTS (SELECT 1 FROM user_roles u WHERE u.role_id = r.id);

-- Everyone who can sign in may start and lead a D-group, so this permission is gone.
DELETE FROM role_permissions WHERE permission = 'dgroup.lead';
INSERT INTO role_permissions SELECT id, 'ministry.manage' FROM roles WHERE name = 'Church Administrator' ON CONFLICT DO NOTHING;

-- What someone may do: their roles, and for a ministry head also making events and staffing them.
CREATE VIEW user_permissions AS
  SELECT user_id, permission FROM user_roles JOIN role_permissions USING (role_id)
  UNION
  SELECT u.id, p FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  CROSS JOIN unnest(ARRAY['attendee.search_limited', 'attendee.create', 'event.read', 'event.manage', 'volunteer.manage',
    'registration.manage', 'checkin.perform', 'attendance.override', 'report.view', 'report.export']) p
  WHERE EXISTS (SELECT 1 FROM ministry_members m WHERE m.attendee_id = a.id AND m.is_head);
GRANT SELECT ON user_permissions TO church_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ministries, ministry_roles, ministry_members, availability TO church_app;
