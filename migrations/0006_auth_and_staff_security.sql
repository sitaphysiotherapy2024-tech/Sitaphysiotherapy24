-- Atomic OTP request limits and staff-access safety controls.

CREATE TABLE auth_request_limits (
  scope TEXT NOT NULL CHECK (scope IN ('ip', 'global')),
  subject_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (scope, subject_hash)
);
CREATE INDEX idx_auth_request_limits_window ON auth_request_limits (window_start);

CREATE TABLE otp_email_request_limits (
  email_hash TEXT PRIMARY KEY,
  last_requested_at INTEGER NOT NULL
);
CREATE INDEX idx_otp_email_request_limits_time
  ON otp_email_request_limits (last_requested_at);

-- An explicit administrator deactivation is a deny override. A stale or
-- failed Sheets write cannot reactivate the account during later syncs.
CREATE TABLE staff_access_overrides (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  forced_inactive INTEGER NOT NULL CHECK (forced_inactive = 1),
  actor_email TEXT NOT NULL COLLATE NOCASE,
  occurred_at TEXT NOT NULL
);

CREATE TABLE staff_access_audit_events (
  event_id TEXT PRIMARY KEY,
  email TEXT NOT NULL COLLATE NOCASE,
  action TEXT NOT NULL CHECK (action IN (
    'registered', 'role_changed', 'role_change_pending', 'deactivation_requested', 'deactivated',
    'reactivated', 'sync_deactivated', 'sync_role_changed',
    'clinic_membership_granted', 'clinic_membership_revoked'
  )),
  source TEXT NOT NULL CHECK (source IN ('admin', 'google_sheets')),
  old_role TEXT,
  new_role TEXT,
  old_active INTEGER CHECK (old_active IS NULL OR old_active IN (0, 1)),
  new_active INTEGER CHECK (new_active IS NULL OR new_active IN (0, 1)),
  actor_email TEXT COLLATE NOCASE,
  occurred_at TEXT NOT NULL
);
CREATE INDEX idx_staff_access_audit_email_time
  ON staff_access_audit_events (email, occurred_at DESC);
