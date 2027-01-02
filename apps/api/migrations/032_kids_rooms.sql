-- Safe kids rooms. Production impact: four new tables, empty until used; nothing changes for events without rooms set up.

-- The rooms of an event with check-out. A room's name matches the station name of the scanner at its door.
CREATE TABLE event_kid_rooms (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  position int NOT NULL DEFAULT 0,
  capacity int CHECK (capacity > 0),
  -- Children for each adult in the room, such as 4 for toddlers.
  per_adult int CHECK (per_adult > 0),
  min_age int CHECK (min_age BETWEEN 0 AND 17),
  max_age int CHECK (max_age BETWEEN 0 AND 17),
  CHECK (min_age IS NULL OR max_age IS NULL OR min_age <= max_age)
);
CREATE UNIQUE INDEX one_kid_room_name ON event_kid_rooms (event_id, lower(name));

-- How many adults are in a room at a session, kept by the room's lead on the live board.
CREATE TABLE kid_room_adults (
  session_id uuid NOT NULL REFERENCES event_sessions ON DELETE CASCADE,
  room text NOT NULL,
  adults int NOT NULL CHECK (adults BETWEEN 0 AND 100),
  updated_by uuid REFERENCES users ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, room)
);

-- What staff must know about a child: shown at check-in and check-out to those working the event.
CREATE TABLE child_care (
  attendee_id uuid PRIMARY KEY REFERENCES attendees ON DELETE CASCADE,
  allergies text CHECK (length(allergies) <= 500),
  medical text CHECK (length(medical) <= 500),
  -- Who may not take them, or a court order. Only staff write it.
  custody text CHECK (length(custody) <= 500),
  updated_by uuid REFERENCES users ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION forget_child_care() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM child_care WHERE attendee_id = NEW.id;
  RETURN NEW;
END $$;
CREATE TRIGGER forget_child_care AFTER UPDATE OF status ON attendees
  FOR EACH ROW WHEN (NEW.status = 'erased') EXECUTE FUNCTION forget_child_care();

-- Which scanner a child left from, for the pickup log.
ALTER TABLE kid_checkins ADD COLUMN picked_station text CHECK (length(picked_station) <= 60);

-- An adult who tried to take a child they may not take.
CREATE TABLE kid_pickup_refusals (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events ON DELETE CASCADE,
  adult_id uuid REFERENCES attendees ON DELETE SET NULL,
  child_ids uuid[] NOT NULL,
  staff_id uuid REFERENCES users ON DELETE SET NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON kid_pickup_refusals (event_id, at);
CREATE INDEX ON kid_pickup_refusals USING gin (child_ids);

GRANT SELECT, INSERT, UPDATE, DELETE ON event_kid_rooms, kid_room_adults, child_care TO church_app;
GRANT SELECT, INSERT ON kid_pickup_refusals TO church_app;
