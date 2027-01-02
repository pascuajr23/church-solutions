-- Sunday-proof. Production impact: two new tables, filled by the scanners as they run.

-- Each device running the scanner, as it last reported itself.
CREATE TABLE check_in_stations (
  device_id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  label text CHECK (length(label) <= 60),
  user_id uuid REFERENCES users ON DELETE SET NULL,
  -- Scans kept on the device until there is a signal.
  waiting int NOT NULL DEFAULT 0 CHECK (waiting BETWEEN 0 AND 100000),
  last_sync_at timestamptz,
  online boolean NOT NULL DEFAULT true,
  seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON check_in_stations (seen_at);

-- A scan saved offline and sent later that was refused or already checked in, for one review.
CREATE TABLE sync_conflicts (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  device_id uuid,
  station text CHECK (length(station) <= 60),
  attendee_id uuid REFERENCES attendees ON DELETE SET NULL,
  who text CHECK (length(who) <= 200),
  code text NOT NULL,
  title text NOT NULL CHECK (length(title) <= 500),
  scanned_at timestamptz NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now(),
  user_id uuid REFERENCES users ON DELETE SET NULL,
  reviewed_by uuid REFERENCES users ON DELETE SET NULL,
  reviewed_at timestamptz
);
CREATE INDEX ON sync_conflicts (event_id, sent_at);
CREATE INDEX ON sync_conflicts (sent_at) WHERE reviewed_at IS NULL;

GRANT SELECT, INSERT, UPDATE, DELETE ON check_in_stations TO church_app;
GRANT SELECT, INSERT, UPDATE ON sync_conflicts TO church_app;
