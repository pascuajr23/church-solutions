-- Production impact: replaces erase_attendee; no data changes until someone is erased.
-- Saved reports used to be cleaned by column position, which broke whenever a column was added.
-- Now the header row says which cells hold the name, sex and reason, and only those are blanked.
CREATE FUNCTION forget_in_csv(content text, church_id text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  m text[];
  result text := '';
  line int := 0;
  col int := 0;
  header text[] := '{}';
  theirs boolean := false;
  cell text;
  k int;
  wipe constant text[] := ARRAY['Last name', 'First name', 'Sex', 'Approval reason'];
  becomes constant text[] := ARRAY['person', 'Removed', '', ''];
BEGIN
  -- One match per cell: a quoted or plain value, then what ends it. Quoted values may hold commas and line breaks.
  FOR m IN SELECT regexp_matches(content, '("(?:[^"]|"")*"|[^",\r\n]*)(,|\r\n|$)', 'g') LOOP
    CONTINUE WHEN m[1] = '' AND m[2] = '';
    cell := m[1];
    IF line = 0 THEN
      header := header || replace(cell, chr(65279), '');
    ELSIF col = 0 THEN
      theirs := cell = church_id;
    ELSIF theirs THEN
      k := array_position(wipe, header[col + 1]);
      IF k IS NOT NULL THEN cell := becomes[k]; END IF;
    END IF;
    result := result || cell || m[2];
    IF m[2] = ',' THEN col := col + 1; ELSE col := 0; line := line + 1; END IF;
  END LOOP;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION forget_in_csv FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.erase_attendee(target uuid, erased_by uuid)
 RETURNS SETOF text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  person_church_id text;
  person_names text[];
  account uuid;
  field constant text := '(?:"(?:[^"]|"")*"|[^",\r\n]*)';
BEGIN
  SELECT ARRAY[lower(first_name), lower(last_name)] INTO person_names FROM attendees WHERE id = target;
  UPDATE attendees SET volunteer_roles = '{}', status = 'erased', first_name = 'Removed', last_name = 'person', birth_date = '1900-01-01', sex = NULL,
    phone = NULL, phone_normalized = NULL, email = NULL, guardian_attendee_id = NULL, guardian_name = NULL,
    guardian_phone = NULL, guardian_consent_at = NULL, guardian_consent_by = NULL, guardian_verified_at = NULL,
    guardian_verified_by = NULL, updated_at = now(), updated_by = erased_by
  WHERE id = target AND status <> 'erased' RETURNING church_id INTO person_church_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'nothing to erase'; END IF;

  UPDATE attendee_identifiers SET revoked_at = COALESCE(revoked_at, now()), sealed_token = NULL WHERE attendee_id = target;

  -- Someone who will not be coming should not hold a place.
  UPDATE event_registrations r SET status = 'cancelled', cancelled_at = now() FROM events e
  WHERE e.id = r.event_id AND r.attendee_id = target AND r.status = 'registered' AND e.starts_at > now()
    AND NOT EXISTS (SELECT 1 FROM attendance_records t
                    WHERE t.event_id = e.id AND t.attendee_id = target AND t.status = 'valid');
  UPDATE check_in_requests SET status = 'rejected', decided_by = erased_by, decided_at = now()
  WHERE attendee_id = target AND status = 'pending';

  DELETE FROM volunteer_notices WHERE attendee_id = target;
  DELETE FROM volunteer_requests WHERE attendee_id = target;
  DELETE FROM session_volunteers WHERE attendee_id = target;
  DELETE FROM dgroup_members WHERE attendee_id = target;
  -- D-groups are often named after their leader.
  UPDATE audit_logs SET before_json = NULL, after_json = NULL
  WHERE entity_type = 'dgroup' AND (before_json->>'leaderId' = target::text OR after_json->>'leaderId' = target::text
    OR entity_id IN (SELECT id::text FROM dgroups WHERE leader_attendee_id = target));
  UPDATE dgroups SET leader_attendee_id = NULL,
    name = CASE WHEN EXISTS (SELECT 1 FROM unnest(person_names) n WHERE strpos(lower(name), n) > 0) THEN 'D-group without a leader' ELSE name END,
    meeting = CASE WHEN EXISTS (SELECT 1 FROM unnest(person_names) n WHERE strpos(lower(meeting), n) > 0) THEN NULL ELSE meeting END
  WHERE leader_attendee_id = target;

  SELECT id INTO account FROM users WHERE attendee_id = target;
  IF account IS NOT NULL THEN
    DELETE FROM sessions WHERE user_id = account;
    DELETE FROM password_links WHERE user_id = account;
    UPDATE users SET email = 'erased-' || id || '@invalid', full_name = 'Removed person', status = 'inactive',
      password_hash = NULL, mfa_secret = NULL, mfa_enabled = false WHERE id = account;
    UPDATE audit_logs SET ip = NULL WHERE actor_user_id = account;
    UPDATE audit_logs SET before_json = NULL, after_json = NULL WHERE entity_type = 'user' AND entity_id = account::text;
  END IF;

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

  -- Saved reports are cleaned by column name, so adding or moving columns cannot break this.
  RETURN QUERY
  UPDATE event_archives SET content = forget_in_csv(content, person_church_id)
  WHERE strpos(content, person_church_id) > 0
  RETURNING filename;
END $function$;
