-- Production impact: new volunteer assignments need a D-group; people already serving keep their places.
-- Volunteering starts from a D-group: a member or a leader of one.
ALTER TABLE settings ADD COLUMN volunteers_need_dgroup boolean NOT NULL DEFAULT true;
CREATE FUNCTION volunteer_needs_dgroup() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT volunteers_need_dgroup FROM settings LIMIT 1)
     AND NOT EXISTS (SELECT 1 FROM dgroup_members WHERE attendee_id = NEW.attendee_id)
     AND NOT EXISTS (SELECT 1 FROM dgroups WHERE leader_attendee_id = NEW.attendee_id) THEN
    RAISE EXCEPTION 'Volunteers need a D-group' USING ERRCODE = '23514', CONSTRAINT = 'volunteer_needs_dgroup';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER volunteer_needs_dgroup BEFORE INSERT ON session_volunteers
  FOR EACH ROW EXECUTE FUNCTION volunteer_needs_dgroup();

-- Word or Excel files with {{placeholders}}, filled in from an event's numbers for printing.
CREATE TABLE report_templates (
  id uuid PRIMARY KEY,
  branch_id uuid NOT NULL REFERENCES branches ON DELETE CASCADE,
  name text NOT NULL,
  file_name text NOT NULL,
  content bytea NOT NULL,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON report_templates (branch_id);
GRANT SELECT, INSERT, DELETE ON report_templates TO church_app;
