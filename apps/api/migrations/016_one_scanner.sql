-- Production impact: small. Check-in and check-out happen at one scanner, so check-out needs check-in on,
-- and the NxtGen desk needs to check children in there.
UPDATE events SET checkin = true WHERE checkout AND NOT checkin;
INSERT INTO role_permissions SELECT r.id, 'checkin.perform' FROM roles r
  WHERE r.name = 'NxtGen Personnel' ON CONFLICT DO NOTHING;

-- Scanning the card is the rule. Checking in or out by name is for staff trusted with it: those who may already
-- admit people without registration, and a new Check-in Lead role for the personnel given the step up.
INSERT INTO role_permissions SELECT role_id, 'checkin.by_name' FROM role_permissions
  WHERE permission = 'attendance.override' ON CONFLICT DO NOTHING;
WITH made AS (INSERT INTO roles (id, name) SELECT gen_random_uuid(), 'Check-in Lead' WHERE EXISTS (SELECT 1 FROM roles) ON CONFLICT DO NOTHING RETURNING id)
INSERT INTO role_permissions SELECT made.id, unnest(ARRAY['attendee.search_limited', 'event.read', 'event.all', 'checkin.perform', 'checkin.by_name']) FROM made;

-- For one event: a volunteer serving as Check-in lead may check in by name; registration volunteers already find people by name.
CREATE OR REPLACE VIEW event_duties AS
  SELECT DISTINCT u.id AS user_id, s.event_id, p AS permission
  FROM session_volunteers v JOIN event_sessions s ON s.id = v.session_id JOIN events e ON e.id = s.event_id
  JOIN users u ON u.attendee_id = v.attendee_id JOIN attendees a ON a.id = v.attendee_id AND a.status = 'active'
  CROSS JOIN unnest(CASE lower(v.role)
    WHEN 'registration' THEN ARRAY['event.read', 'registration.manage', 'checkin.perform', 'checkin.by_name']
    WHEN 'check-in' THEN ARRAY['event.read', 'checkin.perform']
    WHEN 'check-in lead' THEN ARRAY['event.read', 'checkin.perform', 'checkin.by_name'] ELSE '{}' END) p
  WHERE e.status IN ('published', 'closed') AND s.ends_at > now() - interval '1 day';

-- Ministry heads can always step in at their events, by name too.
CREATE OR REPLACE VIEW user_permissions AS
  SELECT ur.user_id, rp.permission, ur.branch_id FROM user_roles ur JOIN role_permissions rp USING (role_id)
  UNION
  SELECT u.id, p, m.branch_id FROM users u JOIN attendees a ON a.id = u.attendee_id AND a.status = 'active'
  JOIN ministry_members mm ON mm.attendee_id = a.id AND mm.is_head JOIN ministries m ON m.id = mm.ministry_id
  CROSS JOIN unnest(ARRAY['attendee.search_limited', 'attendee.create', 'event.read', 'event.manage', 'volunteer.manage',
    'registration.manage', 'registration.override', 'checkin.perform', 'attendance.override', 'checkin.by_name',
    'report.view', 'report.export']) p;

-- Staff may check a child out with nobody named (left behind, or everyone after the service), always with a reason.
ALTER TABLE kid_checkins ADD COLUMN release_reason text CHECK (length(release_reason) <= 500);
ALTER TABLE kid_checkins DROP CONSTRAINT kid_checkins_check;
ALTER TABLE kid_checkins ADD CONSTRAINT kid_checkins_check
  CHECK ((picked_at IS NULL) = (picked_by IS NULL AND release_reason IS NULL) OR (picked_at IS NOT NULL AND release_reason IS NOT NULL));
