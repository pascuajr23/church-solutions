-- Message log and care. Production impact: new tables, empty until used. No text is sent until PHILSMS_TOKEN and PHILSMS_SENDER are set.

-- Every email, text and in-app notice the system sent or tried to, apart from the audit log: what went out, to whom,
-- and whether it arrived at the provider. Texts cost money, so they are counted here for the daily cap.
CREATE TABLE message_log (
  id uuid PRIMARY KEY,
  channel text NOT NULL CHECK (channel IN ('sms', 'email', 'notice')),
  purpose text NOT NULL CHECK (length(purpose) <= 40),
  attendee_id uuid REFERENCES attendees ON DELETE SET NULL,
  user_id uuid REFERENCES users ON DELETE SET NULL,
  recipient text NOT NULL CHECK (length(recipient) <= 2000),
  body text NOT NULL CHECK (length(body) <= 2000), -- a sign-in link is never kept
  status text NOT NULL CHECK (status IN ('sent', 'failed', 'opted_out')),
  detail text CHECK (length(detail) <= 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON message_log (created_at DESC);
CREATE INDEX ON message_log (channel, created_at) WHERE channel = 'sms';
CREATE INDEX ON message_log (attendee_id);
-- One follow-up text a first-timer, ever.
CREATE UNIQUE INDEX one_first_timer_text ON message_log (attendee_id) WHERE channel = 'sms' AND purpose = 'first_timer';

-- An erased person leaves the count behind, not who or what.
CREATE FUNCTION forget_messages() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE message_log SET recipient = 'erased', body = 'erased', detail = NULL, attendee_id = NULL
   WHERE attendee_id = NEW.id OR user_id = (SELECT id FROM users WHERE attendee_id = NEW.id);
  RETURN NULL;
END $$;
CREATE TRIGGER forget_messages AFTER UPDATE OF status ON attendees
  FOR EACH ROW WHEN (NEW.status = 'erased') EXECUTE FUNCTION forget_messages();

-- Someone slipping away, and the care team member looking after them.
CREATE TABLE care_assignments (
  attendee_id uuid PRIMARY KEY REFERENCES attendees ON DELETE CASCADE,
  assigned_to uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  assigned_by uuid REFERENCES users ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  -- Reached: they stay on the list only until they come back, or the next time they slip.
  reached_at timestamptz
);
CREATE INDEX ON care_assignments (assigned_to);

GRANT SELECT, INSERT, UPDATE, DELETE ON message_log TO church_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON care_assignments TO church_app;

-- Every message but a password email is optional.
-- Numbers that must not get texts: the person turned texts off, or replied STOP.
CREATE TABLE sms_opt_outs (
  phone text PRIMARY KEY CHECK (phone ~ '^\+[0-9]{8,15}$'),
  source text NOT NULL CHECK (source IN ('person', 'staff', 'reply')),
  at timestamptz NOT NULL DEFAULT now()
);
-- Replies already read from PhilSMS, so each is acted on once.
CREATE TABLE sms_replies_seen (uid text PRIMARY KEY, seen_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE attendees ADD COLUMN notices_off boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN reports_off boolean NOT NULL DEFAULT false;
GRANT SELECT, INSERT, UPDATE, DELETE ON sms_opt_outs, sms_replies_seen TO church_app;

-- A notice nobody can read (no account, or notices turned off) goes on the care team's list to call.
ALTER TABLE message_log ADD COLUMN called_at timestamptz, ADD COLUMN called_by uuid REFERENCES users ON DELETE SET NULL;
CREATE INDEX ON message_log (attendee_id, created_at) WHERE channel = 'notice' AND called_at IS NULL;

-- A member slipping from their D-group: first their leader is told and reaches out; only if the leader did not
-- within two weeks, or cannot get notices, do they go on the pastors' care list. Cleared when they come back.
CREATE TABLE leader_followups (
  attendee_id uuid PRIMARY KEY REFERENCES attendees ON DELETE CASCADE,
  dgroup_id uuid REFERENCES dgroups ON DELETE CASCADE,
  leader_attendee_id uuid REFERENCES attendees ON DELETE SET NULL,
  -- The leader has an account and notices on, so the notice reached them.
  leader_told boolean NOT NULL,
  notified_at timestamptz NOT NULL DEFAULT now(),
  reached_at timestamptz
);
GRANT SELECT, INSERT, UPDATE, DELETE ON leader_followups TO church_app;
