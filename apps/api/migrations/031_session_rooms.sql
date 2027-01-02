-- A session can be in a room of its own and have its own limit, such as breakouts at a conference.
-- Empty means it follows the event. Production impact: two empty columns.
ALTER TABLE event_sessions
  ADD COLUMN location_id uuid REFERENCES locations,
  ADD COLUMN capacity int CHECK (capacity > 0);
CREATE INDEX ON event_sessions (location_id) WHERE location_id IS NOT NULL;
