-- Member portal notices, NxtGen drop-off and pick-up, and room bookings.
-- Production impact: new tables only. Administrators gain two permissions and a NxtGen Personnel role is added.

-- What the app tells someone. Shown in their portal; there is no email or text.
CREATE TABLE notifications (
  id uuid PRIMARY KEY,
  attendee_id uuid NOT NULL REFERENCES attendees,
  title text NOT NULL,
  body text,
  link text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX ON notifications (attendee_id, id DESC);

-- The youngest someone may be when a parent authorizes them to check a child out. Administrators change it.
ALTER TABLE settings ADD COLUMN pickup_min_age int NOT NULL DEFAULT 16 CHECK (pickup_min_age BETWEEN 0 AND 18);

-- Who may pick up a child besides the parent or guardian on the child's record, such as an older brother.
CREATE TABLE pickup_people (
  child_id uuid NOT NULL REFERENCES attendees,
  attendee_id uuid NOT NULL REFERENCES attendees,
  relation text NOT NULL,
  added_by uuid REFERENCES users,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_id, attendee_id),
  CHECK (child_id <> attendee_id)
);
CREATE INDEX ON pickup_people (attendee_id);

-- What each event needs. One-off events keep registration and check-in; weekly services had neither.
-- checkout: children are checked in and checked out only to an authorized adult, by check-in staff or NxtGen personnel.
ALTER TABLE events ADD COLUMN registration boolean NOT NULL DEFAULT true,
  ADD COLUMN checkin boolean NOT NULL DEFAULT true,
  ADD COLUMN checkout boolean NOT NULL DEFAULT false;
UPDATE events SET registration = false, checkin = false WHERE recurring;
ALTER TABLE events ADD CHECK (NOT (recurring AND registration));
-- Without registration, a check-in has neither a registration nor an override reason. The app checks which is needed.
ALTER TABLE attendance_records DROP CONSTRAINT attendance_records_check;

-- A child in a NxtGen room at one session: who brought them, and who took them home.
CREATE TABLE kid_checkins (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  session_id uuid NOT NULL REFERENCES event_sessions,
  child_id uuid NOT NULL REFERENCES attendees,
  room text NOT NULL,
  dropped_by uuid NOT NULL REFERENCES attendees,
  dropped_at timestamptz NOT NULL DEFAULT now(),
  dropped_staff uuid REFERENCES users,
  picked_by uuid REFERENCES attendees,
  picked_at timestamptz,
  picked_staff uuid REFERENCES users,
  CHECK ((picked_at IS NULL) = (picked_by IS NULL))
);
CREATE UNIQUE INDEX one_open_kid_checkin ON kid_checkins (child_id) WHERE picked_at IS NULL;
CREATE INDEX ON kid_checkins (event_id, dropped_at);
CREATE INDEX ON kid_checkins (session_id);
CREATE INDEX ON kid_checkins (dropped_at);

CREATE TABLE room_bookings (
  id uuid PRIMARY KEY,
  location_id uuid NOT NULL REFERENCES locations,
  title text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'approved', 'declined', 'cancelled')),
  requested_by uuid NOT NULL REFERENCES users,
  decided_by uuid REFERENCES users,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX ON room_bookings (location_id, starts_at);
CREATE INDEX ON room_bookings (requested_by);

GRANT SELECT, INSERT, UPDATE, DELETE ON notifications, pickup_people, kid_checkins, room_bookings TO church_app;

-- A new database gets these from the seed instead.
INSERT INTO role_permissions SELECT r.id, p FROM roles r, unnest(ARRAY['nxtgen.checkin', 'analytics.view']) p
  WHERE r.name IN ('Satellite Administrator', 'Hub Administrator') ON CONFLICT DO NOTHING;
WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'NxtGen Personnel' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY['attendee.search_limited', 'event.read', 'event.all', 'nxtgen.checkin']) FROM made;

-- Erasing and merging also cover the new tables. Drop-off records stay, like attendance, so totals stay right.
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
  RETURN NULL;
END $$;

ALTER FUNCTION merge_attendee(uuid, uuid, uuid) RENAME TO merge_attendee_before_010;
REVOKE ALL ON FUNCTION merge_attendee_before_010(uuid, uuid, uuid) FROM church_app;
CREATE FUNCTION merge_attendee(kept uuid, duplicate uuid, merged_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO pickup_people SELECT kept, attendee_id, relation, added_by, added_at FROM pickup_people
    WHERE child_id = duplicate AND attendee_id <> kept ON CONFLICT DO NOTHING;
  INSERT INTO pickup_people SELECT child_id, kept, relation, added_by, added_at FROM pickup_people
    WHERE attendee_id = duplicate AND child_id <> kept ON CONFLICT DO NOTHING;
  DELETE FROM pickup_people WHERE duplicate IN (child_id, attendee_id);
  UPDATE notifications SET attendee_id = kept WHERE attendee_id = duplicate;
  -- Only one open drop-off per child: the duplicate's is closed where the kept record already has one.
  UPDATE kid_checkins SET picked_at = now(), picked_by = dropped_by
    WHERE child_id = duplicate AND picked_at IS NULL
      AND EXISTS (SELECT 1 FROM kid_checkins WHERE child_id = kept AND picked_at IS NULL);
  UPDATE kid_checkins SET child_id = kept WHERE child_id = duplicate;
  UPDATE kid_checkins SET dropped_by = kept WHERE dropped_by = duplicate;
  UPDATE kid_checkins SET picked_by = kept WHERE picked_by = duplicate;
  RETURN QUERY SELECT * FROM merge_attendee_before_010(kept, duplicate, merged_by);
END $$;
REVOKE ALL ON FUNCTION merge_attendee(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION merge_attendee(uuid, uuid, uuid) TO church_app;
