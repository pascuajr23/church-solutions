-- Anyone may be checked out when they leave, by scanning their card again. Children at events with
-- Guardian check-out still leave only through kid_checkins, with an adult allowed to take them.
ALTER TABLE attendance_records
  ADD COLUMN checked_out_at timestamptz,
  ADD COLUMN checked_out_by uuid REFERENCES users;
