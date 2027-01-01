-- A system administrator can test the app with one role at one place. It belongs to the session, so it ends with it.
ALTER TABLE sessions
  ADD COLUMN view_as_role_id uuid REFERENCES roles (id) ON DELETE SET NULL,
  ADD COLUMN view_as_branch_id uuid REFERENCES branches (id) ON DELETE SET NULL;
