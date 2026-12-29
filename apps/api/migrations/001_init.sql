-- Production impact: first migration, creates everything. The app role is created by migrate.ts beforehand.

CREATE TABLE branches (
  id uuid PRIMARY KEY,
  code text NOT NULL UNIQUE CHECK (code ~ '^[A-Z]{2,5}$'),
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  church_name text NOT NULL,
  privacy_notice text NOT NULL,
  privacy_contact text NOT NULL
);

CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  full_name text NOT NULL,
  password_hash text,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  failed_login_count int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  mfa_secret text,
  mfa_enabled boolean NOT NULL DEFAULT false,
  mfa_last_step bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE password_links (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);
CREATE INDEX ON password_links (user_id);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users,
  csrf_token text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  ip text,
  user_agent text
);
CREATE INDEX ON sessions (user_id);

CREATE TABLE roles (
  id uuid PRIMARY KEY,
  name text NOT NULL UNIQUE,
  is_system boolean NOT NULL DEFAULT false
);
CREATE TABLE role_permissions (
  role_id uuid NOT NULL REFERENCES roles,
  permission text NOT NULL,
  PRIMARY KEY (role_id, permission)
);
CREATE TABLE user_roles (
  user_id uuid NOT NULL REFERENCES users,
  role_id uuid NOT NULL REFERENCES roles,
  PRIMARY KEY (user_id, role_id)
);

CREATE TABLE attendees (
  id uuid PRIMARY KEY,
  -- The prefix is the satellite where the person first registered and never changes; branch_id can.
  id_prefix text NOT NULL,
  id_body text NOT NULL UNIQUE CHECK (id_body ~ '^[0-9A-HJKMNP-TV-Z]{11}$'),
  church_id text NOT NULL GENERATED ALWAYS AS
    (id_prefix || '-' || substr(id_body, 1, 5) || '-' || substr(id_body, 6, 5) || '-' || substr(id_body, 11, 1)) STORED,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'merged', 'inactive')),
  first_name text NOT NULL,
  last_name text NOT NULL,
  birth_date date NOT NULL,
  phone text,
  phone_normalized text,
  email text,
  guardian_attendee_id uuid REFERENCES attendees,
  guardian_name text,
  guardian_phone text,
  guardian_consent_at timestamptz,
  guardian_consent_by text CHECK (guardian_consent_by IN ('self_declared', 'staff')),
  guardian_verified_at timestamptz,
  guardian_verified_by uuid REFERENCES users,
  consent_recorded_at timestamptz NOT NULL,
  merged_into_id uuid REFERENCES attendees,
  branch_id uuid NOT NULL REFERENCES branches,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users,
  updated_by uuid REFERENCES users
);
CREATE INDEX ON attendees (phone_normalized);
CREATE INDEX ON attendees (lower(email));
CREATE INDEX ON attendees (lower(last_name), lower(first_name), birth_date);

CREATE TABLE attendee_identifiers (
  id uuid PRIMARY KEY,
  attendee_id uuid NOT NULL REFERENCES attendees,
  type text NOT NULL DEFAULT 'qr_token' CHECK (type = 'qr_token'),
  token_hash text NOT NULL UNIQUE,
  issued_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);
CREATE INDEX ON attendee_identifiers (attendee_id);

CREATE TABLE events (
  id uuid PRIMARY KEY,
  event_code text NOT NULL UNIQUE,
  name text NOT NULL,
  description text,
  location_text text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  timezone text NOT NULL DEFAULT 'Asia/Manila',
  reg_opens_at timestamptz NOT NULL,
  reg_closes_at timestamptz NOT NULL,
  capacity int CHECK (capacity > 0),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'closed', 'cancelled', 'archived')),
  checkin_opens_minutes_before int NOT NULL DEFAULT 1440 CHECK (checkin_opens_minutes_before >= 0),
  checkin_closes_minutes_after int NOT NULL DEFAULT 120 CHECK (checkin_closes_minutes_after >= 0),
  branch_id uuid NOT NULL REFERENCES branches,
  version int NOT NULL DEFAULT 1,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (reg_closes_at <= starts_at),
  CHECK (reg_opens_at < reg_closes_at)
);

CREATE TABLE event_staff (
  event_id uuid NOT NULL REFERENCES events,
  user_id uuid NOT NULL REFERENCES users,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE event_registrations (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  attendee_id uuid NOT NULL REFERENCES attendees,
  status text NOT NULL DEFAULT 'registered' CHECK (status IN ('registered', 'cancelled')),
  channel text NOT NULL CHECK (channel IN ('self', 'assisted', 'returning_id')),
  registered_by uuid REFERENCES users,
  registered_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE UNIQUE INDEX one_registration ON event_registrations (event_id, attendee_id) WHERE status = 'registered';
CREATE INDEX ON event_registrations (attendee_id);

CREATE TABLE attendance_records (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  attendee_id uuid NOT NULL REFERENCES attendees,
  event_registration_id uuid REFERENCES event_registrations,
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  method text NOT NULL CHECK (method IN ('qr', 'barcode', 'manual_search', 'staff_override')),
  station_label text,
  checked_in_by uuid REFERENCES users,
  override_reason text,
  idempotency_key text,
  status text NOT NULL DEFAULT 'valid' CHECK (status IN ('valid', 'voided')),
  void_reason text,
  voided_by uuid REFERENCES users,
  voided_at timestamptz,
  CHECK (event_registration_id IS NOT NULL OR override_reason IS NOT NULL),
  CHECK (status = 'valid' OR void_reason IS NOT NULL)
);
CREATE UNIQUE INDEX one_check_in ON attendance_records (event_id, attendee_id) WHERE status = 'valid';
CREATE INDEX ON attendance_records (attendee_id);

CREATE TABLE check_in_requests (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  attendee_id uuid NOT NULL REFERENCES attendees,
  reason text NOT NULL,
  requested_by uuid NOT NULL REFERENCES users,
  requested_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid REFERENCES users,
  decided_at timestamptz
);
CREATE UNIQUE INDEX one_pending_request ON check_in_requests (event_id, attendee_id) WHERE status = 'pending';

CREATE TABLE event_archives (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES events,
  filename text NOT NULL,
  row_count int NOT NULL,
  content text NOT NULL,
  created_by uuid REFERENCES users,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_automatic_archive ON event_archives (event_id) WHERE created_by IS NULL;

CREATE TABLE audit_logs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_user_id uuid REFERENCES users,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  before_json jsonb,
  after_json jsonb,
  reason text,
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON audit_logs (entity_type, entity_id);

-- The running app cannot delete people, events or attendance, and can only add to the audit log.
GRANT USAGE ON SCHEMA public TO church_app;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO church_app;
REVOKE UPDATE ON audit_logs, event_archives FROM church_app;
GRANT DELETE ON sessions, password_links, role_permissions, user_roles, event_staff TO church_app;
