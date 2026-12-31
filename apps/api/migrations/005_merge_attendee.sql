-- Production impact: none until used. It only adds a function, so the previous version keeps working.

-- Moves everything from a duplicate record to the one that is kept, then erases the duplicate.
-- It runs as the owner, like erase_attendee, and also returns the names of the saved reports it changed.
CREATE FUNCTION merge_attendee(kept uuid, duplicate uuid, merged_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k attendees;
  d attendees;
BEGIN
  SELECT * INTO STRICT k FROM attendees WHERE id = kept AND status = 'active';
  SELECT * INTO STRICT d FROM attendees WHERE id = duplicate AND status <> 'erased' AND id <> kept;

  UPDATE attendees SET
    phone = COALESCE(k.phone, d.phone),
    phone_normalized = CASE WHEN k.phone IS NULL THEN d.phone_normalized ELSE k.phone_normalized END,
    email = COALESCE(k.email, d.email),
    consent_recorded_at = COALESCE(k.consent_recorded_at, d.consent_recorded_at),
    birth_date = COALESCE(k.birth_date, d.birth_date),
    updated_at = now(), updated_by = merged_by
  WHERE id = kept;
  IF k.guardian_name IS NULL THEN
    UPDATE attendees SET guardian_name = d.guardian_name, guardian_phone = d.guardian_phone,
      guardian_consent_at = d.guardian_consent_at, guardian_consent_by = d.guardian_consent_by,
      guardian_verified_at = d.guardian_verified_at, guardian_verified_by = d.guardian_verified_by
    WHERE id = kept;
  END IF;
  UPDATE attendees SET guardian_attendee_id = kept WHERE guardian_attendee_id = duplicate;

  -- Both QR codes keep working, so nobody is turned away with the card they already have.
  UPDATE attendee_identifiers SET attendee_id = kept WHERE attendee_id = duplicate;

  -- Where both are on the same list, the kept one stays and counts once.
  UPDATE attendance_records t SET event_registration_id = r.id FROM event_registrations o
    JOIN event_registrations r ON r.event_id = o.event_id AND r.attendee_id = kept AND r.status = 'registered'
    WHERE t.event_registration_id = o.id AND o.attendee_id = duplicate AND o.status = 'registered';
  UPDATE event_registrations o SET status = 'cancelled', cancelled_at = now()
    WHERE attendee_id = duplicate AND status = 'registered'
      AND EXISTS (SELECT 1 FROM event_registrations r WHERE r.event_id = o.event_id AND r.attendee_id = kept AND r.status = 'registered');
  UPDATE event_registrations SET attendee_id = kept WHERE attendee_id = duplicate;
  UPDATE attendance_records o SET status = 'voided', void_reason = 'Merged duplicate', voided_by = merged_by, voided_at = now()
    WHERE attendee_id = duplicate AND status = 'valid'
      AND EXISTS (SELECT 1 FROM attendance_records r WHERE r.session_id = o.session_id AND r.attendee_id = kept AND r.status = 'valid');
  UPDATE attendance_records SET attendee_id = kept WHERE attendee_id = duplicate;
  UPDATE check_in_requests o SET status = 'rejected', decided_by = merged_by, decided_at = now()
    WHERE attendee_id = duplicate AND status = 'pending'
      AND EXISTS (SELECT 1 FROM check_in_requests r WHERE r.session_id = o.session_id AND r.attendee_id = kept AND r.status = 'pending');
  UPDATE check_in_requests SET attendee_id = kept WHERE attendee_id = duplicate;

  DELETE FROM volunteer_requests o WHERE attendee_id = duplicate AND status = 'pending'
    AND (EXISTS (SELECT 1 FROM volunteer_requests r WHERE r.session_id = o.session_id AND r.attendee_id = kept AND r.status = 'pending')
      OR EXISTS (SELECT 1 FROM session_volunteers v WHERE v.session_id = o.session_id AND v.attendee_id = kept));
  UPDATE volunteer_requests SET attendee_id = kept WHERE attendee_id = duplicate;
  UPDATE session_volunteers o SET attendee_id = kept WHERE attendee_id = duplicate
    AND NOT EXISTS (SELECT 1 FROM session_volunteers v WHERE v.session_id = o.session_id AND v.attendee_id = kept);
  UPDATE volunteer_notices SET attendee_id = kept WHERE attendee_id = duplicate;

  UPDATE dgroups SET leader_attendee_id = kept WHERE leader_attendee_id = duplicate;
  INSERT INTO dgroup_members (attendee_id, dgroup_id, joined_at)
    SELECT kept, dgroup_id, joined_at FROM dgroup_members WHERE attendee_id = duplicate ON CONFLICT DO NOTHING;
  INSERT INTO ministry_members AS m (ministry_id, attendee_id, roles, is_head)
    SELECT ministry_id, kept, roles, is_head FROM ministry_members WHERE attendee_id = duplicate
    ON CONFLICT (ministry_id, attendee_id) DO UPDATE SET is_head = m.is_head OR EXCLUDED.is_head,
      roles = ARRAY(SELECT DISTINCT unnest(m.roles || EXCLUDED.roles));
  INSERT INTO availability (attendee_id, weekdays, away)
    SELECT kept, weekdays, away FROM availability WHERE attendee_id = duplicate ON CONFLICT DO NOTHING;

  -- One sign-in per person: the kept record's own, or else the duplicate's.
  INSERT INTO event_staff (event_id, user_id)
    SELECT s.event_id, mine.id FROM users mine, users other JOIN event_staff s ON s.user_id = other.id
    WHERE mine.attendee_id = kept AND other.attendee_id = duplicate ON CONFLICT DO NOTHING;
  UPDATE users SET attendee_id = kept, full_name = k.first_name || ' ' || k.last_name
    WHERE attendee_id = duplicate AND NOT EXISTS (SELECT 1 FROM users WHERE attendee_id = kept);

  RETURN QUERY UPDATE event_archives SET content = replace(content, d.church_id, k.church_id)
    WHERE strpos(content, d.church_id) > 0 RETURNING filename;
  RETURN QUERY SELECT * FROM erase_attendee(duplicate, merged_by);
  UPDATE attendees SET merged_into_id = kept WHERE id = duplicate;
END $$;
REVOKE ALL ON FUNCTION merge_attendee(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION merge_attendee(uuid, uuid, uuid) TO church_app;
