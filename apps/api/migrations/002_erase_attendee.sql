-- Production impact: quick. Adds a status and a function; changes no existing rows.

ALTER TABLE attendees DROP CONSTRAINT attendees_status_check;
ALTER TABLE attendees ADD CONSTRAINT attendees_status_check
  CHECK (status IN ('active', 'merged', 'inactive', 'erased'));

-- Removes who someone was but keeps that they attended, so event totals stay right.
-- It runs as the owner because the app itself may not change the audit log or saved reports.
-- Returns the names of the saved reports it changed.
CREATE FUNCTION erase_attendee(target uuid, erased_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  person_church_id text;
  field constant text := '(?:"(?:[^"]|"")*"|[^",\r\n]*)';
BEGIN
  UPDATE attendees SET status = 'erased', first_name = 'Removed', last_name = 'person', birth_date = '1900-01-01',
    phone = NULL, phone_normalized = NULL, email = NULL, guardian_attendee_id = NULL, guardian_name = NULL,
    guardian_phone = NULL, guardian_consent_at = NULL, guardian_consent_by = NULL, guardian_verified_at = NULL,
    guardian_verified_by = NULL, updated_at = now(), updated_by = erased_by
  WHERE id = target AND status <> 'erased' RETURNING church_id INTO person_church_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'nothing to erase'; END IF;

  UPDATE attendee_identifiers SET revoked_at = now() WHERE attendee_id = target AND revoked_at IS NULL;

  -- Someone who will not be coming should not hold a place.
  UPDATE event_registrations r SET status = 'cancelled', cancelled_at = now() FROM events e
  WHERE e.id = r.event_id AND r.attendee_id = target AND r.status = 'registered' AND e.starts_at > now()
    AND NOT EXISTS (SELECT 1 FROM attendance_records t
                    WHERE t.event_id = e.id AND t.attendee_id = target AND t.status = 'valid');
  UPDATE check_in_requests SET status = 'rejected', decided_by = erased_by, decided_at = now()
  WHERE attendee_id = target AND status = 'pending';

  -- Staff type reasons freely, so they may name the person.
  UPDATE check_in_requests SET reason = 'Removed' WHERE attendee_id = target;
  UPDATE attendance_records SET override_reason = CASE WHEN override_reason IS NOT NULL THEN 'Removed' END,
    void_reason = CASE WHEN void_reason IS NOT NULL THEN 'Removed' END
  WHERE attendee_id = target;
  UPDATE audit_logs SET before_json = NULL, after_json = NULL,
    reason = CASE WHEN reason IS NOT NULL THEN 'Removed' END,
    ip = CASE WHEN actor_user_id IS NOT NULL THEN ip END -- without an actor, the address is the person's own
  WHERE entity_id = target::text
     OR entity_id IN (SELECT id::text FROM event_registrations WHERE attendee_id = target
                      UNION ALL SELECT id::text FROM attendance_records WHERE attendee_id = target
                      UNION ALL SELECT id::text FROM check_in_requests WHERE attendee_id = target);

  -- Report columns: Church ID, last name, first name, five attendance columns, reason.
  RETURN QUERY
  UPDATE event_archives SET content = regexp_replace(content,
      '(\n' || person_church_id || '),' || field || ',' || field || '((?:,' || field || '){5}),' || field || '(?=\r\n)',
      '\1,person,Removed\2,', 'g')
  WHERE strpos(content, person_church_id) > 0
  RETURNING filename;
END $$;
REVOKE ALL ON FUNCTION erase_attendee FROM PUBLIC;
GRANT EXECUTE ON FUNCTION erase_attendee TO church_app;
