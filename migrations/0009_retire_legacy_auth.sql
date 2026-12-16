-- Separate destructive approval. Never run while an old deployment can reach this database.
DROP TABLE otp_email_request_limits;
DROP TABLE otp_request_limits;
DROP TABLE otp_challenges;
DROP TABLE auth_request_limits;
DROP TABLE staff_sessions;
ALTER TABLE staff_members DROP COLUMN last_synced_at;
ALTER TABLE staff_members DROP COLUMN sync_lease_until;
