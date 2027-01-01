-- Production impact: none until used. Events say what kind they are, and a D-group leader can propose a private
-- event for their group, which waits for approval by someone who manages events or D-groups at that satellite.
ALTER TABLE events ADD COLUMN kind text NOT NULL DEFAULT 'event'
  CHECK (kind IN ('event', 'conference', 'retreat', 'service', 'other', 'dgroup'));
UPDATE events SET kind = 'service' WHERE recurring;
ALTER TABLE events ADD COLUMN dgroup_id uuid REFERENCES dgroups ON DELETE SET NULL;
ALTER TABLE events ADD COLUMN approval text NOT NULL DEFAULT 'approved' CHECK (approval IN ('approved', 'pending', 'declined'));
CREATE INDEX ON events (branch_id) WHERE approval = 'pending';
