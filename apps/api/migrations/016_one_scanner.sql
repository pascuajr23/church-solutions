-- Production impact: small. Check-in and check-out happen at one scanner, so check-out needs check-in on,
-- and the NxtGen desk needs to check children in there.
UPDATE events SET checkin = true WHERE checkout AND NOT checkin;
INSERT INTO role_permissions SELECT r.id, 'checkin.perform' FROM roles r
  WHERE r.name = 'NxtGen Personnel' ON CONFLICT DO NOTHING;
