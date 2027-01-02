-- 1. Any event can be kept as a template: new events start from it with "Start from a template".
-- 2. A volunteer team, such as a music band, can belong to a satellite instead of one event, and be put on any of its events.
-- Production impact: one new column, and volunteer_teams.event_id may be empty for satellite teams. Existing teams stay with their event.

ALTER TABLE events ADD COLUMN template boolean NOT NULL DEFAULT false;
CREATE INDEX events_templates ON events (branch_id) WHERE template;

ALTER TABLE volunteer_teams ALTER COLUMN event_id DROP NOT NULL,
  ADD COLUMN branch_id uuid REFERENCES branches ON DELETE CASCADE,
  ADD CONSTRAINT team_belongs CHECK ((event_id IS NULL) <> (branch_id IS NULL));
CREATE UNIQUE INDEX one_satellite_team_name ON volunteer_teams (branch_id, lower(name)) WHERE branch_id IS NOT NULL;
