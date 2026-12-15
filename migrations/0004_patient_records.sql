-- Additive clinic-scoped patient and clinical record schema.
-- No rows are seeded here; clinic and staff linking is an explicit local procedure.

CREATE TABLE clinics (
  clinic_id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  created_at TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE clinic_staff (
  clinic_id TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'doctor', 'staff')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (clinic_id, email),
  FOREIGN KEY (clinic_id) REFERENCES clinics (clinic_id) ON DELETE RESTRICT,
  FOREIGN KEY (email) REFERENCES staff_members (email) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX idx_clinic_staff_email_active ON clinic_staff (email, active);

CREATE TABLE patients (
  patient_id TEXT PRIMARY KEY CHECK (
    length(patient_id) = 36 AND substr(patient_id, 9, 1) = '-' AND substr(patient_id, 14, 1) = '-'
    AND substr(patient_id, 19, 1) = '-' AND substr(patient_id, 24, 1) = '-'
    AND replace(patient_id, '-', '') NOT GLOB '*[^0-9A-Fa-f]*'
  ),
  clinic_id TEXT NOT NULL,
  legacy_patient_id TEXT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  phone TEXT,
  phone_normalized TEXT,
  age INTEGER CHECK (age IS NULL OR age BETWEEN 0 AND 130),
  gender TEXT,
  address TEXT,
  start_date TEXT,
  archived_at TEXT,
  created_by_email TEXT NOT NULL COLLATE NOCASE,
  updated_by_email TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (clinic_id, patient_id),
  UNIQUE (clinic_id, legacy_patient_id),
  FOREIGN KEY (clinic_id) REFERENCES clinics (clinic_id) ON DELETE RESTRICT,
  FOREIGN KEY (clinic_id, created_by_email) REFERENCES clinic_staff (clinic_id, email) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (clinic_id, updated_by_email) REFERENCES clinic_staff (clinic_id, email) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX idx_patients_clinic_name ON patients (clinic_id, name COLLATE NOCASE);
CREATE INDEX idx_patients_clinic_phone ON patients (clinic_id, phone_normalized);
CREATE INDEX idx_patients_clinic_start_date ON patients (clinic_id, start_date);
CREATE INDEX idx_patients_clinic_active ON patients (clinic_id, archived_at, updated_at DESC);

CREATE TABLE patient_assessments (
  assessment_id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  chief_complaint TEXT,
  medical_history TEXT,
  diagnosis TEXT,
  assessment_text TEXT,
  recorded_by_email TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, patient_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (clinic_id, recorded_by_email) REFERENCES clinic_staff (clinic_id, email) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX idx_assessments_patient_created ON patient_assessments (clinic_id, patient_id, created_at DESC);

CREATE TABLE treatment_plans (
  plan_id TEXT PRIMARY KEY CHECK (
    length(plan_id) = 36 AND substr(plan_id, 9, 1) = '-' AND substr(plan_id, 14, 1) = '-'
    AND substr(plan_id, 19, 1) = '-' AND substr(plan_id, 24, 1) = '-'
    AND replace(plan_id, '-', '') NOT GLOB '*[^0-9A-Fa-f]*'
  ),
  clinic_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  plan_group_id TEXT NOT NULL CHECK (
    length(plan_group_id) = 36 AND substr(plan_group_id, 9, 1) = '-' AND substr(plan_group_id, 14, 1) = '-'
    AND substr(plan_group_id, 19, 1) = '-' AND substr(plan_group_id, 24, 1) = '-'
    AND replace(plan_group_id, '-', '') NOT GLOB '*[^0-9A-Fa-f]*'
  ),
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  setting TEXT NOT NULL CHECK (setting IN ('Inclinic', 'HomeVisit')),
  rate_minor INTEGER NOT NULL CHECK (rate_minor >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (length(currency) = 3),
  notes TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'superseded', 'discontinued')),
  created_by_email TEXT NOT NULL COLLATE NOCASE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (plan_group_id, version_number),
  UNIQUE (plan_id, clinic_id, patient_id),
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, patient_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (clinic_id, created_by_email) REFERENCES clinic_staff (clinic_id, email) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE UNIQUE INDEX idx_treatment_plans_one_active ON treatment_plans (clinic_id, patient_id, setting) WHERE status = 'active';
CREATE INDEX idx_treatment_plans_patient_history ON treatment_plans (clinic_id, patient_id, created_at DESC);

CREATE TABLE plan_treatments (
  plan_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  treatment_name TEXT NOT NULL CHECK (length(trim(treatment_name)) > 0),
  PRIMARY KEY (plan_id, sort_order),
  FOREIGN KEY (plan_id) REFERENCES treatment_plans (plan_id) ON UPDATE RESTRICT ON DELETE RESTRICT
);

-- Once a plan ceases to be active, its content is immutable. Superseding is an
-- allowed one-way transition so a new version can become the active version.
CREATE TRIGGER trg_treatment_plans_historical_immutable
BEFORE UPDATE ON treatment_plans
WHEN OLD.status IN ('superseded', 'discontinued')
  OR (OLD.status = 'active' AND NEW.status IN ('superseded', 'discontinued') AND (
    NEW.plan_id IS NOT OLD.plan_id OR NEW.clinic_id IS NOT OLD.clinic_id OR NEW.patient_id IS NOT OLD.patient_id
    OR NEW.plan_group_id IS NOT OLD.plan_group_id OR NEW.version_number IS NOT OLD.version_number
    OR NEW.setting IS NOT OLD.setting OR NEW.rate_minor IS NOT OLD.rate_minor OR NEW.currency IS NOT OLD.currency
    OR NEW.notes IS NOT OLD.notes OR NEW.created_by_email IS NOT OLD.created_by_email OR NEW.created_at IS NOT OLD.created_at
  ))
BEGIN
  SELECT RAISE(ABORT, 'historical treatment plans are immutable');
END;
CREATE TRIGGER trg_treatment_plans_no_delete
BEFORE DELETE ON treatment_plans
BEGIN
  SELECT RAISE(ABORT, 'treatment plans cannot be deleted');
END;
CREATE TRIGGER trg_plan_treatments_insert_active
BEFORE INSERT ON plan_treatments
WHEN (SELECT status FROM treatment_plans WHERE plan_id = NEW.plan_id) <> 'active'
BEGIN
  SELECT RAISE(ABORT, 'treatments can only be added to an active plan');
END;
CREATE TRIGGER trg_plan_treatments_update_active
BEFORE UPDATE ON plan_treatments
WHEN (SELECT status FROM treatment_plans WHERE plan_id = OLD.plan_id) <> 'active'
  OR (SELECT status FROM treatment_plans WHERE plan_id = NEW.plan_id) <> 'active'
BEGIN
  SELECT RAISE(ABORT, 'historical plan treatments are immutable');
END;
CREATE TRIGGER trg_plan_treatments_delete_active
BEFORE DELETE ON plan_treatments
WHEN (SELECT status FROM treatment_plans WHERE plan_id = OLD.plan_id) <> 'active'
BEGIN
  SELECT RAISE(ABORT, 'historical plan treatments are immutable');
END;

CREATE TABLE therapy_sessions (
  session_id TEXT PRIMARY KEY CHECK (
    length(session_id) = 36 AND substr(session_id, 9, 1) = '-' AND substr(session_id, 14, 1) = '-'
    AND substr(session_id, 19, 1) = '-' AND substr(session_id, 24, 1) = '-'
    AND replace(session_id, '-', '') NOT GLOB '*[^0-9A-Fa-f]*'
  ),
  clinic_id TEXT NOT NULL,
  patient_id TEXT NOT NULL,
  plan_id TEXT,
  session_date TEXT NOT NULL,
  setting TEXT NOT NULL CHECK (setting IN ('Inclinic', 'HomeVisit')),
  attendance TEXT NOT NULL CHECK (attendance IN ('Completed', 'Absent', 'Cancelled')),
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  fee_minor INTEGER NOT NULL DEFAULT 0 CHECK (fee_minor >= 0),
  pain_before INTEGER CHECK (pain_before IS NULL OR pain_before BETWEEN 0 AND 10),
  pain_after INTEGER CHECK (pain_after IS NULL OR pain_after BETWEEN 0 AND 10),
  patient_response TEXT,
  notes TEXT,
  recorded_by_email TEXT NOT NULL COLLATE NOCASE,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id, patient_id) REFERENCES patients (clinic_id, patient_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (plan_id, clinic_id, patient_id) REFERENCES treatment_plans (plan_id, clinic_id, patient_id) ON UPDATE RESTRICT ON DELETE RESTRICT,
  FOREIGN KEY (clinic_id, recorded_by_email) REFERENCES clinic_staff (clinic_id, email) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX idx_sessions_patient_history ON therapy_sessions (clinic_id, patient_id, session_date DESC, created_at DESC);
CREATE INDEX idx_sessions_clinic_date ON therapy_sessions (clinic_id, session_date DESC);
CREATE INDEX idx_sessions_clinic_setting_date ON therapy_sessions (clinic_id, setting, session_date DESC);

CREATE TABLE session_treatments (
  session_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
  treatment_name TEXT NOT NULL CHECK (length(trim(treatment_name)) > 0),
  PRIMARY KEY (session_id, sort_order),
  FOREIGN KEY (session_id) REFERENCES therapy_sessions (session_id) ON UPDATE RESTRICT ON DELETE RESTRICT
);

CREATE TABLE audit_events (
  event_id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL,
  actor_email TEXT NOT NULL COLLATE NOCASE,
  action TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  request_id TEXT,
  occurred_at TEXT NOT NULL,
  FOREIGN KEY (clinic_id) REFERENCES clinics (clinic_id) ON DELETE RESTRICT,
  FOREIGN KEY (clinic_id, actor_email) REFERENCES clinic_staff (clinic_id, email) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX idx_audit_clinic_time ON audit_events (clinic_id, occurred_at DESC);
CREATE INDEX idx_audit_record_time ON audit_events (clinic_id, record_type, record_id, occurred_at DESC);

CREATE TABLE patient_import_batches (
  batch_id TEXT PRIMARY KEY,
  clinic_id TEXT NOT NULL,
  created_by_email TEXT NOT NULL COLLATE NOCASE,
  status TEXT NOT NULL CHECK (status IN ('validated', 'importing', 'completed', 'failed', 'rolled_back')),
  patient_count INTEGER NOT NULL DEFAULT 0 CHECK (patient_count >= 0),
  visit_count INTEGER NOT NULL DEFAULT 0 CHECK (visit_count >= 0),
  source_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  FOREIGN KEY (clinic_id) REFERENCES clinics (clinic_id) ON DELETE RESTRICT,
  FOREIGN KEY (clinic_id, created_by_email) REFERENCES clinic_staff (clinic_id, email) ON UPDATE RESTRICT ON DELETE RESTRICT
);
CREATE INDEX idx_patient_import_batches_clinic_created ON patient_import_batches (clinic_id, created_at DESC);
