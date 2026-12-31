-- Production impact: quick on a small database, but it replaces two unique indexes, so app versions from before
-- this migration can no longer check people in. To roll back past it, restore the backup taken before the deploy.

-- One church identity: a staff account belongs to a person's church record. Older accounts are linked by hand.
ALTER TABLE users ADD COLUMN attendee_id uuid UNIQUE REFERENCES attendees;

-- Encrypted with APP_SECRET, so a card can be shown again. Empty for codes issued earlier and for cancelled ones.
ALTER TABLE attendee_identifiers ADD COLUMN sealed_token text;

-- Recurring events (Sunday services) have no registration or check-in, only dated sessions and volunteers.
ALTER TABLE events ADD COLUMN recurring boolean NOT NULL DEFAULT false;
ALTER TABLE events ALTER COLUMN reg_opens_at DROP NOT NULL, ALTER COLUMN reg_closes_at DROP NOT NULL;
ALTER TABLE events ADD CONSTRAINT registration_period
  CHECK (recurring = (reg_opens_at IS NULL) AND recurring = (reg_closes_at IS NULL));

-- The kinds of volunteer work someone does, such as usher or sound.
ALTER TABLE attendees ADD COLUMN volunteer_roles text[] NOT NULL DEFAULT '{}';

CREATE TABLE locations (
  id uuid PRIMARY KEY,
  name text NOT NULL CONSTRAINT one_location_name UNIQUE,
  address text,
  seats int CHECK (seats > 0),
  is_active boolean NOT NULL DEFAULT true
);
-- With a location, location_text is a copy of its name and address. Without one, it is whatever was typed.
ALTER TABLE events ADD COLUMN location_id uuid REFERENCES locations;
CREATE INDEX ON events (location_id);

CREATE TABLE weekly_times (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  name text,
  weekday int NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0 is Sunday
  start_time time NOT NULL,
  end_time time NOT NULL,
  CHECK (end_time > start_time)
);
CREATE INDEX ON weekly_times (event_id);

-- Every event has at least one session, and check-in is per session.
-- events.starts_at and ends_at stay as the start of the first session and the end of the last one.
CREATE TABLE event_sessions (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  name text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  weekly_time_id uuid REFERENCES weekly_times ON DELETE SET NULL,
  service_date date,
  CHECK (ends_at > starts_at),
  UNIQUE (weekly_time_id, service_date)
);
CREATE INDEX ON event_sessions (event_id, starts_at);
INSERT INTO event_sessions (id, event_id, starts_at, ends_at)
  SELECT gen_random_uuid(), id, starts_at, ends_at FROM events;

ALTER TABLE attendance_records ADD COLUMN session_id uuid REFERENCES event_sessions;
UPDATE attendance_records t SET session_id = s.id FROM event_sessions s WHERE s.event_id = t.event_id;
ALTER TABLE attendance_records ALTER COLUMN session_id SET NOT NULL;
DROP INDEX one_check_in;
CREATE UNIQUE INDEX one_check_in ON attendance_records (session_id, attendee_id) WHERE status = 'valid';
CREATE INDEX ON attendance_records (event_id, attendee_id);

ALTER TABLE check_in_requests ADD COLUMN session_id uuid REFERENCES event_sessions;
UPDATE check_in_requests c SET session_id = s.id FROM event_sessions s WHERE s.event_id = c.event_id;
ALTER TABLE check_in_requests ALTER COLUMN session_id SET NOT NULL;
DROP INDEX one_pending_request;
CREATE UNIQUE INDEX one_pending_request ON check_in_requests (session_id, attendee_id) WHERE status = 'pending';
CREATE INDEX ON check_in_requests (event_id);

CREATE TABLE session_volunteers (
  session_id uuid NOT NULL REFERENCES event_sessions ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES attendees,
  role text NOT NULL,
  assigned_by uuid REFERENCES users,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, attendee_id)
);
CREATE INDEX ON session_volunteers (attendee_id);

-- How many people each session of the event needs in each role. Volunteers with an account can fill these themselves.
CREATE TABLE volunteer_needs (
  event_id uuid NOT NULL REFERENCES events,
  role text NOT NULL,
  needed int NOT NULL CHECK (needed > 0),
  PRIMARY KEY (event_id, role)
);

-- Once assigned, a volunteer has to ask before leaving a slot or moving to another one in the same event.
CREATE TABLE volunteer_requests (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  session_id uuid NOT NULL REFERENCES event_sessions ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES attendees,
  to_session_id uuid REFERENCES event_sessions ON DELETE CASCADE, -- both empty: they want to step down
  to_role text,
  reason text NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  CHECK ((to_session_id IS NULL) = (to_role IS NULL))
);
CREATE UNIQUE INDEX one_volunteer_request ON volunteer_requests (session_id, attendee_id) WHERE status = 'pending';
CREATE INDEX ON volunteer_requests (event_id);
CREATE INDEX ON volunteer_requests (attendee_id);

-- Tells volunteers what someone else changed about their serving. Shown in the app until they have read it.
CREATE TABLE volunteer_notices (
  id uuid PRIMARY KEY,
  attendee_id uuid NOT NULL REFERENCES attendees,
  session_id uuid NOT NULL REFERENCES event_sessions ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('assigned', 'role_changed', 'removed', 'approved', 'declined')),
  role text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX ON volunteer_notices (attendee_id) WHERE read_at IS NULL;

CREATE TABLE dgroups (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  meeting text,
  leader_attendee_id uuid REFERENCES attendees, -- empty only after the leader's details were erased
  branch_id uuid NOT NULL REFERENCES branches,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON dgroups (leader_attendee_id);
CREATE TABLE dgroup_members (
  attendee_id uuid CONSTRAINT one_dgroup PRIMARY KEY REFERENCES attendees, -- a member of one D-group at a time
  dgroup_id uuid NOT NULL REFERENCES dgroups ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON dgroup_members (dgroup_id);

-- A new database gets these from the seed instead.
INSERT INTO role_permissions SELECT id, 'location.manage' FROM roles WHERE name = 'Church Administrator' ON CONFLICT DO NOTHING;
INSERT INTO role_permissions SELECT id, 'attendee.reprint' FROM roles WHERE name = 'Church Administrator' ON CONFLICT DO NOTHING;
INSERT INTO role_permissions SELECT id, 'dgroup.manage' FROM roles WHERE name = 'Church Administrator' ON CONFLICT DO NOTHING;
INSERT INTO role_permissions SELECT id, 'dgroup.lead' FROM roles WHERE name = 'D-group Leader' ON CONFLICT DO NOTHING;

-- Any signed-in person can serve, so this role needs no permissions of its own.
INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'Volunteer' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING;

GRANT SELECT, INSERT, UPDATE ON locations, volunteer_requests, volunteer_notices TO church_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON volunteer_needs, weekly_times, event_sessions, session_volunteers, dgroups, dgroup_members TO church_app;

-- Removes who someone was but keeps that they attended, so event totals stay right.
-- It runs as the owner because the app itself may not change the audit log or saved reports.
-- Returns the names of the saved reports it changed.
CREATE OR REPLACE FUNCTION erase_attendee(target uuid, erased_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  person_church_id text;
  person_names text[];
  account uuid;
  field constant text := '(?:"(?:[^"]|"")*"|[^",\r\n]*)';
BEGIN
  SELECT ARRAY[lower(first_name), lower(last_name)] INTO person_names FROM attendees WHERE id = target;
  UPDATE attendees SET volunteer_roles = '{}', status = 'erased', first_name = 'Removed', last_name = 'person', birth_date = '1900-01-01',
    phone = NULL, phone_normalized = NULL, email = NULL, guardian_attendee_id = NULL, guardian_name = NULL,
    guardian_phone = NULL, guardian_consent_at = NULL, guardian_consent_by = NULL, guardian_verified_at = NULL,
    guardian_verified_by = NULL, updated_at = now(), updated_by = erased_by
  WHERE id = target AND status <> 'erased' RETURNING church_id INTO person_church_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'nothing to erase'; END IF;

  UPDATE attendee_identifiers SET revoked_at = COALESCE(revoked_at, now()), sealed_token = NULL WHERE attendee_id = target;

  -- Someone who will not be coming should not hold a place.
  UPDATE event_registrations r SET status = 'cancelled', cancelled_at = now() FROM events e
  WHERE e.id = r.event_id AND r.attendee_id = target AND r.status = 'registered' AND e.starts_at > now()
    AND NOT EXISTS (SELECT 1 FROM attendance_records t
                    WHERE t.event_id = e.id AND t.attendee_id = target AND t.status = 'valid');
  UPDATE check_in_requests SET status = 'rejected', decided_by = erased_by, decided_at = now()
  WHERE attendee_id = target AND status = 'pending';

  DELETE FROM volunteer_notices WHERE attendee_id = target;
  DELETE FROM volunteer_requests WHERE attendee_id = target;
  DELETE FROM session_volunteers WHERE attendee_id = target;
  DELETE FROM dgroup_members WHERE attendee_id = target;
  -- D-groups are often named after their leader.
  UPDATE audit_logs SET before_json = NULL, after_json = NULL
  WHERE entity_type = 'dgroup' AND (before_json->>'leaderId' = target::text OR after_json->>'leaderId' = target::text
    OR entity_id IN (SELECT id::text FROM dgroups WHERE leader_attendee_id = target));
  UPDATE dgroups SET leader_attendee_id = NULL,
    name = CASE WHEN EXISTS (SELECT 1 FROM unnest(person_names) n WHERE strpos(lower(name), n) > 0) THEN 'D-group without a leader' ELSE name END,
    meeting = CASE WHEN EXISTS (SELECT 1 FROM unnest(person_names) n WHERE strpos(lower(meeting), n) > 0) THEN NULL ELSE meeting END
  WHERE leader_attendee_id = target;

  SELECT id INTO account FROM users WHERE attendee_id = target;
  IF account IS NOT NULL THEN
    DELETE FROM sessions WHERE user_id = account;
    DELETE FROM password_links WHERE user_id = account;
    UPDATE users SET email = 'erased-' || id || '@invalid', full_name = 'Removed person', status = 'inactive',
      password_hash = NULL, mfa_secret = NULL, mfa_enabled = false WHERE id = account;
    UPDATE audit_logs SET ip = NULL WHERE actor_user_id = account;
    UPDATE audit_logs SET before_json = NULL, after_json = NULL WHERE entity_type = 'user' AND entity_id = account::text;
  END IF;

  -- Staff type reasons freely, so they may name the person.
  UPDATE check_in_requests SET reason = 'Removed' WHERE attendee_id = target;
  UPDATE attendance_records SET override_reason = CASE WHEN override_reason IS NOT NULL THEN 'Removed' END,
    void_reason = CASE WHEN void_reason IS NOT NULL THEN 'Removed' END
  WHERE attendee_id = target;
  UPDATE audit_logs SET before_json = NULL, after_json = NULL,
    reason = CASE WHEN reason IS NOT NULL THEN 'Removed' END,
    ip = CASE WHEN actor_user_id IS NOT NULL THEN ip END -- without an actor, the address is the person's own
  WHERE entity_id = target::text
     OR entity_id IN (SELECT id::text FROM event_registrations WHERE attendee_id = target
                      UNION ALL SELECT id::text FROM attendance_records WHERE attendee_id = target
                      UNION ALL SELECT id::text FROM check_in_requests WHERE attendee_id = target);

  -- Report columns: Church ID, last name, first name, five attendance columns (six since sessions were added), reason.
  RETURN QUERY
  UPDATE event_archives SET content = regexp_replace(content,
      '(\n' || person_church_id || '),' || field || ',' || field || '((?:,' || field || '){5,6}),' || field || '(?=\r\n)',
      '\1,person,Removed\2,', 'g')
  WHERE strpos(content, person_church_id) > 0
  RETURNING filename;
END $$;
