-- Production impact: none until used. Saved reports can have a Satellite column, so erasing someone has to match one column more.
DO $$
DECLARE
  definition text := pg_get_functiondef('erase_attendee(uuid, uuid)'::regprocedure);
BEGIN
  ASSERT strpos(definition, '{5,6}') > 0;
  EXECUTE replace(definition, '{5,6}', '{5,7}');
END $$;
