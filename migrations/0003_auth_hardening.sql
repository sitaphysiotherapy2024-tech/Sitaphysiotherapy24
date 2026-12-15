-- Additive auth hardening. Existing challenges remain usable until their
-- original expiry; exhausted challenges are marked consumed during backfill.
ALTER TABLE otp_challenges
  ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'
  CHECK (status IN ('pending', 'consumed', 'expired', 'failed_delivery'));

ALTER TABLE otp_challenges
  ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;

ALTER TABLE otp_challenges
  ADD COLUMN consumed_at INTEGER;

UPDATE otp_challenges
SET created_at = expires_at - 600,
    status = CASE
      WHEN attempts >= 5 THEN 'consumed'
      WHEN expires_at <= CAST(strftime('%s', 'now') AS INTEGER) THEN 'expired'
      ELSE 'pending'
    END;

CREATE INDEX IF NOT EXISTS idx_otp_challenges_status_expiry
  ON otp_challenges (status, expires_at);

CREATE TABLE IF NOT EXISTS otp_request_limits (
  email TEXT PRIMARY KEY COLLATE NOCASE,
  last_requested_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_otp_request_limits_last_requested
  ON otp_request_limits (last_requested_at);

ALTER TABLE staff_members
  ADD COLUMN last_synced_at INTEGER NOT NULL DEFAULT 0;

ALTER TABLE staff_members
  ADD COLUMN sync_lease_until INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_staff_sessions_expiry
  ON staff_sessions (expires_at);
