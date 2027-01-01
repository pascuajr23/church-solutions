-- D-groups are managed on each person's page, so whoever manages them has to be able to open people.
-- Production impact: none, one row.
INSERT INTO role_permissions SELECT id, 'attendee.read' FROM roles WHERE name = 'D-group Coordinator' AND NOT is_system ON CONFLICT DO NOTHING;
