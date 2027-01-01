-- Production impact: none until used. Conferences and retreats: a fee, payment and a room or bus for each person.
ALTER TABLE events ADD COLUMN fee numeric(10, 2) CHECK (fee >= 0);
ALTER TABLE event_registrations ADD COLUMN payment text NOT NULL DEFAULT 'unpaid' CHECK (payment IN ('unpaid', 'paid', 'waived'));
ALTER TABLE event_registrations ADD COLUMN paid_amount numeric(10, 2) CHECK (paid_amount >= 0);
ALTER TABLE event_registrations ADD COLUMN assignment text CHECK (length(assignment) <= 80);

-- Pastoral notes about one person: a visit, a prayer need, counselling. Only pastors and the Care Team read them.
CREATE TABLE care_notes (
  id uuid PRIMARY KEY,
  attendee_id uuid NOT NULL REFERENCES attendees ON DELETE CASCADE,
  branch_id uuid NOT NULL REFERENCES branches,
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  -- team: the Care Team reads it too; pastors: only those who may read private care.
  privacy text NOT NULL DEFAULT 'pastors' CHECK (privacy IN ('team', 'pastors')),
  follow_up_on date,
  followed_up_at timestamptz,
  written_by uuid NOT NULL REFERENCES users,
  written_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON care_notes (attendee_id, written_at DESC);
CREATE INDEX ON care_notes (branch_id, follow_up_on) WHERE followed_up_at IS NULL AND follow_up_on IS NOT NULL;
GRANT SELECT, INSERT, UPDATE, DELETE ON care_notes TO church_app;
-- Erasing a person removes what was written about them.
CREATE FUNCTION forget_care_notes() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM care_notes WHERE attendee_id = NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER forget_care_notes AFTER UPDATE OF status ON attendees
  FOR EACH ROW WHEN (NEW.status = 'erased') EXECUTE FUNCTION forget_care_notes();

-- Merging keeps what was written about the duplicate, on the kept record.
ALTER FUNCTION merge_attendee(uuid, uuid, uuid) RENAME TO merge_attendee_before_015;
REVOKE ALL ON FUNCTION merge_attendee_before_015(uuid, uuid, uuid) FROM church_app;
CREATE FUNCTION merge_attendee(kept uuid, duplicate uuid, merged_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE care_notes SET attendee_id = kept WHERE attendee_id = duplicate;
  RETURN QUERY SELECT * FROM merge_attendee_before_015(kept, duplicate, merged_by);
END $$;
REVOKE ALL ON FUNCTION merge_attendee(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION merge_attendee(uuid, uuid, uuid) TO church_app;

-- Reminders for the people going: what to bring, the bus, the schedule, each with an optional photo.
-- Only staff and people registered (or their parents) read them, after signing in.
CREATE TABLE event_reminders (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body text CHECK (length(body) <= 2000),
  image bytea,
  type text,
  -- Public: on the info page anyone with the event's link may open. Room and bus are never here.
  public boolean NOT NULL DEFAULT false,
  created_by uuid NOT NULL REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON event_reminders (event_id, created_at);
GRANT SELECT, INSERT, DELETE ON event_reminders TO church_app;

-- Speed: families, the reminders' "is my child going" check and the portal look people up by their guardian.
CREATE INDEX IF NOT EXISTS attendees_guardian ON attendees (guardian_attendee_id) WHERE guardian_attendee_id IS NOT NULL;
-- Analytics and the drifting count read attendance by person and time.
CREATE INDEX IF NOT EXISTS attendance_by_person_time ON attendance_records (attendee_id, checked_in_at) WHERE status = 'valid';
