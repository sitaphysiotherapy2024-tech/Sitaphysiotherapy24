-- Existing email-code sessions cannot authorize password accounts.
DELETE FROM staff_sessions;
CREATE TABLE staff_accounts (
 email TEXT PRIMARY KEY COLLATE NOCASE REFERENCES staff_members(email),
 username TEXT UNIQUE COLLATE NOCASE,
 salt TEXT, digest TEXT,
 invitation TEXT UNIQUE, expires INTEGER,
 modules TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(modules))
);
CREATE TABLE password_limits (
 subject TEXT PRIMARY KEY, until_at INTEGER NOT NULL, attempts INTEGER NOT NULL
);
CREATE TABLE patient_exports (
 sheet_row INTEGER PRIMARY KEY AUTOINCREMENT,
 patient_id TEXT NOT NULL UNIQUE REFERENCES patients(patient_id),
 pending INTEGER NOT NULL DEFAULT 1,
 lease_until INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER patient_export_insert AFTER INSERT ON patients BEGIN
 INSERT INTO patient_exports(patient_id) VALUES(NEW.patient_id);
END;
CREATE TRIGGER patient_export_update AFTER UPDATE ON patients BEGIN
 INSERT INTO patient_exports(patient_id) VALUES(NEW.patient_id)
 ON CONFLICT(patient_id) DO UPDATE SET pending=1;
END;

-- Keep old records intact while preventing new active mobile ID collisions.
CREATE TRIGGER patient_mobile_create BEFORE INSERT ON patients
WHEN EXISTS (SELECT 1 FROM patients WHERE clinic_id=NEW.clinic_id
 AND phone_normalized=NEW.phone_normalized AND archived_at IS NULL)
BEGIN SELECT RAISE(ABORT,'patient_mobile_in_use'); END;
CREATE TRIGGER patient_mobile_change BEFORE UPDATE OF phone_normalized ON patients
WHEN NEW.phone_normalized IS NOT OLD.phone_normalized AND EXISTS (
 SELECT 1 FROM patients WHERE clinic_id=NEW.clinic_id
 AND phone_normalized=NEW.phone_normalized AND archived_at IS NULL)
BEGIN SELECT RAISE(ABORT,'patient_mobile_in_use'); END;
