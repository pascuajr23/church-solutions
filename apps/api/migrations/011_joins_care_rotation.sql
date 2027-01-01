-- Satellite administrators may choose volunteers from other satellites, like hub administrators.
INSERT INTO role_permissions SELECT id, 'volunteer.cross' FROM roles WHERE name = 'Satellite Administrator' ON CONFLICT DO NOTHING;

-- Pastors look after people and ministry at their satellite, without accounts, settings or erasing.
-- A new database gets it from the seed instead.
WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'Pastor' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY['attendee.read', 'attendee.create', 'attendee.write', 'attendee.search_limited',
  'event.read', 'event.manage', 'event.all', 'volunteer.manage', 'volunteer.cross', 'registration.manage', 'checkin.perform',
  'attendance.override', 'dgroup.manage', 'ministry.manage', 'glc.manage', 'report.view', 'analytics.view',
  'care.manage', 'care.private']) FROM made;

-- Asking to join a D-group or a ministry. The leader or head, or someone who manages them there, answers.
CREATE TABLE join_requests (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('dgroup', 'ministry')),
  target_id uuid NOT NULL, -- a D-group or a ministry; removed with it by the triggers below
  attendee_id uuid NOT NULL REFERENCES attendees,
  roles text[] NOT NULL DEFAULT '{}', -- for a ministry: what they would like to do
  message text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES users,
  decided_at timestamptz
);
CREATE UNIQUE INDEX one_join_request ON join_requests (kind, target_id, attendee_id) WHERE status = 'pending';
CREATE INDEX ON join_requests (target_id) WHERE status = 'pending';
CREATE INDEX ON join_requests (attendee_id);
CREATE FUNCTION forget_join_requests() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM join_requests WHERE target_id = OLD.id;
  RETURN NULL;
END $$;
CREATE TRIGGER dgroup_join_requests AFTER DELETE ON dgroups FOR EACH ROW EXECUTE FUNCTION forget_join_requests();
CREATE TRIGGER ministry_join_requests AFTER DELETE ON ministries FOR EACH ROW EXECUTE FUNCTION forget_join_requests();

GRANT SELECT, INSERT, UPDATE, DELETE ON join_requests TO church_app;

-- Prayer and care requests. 'team' is read by the care team there, 'pastors' only by those who see private ones.
CREATE TABLE care_requests (
  id uuid PRIMARY KEY,
  branch_id uuid NOT NULL REFERENCES branches,
  attendee_id uuid NOT NULL REFERENCES attendees, -- who it is for
  kind text NOT NULL CHECK (kind IN ('prayer', 'care')),
  body text NOT NULL,
  privacy text NOT NULL CHECK (privacy IN ('team', 'pastors')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'praying', 'followed_up', 'closed')),
  notes text, -- for the care team only, never shown to the person
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON care_requests (branch_id, status);
CREATE INDEX ON care_requests (attendee_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON care_requests TO church_app;

-- Members are told pastors-only requests are read by pastors, so administrators get the care team's view only.
INSERT INTO role_permissions SELECT id, 'care.manage' FROM roles WHERE name IN ('Satellite Administrator', 'Hub Administrator') ON CONFLICT DO NOTHING;
WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'Care Team' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY['attendee.search_limited', 'care.manage']) FROM made;

-- Volunteers picked by a rotation say yes first. Everyone assigned before then has already agreed.
ALTER TABLE session_volunteers ADD COLUMN answer text NOT NULL DEFAULT 'accepted' CHECK (answer IN ('pending', 'accepted'));

-- A volunteer asks someone who does the same role to take their place. It moves once they accept.
CREATE TABLE swap_offers (
  id uuid PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES event_sessions ON DELETE CASCADE,
  from_attendee_id uuid NOT NULL REFERENCES attendees,
  to_attendee_id uuid NOT NULL REFERENCES attendees,
  role text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz
);
CREATE UNIQUE INDEX one_swap_offer ON swap_offers (session_id, from_attendee_id) WHERE status = 'pending';
CREATE INDEX ON swap_offers (to_attendee_id) WHERE status = 'pending';
GRANT SELECT, INSERT, UPDATE, DELETE ON swap_offers TO church_app;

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
  DELETE FROM pickup_people WHERE child_id = NEW.id OR attendee_id = NEW.id;
  DELETE FROM notifications WHERE attendee_id = NEW.id;
  DELETE FROM join_requests WHERE attendee_id = NEW.id;
  DELETE FROM care_requests WHERE attendee_id = NEW.id;
  DELETE FROM swap_offers WHERE NEW.id IN (from_attendee_id, to_attendee_id);
  RETURN NULL;
END $$;

ALTER FUNCTION merge_attendee(uuid, uuid, uuid) RENAME TO merge_attendee_before_011;
REVOKE ALL ON FUNCTION merge_attendee_before_011(uuid, uuid, uuid) FROM church_app;
CREATE FUNCTION merge_attendee(kept uuid, duplicate uuid, merged_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE care_requests SET attendee_id = kept WHERE attendee_id = duplicate;
  -- One waiting request per place: the duplicate's goes where the kept record has none.
  DELETE FROM join_requests d WHERE d.attendee_id = duplicate AND d.status = 'pending' AND EXISTS (
    SELECT 1 FROM join_requests k WHERE k.attendee_id = kept AND k.kind = d.kind AND k.target_id = d.target_id AND k.status = 'pending');
  UPDATE join_requests SET attendee_id = kept WHERE attendee_id = duplicate;
  -- Offers waiting between the two records, or from the duplicate, lapse.
  UPDATE swap_offers SET status = 'cancelled' WHERE status = 'pending' AND duplicate IN (from_attendee_id, to_attendee_id);
  UPDATE swap_offers SET from_attendee_id = kept WHERE from_attendee_id = duplicate;
  UPDATE swap_offers SET to_attendee_id = kept WHERE to_attendee_id = duplicate;
  RETURN QUERY SELECT * FROM merge_attendee_before_011(kept, duplicate, merged_by);
END $$;
REVOKE ALL ON FUNCTION merge_attendee(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION merge_attendee(uuid, uuid, uuid) TO church_app;
