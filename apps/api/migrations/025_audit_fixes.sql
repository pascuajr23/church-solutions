-- Production impact: none until used, plus four additive indexes. Previous versions keep working.

-- Keep sex, first_visit and linked guardian when merging a duplicate record.
ALTER FUNCTION merge_attendee(uuid, uuid, uuid) RENAME TO merge_attendee_before_025;
REVOKE ALL ON FUNCTION merge_attendee_before_025(uuid, uuid, uuid) FROM church_app;
CREATE FUNCTION merge_attendee(kept uuid, duplicate uuid, merged_by uuid) RETURNS SETOF text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k attendees;
  d attendees;
BEGIN
  SELECT * INTO STRICT k FROM attendees WHERE id = kept AND status = 'active';
  SELECT * INTO STRICT d FROM attendees WHERE id = duplicate AND status <> 'erased' AND id <> kept;

  UPDATE attendees SET
    sex = COALESCE(k.sex, d.sex),
    first_visit = COALESCE(k.first_visit, d.first_visit),
    guardian_attendee_id = COALESCE(k.guardian_attendee_id, d.guardian_attendee_id)
  WHERE id = kept;

  IF k.email IS NULL AND d.email IS NOT NULL
    AND EXISTS (SELECT 1 FROM users WHERE attendee_id = kept)
    AND EXISTS (SELECT 1 FROM users WHERE email = lower(d.email) AND attendee_id IS DISTINCT FROM kept) THEN
    UPDATE attendees SET email = NULL WHERE id = duplicate;
  END IF;

  RETURN QUERY SELECT * FROM merge_attendee_before_025(kept, duplicate, merged_by);
END $$;
REVOKE ALL ON FUNCTION merge_attendee(uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION merge_attendee(uuid, uuid, uuid) TO church_app;

-- Complete personal data erasure: also scrub guardian links on children, conference assignments,
-- child release reasons, and staff role/exception grants.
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
BEGIN
  SELECT ARRAY[lower(first_name), lower(last_name)] INTO person_names FROM attendees WHERE id = target;
  UPDATE attendees SET volunteer_roles = '{}', status = 'erased', first_name = 'Removed', last_name = 'person', birth_date = '1900-01-01', sex = NULL,
    phone = NULL, phone_normalized = NULL, email = NULL, guardian_attendee_id = NULL, guardian_name = NULL,
    guardian_phone = NULL, guardian_consent_at = NULL, guardian_consent_by = NULL, guardian_verified_at = NULL,
    guardian_verified_by = NULL, updated_at = now(), updated_by = erased_by
  WHERE id = target AND status <> 'erased' RETURNING church_id INTO person_church_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'nothing to erase'; END IF;

  -- Unlink and scrub the erased adult's details from any child records pointing to them.
  UPDATE attendees SET guardian_attendee_id = NULL,
    guardian_name = CASE WHEN guardian_name IS NOT NULL THEN 'Removed' END,
    guardian_phone = NULL
  WHERE guardian_attendee_id = target AND status <> 'erased';

  UPDATE attendee_identifiers SET revoked_at = COALESCE(revoked_at, now()), sealed_token = NULL WHERE attendee_id = target;

  -- Someone who will not be coming should not hold a place; scrub room/bus/table assignments on all registrations.
  UPDATE event_registrations r SET status = 'cancelled', cancelled_at = now() FROM events e
  WHERE e.id = r.event_id AND r.attendee_id = target AND r.status = 'registered' AND e.starts_at > now()
    AND NOT EXISTS (SELECT 1 FROM attendance_records t
                    WHERE t.event_id = e.id AND t.attendee_id = target AND t.status = 'valid');
  UPDATE event_registrations SET assignment = NULL WHERE attendee_id = target AND assignment IS NOT NULL;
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
    DELETE FROM user_roles WHERE user_id = account;
    DELETE FROM user_exceptions WHERE user_id = account;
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
  UPDATE kid_checkins SET release_reason = 'Removed'
  WHERE (child_id = target OR picked_by = target) AND release_reason IS NOT NULL;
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

-- Missing indexes for frequently queried foreign keys and time-range / pagination lookups.
CREATE INDEX IF NOT EXISTS event_staff_user_idx ON event_staff (user_id);
CREATE INDEX IF NOT EXISTS kid_checkins_child_idx ON kid_checkins (child_id);
CREATE INDEX IF NOT EXISTS attendance_records_event_checked_in_idx ON attendance_records (event_id, checked_in_at DESC);
CREATE INDEX IF NOT EXISTS event_registrations_event_active_idx ON event_registrations (event_id, id DESC) WHERE status = 'registered';
