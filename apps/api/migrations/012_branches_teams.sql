-- Production impact: none until used. A satellite nobody uses can be deleted (its history moves to the place above), and events keep saved volunteer teams.
CREATE FUNCTION delete_branch(target uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  up uuid;
BEGIN
  SELECT parent_id INTO up FROM branches WHERE id = target AND kind <> 'church';
  IF NOT FOUND THEN RAISE EXCEPTION 'no such place' USING ERRCODE = 'P0002'; END IF;
  -- Ministry members would go with the ministry, so they keep the place like people and events do.
  IF EXISTS (SELECT 1 FROM ministry_members m JOIN ministries x ON x.id = m.ministry_id WHERE x.branch_id = target) THEN
    RAISE EXCEPTION 'ministry members at this place' USING ERRCODE = '23503';
  END IF;
  UPDATE audit_logs SET branch_id = up WHERE branch_id = target;
  DELETE FROM user_roles WHERE branch_id = target;
  DELETE FROM ministry_roles WHERE branch_id = target;
  DELETE FROM ministries WHERE branch_id = target;
  DELETE FROM locations WHERE branch_id = target;
  DELETE FROM branches WHERE id = target;
END $$;
REVOKE ALL ON FUNCTION delete_branch FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_branch TO church_app;

-- A saved team for an event, such as the Sunday music team, put on any dates in one go.
CREATE TABLE volunteer_teams (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  name text NOT NULL,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_team_name ON volunteer_teams (event_id, lower(name));
CREATE TABLE volunteer_team_members (
  team_id uuid NOT NULL REFERENCES volunteer_teams ON DELETE CASCADE,
  attendee_id uuid NOT NULL REFERENCES attendees,
  role text NOT NULL,
  PRIMARY KEY (team_id, attendee_id)
);
CREATE INDEX ON volunteer_team_members (attendee_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON volunteer_teams, volunteer_team_members TO church_app;

-- shortcut: a merged duplicate leaves its teams (merging erases it first), so the kept record is added again by hand.
CREATE FUNCTION forget_team_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM volunteer_team_members WHERE attendee_id = NEW.id;
  RETURN NULL;
END $$;
CREATE TRIGGER forget_team_member AFTER UPDATE OF status ON attendees
  FOR EACH ROW WHEN (NEW.status = 'erased') EXECUTE FUNCTION forget_team_member();

-- One email per person: the one on their record is the one they sign in with.
-- Where the two differ today the sign-in email wins, so nobody is locked out.
UPDATE attendees a SET email = u.email FROM users u
  WHERE u.attendee_id = a.id AND a.status <> 'erased' AND a.email IS DISTINCT FROM u.email;

CREATE FUNCTION sign_in_follows_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'erased' THEN RETURN NEW; END IF;
  IF NEW.email IS NULL OR NEW.email = '' THEN
    -- Someone who signs in keeps an email.
    NEW.email := COALESCE((SELECT email FROM users WHERE attendee_id = NEW.id), NEW.email);
  ELSE
    UPDATE users SET email = lower(NEW.email) WHERE attendee_id = NEW.id AND email <> lower(NEW.email);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sign_in_follows_record BEFORE UPDATE OF email ON attendees
  FOR EACH ROW EXECUTE FUNCTION sign_in_follows_record();

CREATE FUNCTION record_follows_sign_in() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Fired by the record's own change: it already has this email.
  IF pg_trigger_depth() > 1 THEN RETURN NULL; END IF;
  UPDATE attendees SET email = NEW.email
    WHERE id = NEW.attendee_id AND status <> 'erased' AND email IS DISTINCT FROM NEW.email;
  RETURN NULL;
END $$;
CREATE TRIGGER record_follows_sign_in AFTER INSERT OR UPDATE OF email, attendee_id ON users
  FOR EACH ROW WHEN (NEW.attendee_id IS NOT NULL) EXECUTE FUNCTION record_follows_sign_in();

-- A course someone finished before the app, written down by an administrator. It is kept as a finished
-- class of its own per course and satellite, so profiles, filters and analytics count it like any other.
ALTER TABLE glc_classes ADD COLUMN is_record boolean NOT NULL DEFAULT false;
