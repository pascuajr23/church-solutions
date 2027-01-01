-- For head counts of boys and girls, and of first-timers. Older records stay blank until someone fills them in.
ALTER TABLE attendees
  ADD COLUMN sex text CHECK (sex IN ('male', 'female')),
  ADD COLUMN first_visit boolean;
