-- Run with application writes paused. Stop on canonical mobile collisions.
DELETE FROM staff_sessions;
CREATE INDEX password_limit_expiry ON password_limits(until_at);
ALTER TABLE staff_accounts ADD COLUMN mobile TEXT;
ALTER TABLE staff_accounts ADD COLUMN staff_login INTEGER NOT NULL DEFAULT 0 CHECK(staff_login IN (0,1));
ALTER TABLE staff_accounts ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE staff_accounts ADD COLUMN temporary_until INTEGER;
UPDATE staff_accounts SET invitation=NULL,expires=NULL;

CREATE TABLE password_sessions (
 token_hash TEXT PRIMARY KEY NOT NULL,
 email TEXT NOT NULL COLLATE NOCASE REFERENCES staff_accounts(email),
 version INTEGER NOT NULL,
 login_role TEXT NOT NULL CHECK(login_role IN ('admin','doctor','staff')),
 expires_at INTEGER NOT NULL
);
CREATE INDEX password_session_owner ON password_sessions(email);
CREATE INDEX password_session_expiry ON password_sessions(expires_at);

CREATE TABLE owner_setup (
 singleton INTEGER PRIMARY KEY CHECK(singleton=1),
 email TEXT NOT NULL COLLATE NOCASE REFERENCES staff_members(email),
 clinic_id TEXT NOT NULL,
 digest TEXT NOT NULL UNIQUE CHECK(length(digest)=64),
 issued_at INTEGER NOT NULL DEFAULT(unixepoch()),
 expires_at INTEGER GENERATED ALWAYS AS (issued_at+1800) STORED,
 consumed_at INTEGER,
 FOREIGN KEY(clinic_id,email) REFERENCES clinic_staff(clinic_id,email)
);
CREATE TABLE portal_events (
 event_id TEXT PRIMARY KEY NOT NULL,
 clinic_id TEXT NOT NULL REFERENCES clinics(clinic_id),
 actor TEXT NOT NULL,
 subject TEXT NOT NULL,
 action TEXT NOT NULL,
 detail TEXT NOT NULL DEFAULT '{}',
 occurred_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX portal_history ON portal_events(clinic_id,occurred_at DESC);

CREATE TRIGGER password_revocation AFTER UPDATE OF version ON staff_accounts
WHEN NEW.version<>OLD.version BEGIN
 DELETE FROM password_sessions WHERE email=NEW.email;
END;
CREATE TRIGGER protect_active_owner BEFORE UPDATE OF active,role ON staff_members
WHEN OLD.active=1 AND OLD.role='admin' AND (NEW.active=0 OR NEW.role<>'admin')
 AND NOT EXISTS(SELECT 1 FROM staff_members WHERE active=1 AND role='admin' AND email<>OLD.email)
BEGIN SELECT RAISE(ABORT,'last administrator'); END;
CREATE TRIGGER protect_owner_link BEFORE UPDATE OF active,role,email,clinic_id ON clinic_staff
WHEN OLD.active=1 AND OLD.role='admin' AND (NEW.active=0 OR NEW.role<>'admin' OR NEW.email<>OLD.email OR NEW.clinic_id<>OLD.clinic_id)
BEGIN SELECT RAISE(ABORT,'protected administrator membership'); END;
CREATE TRIGGER protect_owner_delete BEFORE DELETE ON clinic_staff WHEN OLD.active=1 AND OLD.role='admin'
BEGIN SELECT RAISE(ABORT,'protected administrator membership'); END;

CREATE TABLE invoices (
 invoice_id TEXT PRIMARY KEY NOT NULL, clinic_id TEXT NOT NULL, patient_id TEXT NOT NULL,
 issued_by TEXT NOT NULL COLLATE NOCASE, issued_at TEXT NOT NULL,
 total_minor INTEGER NOT NULL CHECK(total_minor>=0), snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
 FOREIGN KEY(clinic_id,patient_id) REFERENCES patients(clinic_id,patient_id),
 FOREIGN KEY(clinic_id,issued_by) REFERENCES clinic_staff(clinic_id,email)
);
CREATE INDEX patient_invoices ON invoices(clinic_id,patient_id,issued_at);

ALTER TABLE patient_exports ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patient_exports ADD COLUMN due INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patient_exports ADD COLUMN last_try INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patient_exports ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE patient_exports ADD COLUMN issue TEXT;
ALTER TABLE patient_exports ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE patient_exports ADD COLUMN remote_row INTEGER;
CREATE INDEX export_due ON patient_exports(pending,due,last_try);
CREATE TABLE export_lock (singleton INTEGER PRIMARY KEY CHECK(singleton=1), owner TEXT NOT NULL, until_ms INTEGER NOT NULL);
CREATE TRIGGER patient_export_revision AFTER UPDATE ON patients BEGIN
 UPDATE patient_exports SET revision=revision+1, attempts=0, due=0, issue=NULL WHERE patient_id=NEW.patient_id;
END;

-- Do not merge records. The partial index aborts installation if legacy active IDs collide.
UPDATE patients SET phone_normalized=substr(phone_normalized,-10)
 WHERE (length(phone_normalized)=12 AND substr(phone_normalized,1,2)='91')
    OR (length(phone_normalized)=11 AND substr(phone_normalized,1,1)='0');
CREATE UNIQUE INDEX active_mobile ON patients(clinic_id,phone_normalized)
 WHERE archived_at IS NULL AND phone_normalized IS NOT NULL;
