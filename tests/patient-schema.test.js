import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const migrationFiles = [
  "0001_staff.sql",
  "0002_email_otp_sessions.sql",
  "0003_auth_hardening.sql",
  "0004_patient_records.sql",
  "0005_patient_idempotency.sql",
  "0006_auth_and_staff_security.sql",
];
const sqlFor = (file) => readFileSync(resolve("migrations", file), "utf8");
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function database() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const migration of migrationFiles) db.exec(sqlFor(migration));
  db.prepare("INSERT INTO clinics (clinic_id, name, created_at) VALUES (?, ?, ?)").run("clinic-a", "Clinic A", "2026-01-01");
  db.prepare("INSERT INTO clinics (clinic_id, name, created_at) VALUES (?, ?, ?)").run("clinic-b", "Clinic B", "2026-01-01");
  db.prepare("INSERT INTO staff_members (email, full_name, role, active) VALUES (?, ?, ?, 1)").run("admin@example.test", "Admin", "admin");
  db.prepare("INSERT INTO staff_members (email, full_name, role, active) VALUES (?, ?, ?, 1)").run("doctor@example.test", "Doctor", "doctor");
  const link = db.prepare("INSERT INTO clinic_staff (clinic_id, email, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)");
  link.run("clinic-a", "admin@example.test", "admin", "2026-01-01", "2026-01-01");
  link.run("clinic-a", "doctor@example.test", "doctor", "2026-01-01", "2026-01-01");
  link.run("clinic-b", "doctor@example.test", "doctor", "2026-01-01", "2026-01-01");
  return db;
}

function patient(db, { patientId = id(1), clinic = "clinic-a", actor = "admin@example.test" } = {}) {
  db.prepare(`INSERT INTO patients
    (patient_id, clinic_id, name, created_by_email, updated_by_email, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(patientId, clinic, "Patient", actor, actor, "2026-01-01", "2026-01-01");
}

function plan(db, { planId = id(2), group = id(3), patientId = id(1), clinic = "clinic-a", status = "active", version = 1, setting = "Inclinic" } = {}) {
  db.prepare(`INSERT INTO treatment_plans
    (plan_id, clinic_id, patient_id, plan_group_id, version_number, setting, rate_minor, status, created_by_email, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 10000, ?, 'admin@example.test', '2026-01-01', '2026-01-01')`)
    .run(planId, clinic, patientId, group, version, setting, status);
}

function session(db, { sessionId = id(4), clinic = "clinic-a", patientId = id(1), planId = null, attendance = "Completed", setting = "Inclinic", date = "2026-01-01" } = {}) {
  db.prepare(`INSERT INTO therapy_sessions
    (session_id, clinic_id, patient_id, plan_id, session_date, setting, attendance, fee_minor, recorded_by_email, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'doctor@example.test', '2026-01-01', '2026-01-01')`)
    .run(sessionId, clinic, patientId, planId, date, setting, attendance);
}

test("0007 through 0009 preserve populated business data and remove legacy authentication structures", t => {
  const db = database();
  t.after(() => db.close());
  patient(db);
  patient(db, {patientId: id(6)});
  plan(db);
  session(db, {planId: id(2)});
  db.exec(`
    UPDATE patients SET phone='0000000000', phone_normalized='0000000000';
    INSERT INTO plan_treatments VALUES ('${id(2)}',0,'Example');
    INSERT INTO session_treatments VALUES ('${id(4)}',0,'Example');
    INSERT INTO patient_assessments (assessment_id,clinic_id,patient_id,assessment_text,recorded_by_email,created_at)
      VALUES ('${id(5)}','clinic-a','${id(1)}','Example','doctor@example.test','2026-01-02');
    INSERT INTO audit_events VALUES ('evt','clinic-a','admin@example.test','patient.created','patient','${id(1)}','req','2026-01-01');
    INSERT INTO staff_sessions(token_hash,email,expires_at) VALUES ('expired','doctor@example.test',1),('current','admin@example.test',4102444800);
    INSERT INTO otp_challenges(email,code_hash,expires_at,last_sent_at)
      VALUES ('admin@example.test','fixture',4102444800,1);
  `);
  const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name!='staff_sessions'").all();
  const snapshot = () => names.map(({name}) => db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all());
  const before = snapshot();
  db.exec(sqlFor("0007_staff_portal.sql"));
  assert.deepEqual(snapshot(), before);
  assert.equal(db.prepare("SELECT count(*) n FROM staff_sessions").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM patient_exports").get().n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  db.prepare("UPDATE patients SET phone=?,phone_normalized=? WHERE patient_id=?").run("0000000001","0000000001",id(1));
  assert.equal(db.prepare("SELECT patient_id FROM patient_exports WHERE pending=1").get().patient_id,id(1));
  assert.equal(db.prepare("SELECT patient_id FROM therapy_sessions").get().patient_id,id(1));
  assert.throws(() => db.prepare("UPDATE patients SET phone_normalized=? WHERE patient_id=?").run("0000000001",id(6)), /patient_mobile_in_use/);
  const data=()=>["clinic_staff","clinics","patients","audit_events","therapy_sessions","plan_treatments","session_treatments","patient_assessments","treatment_plans"].map(table=>db.prepare("SELECT * FROM "+table).all());
  const baseline=data();
  db.exec(sqlFor("0008_access_control.sql"));
  db.exec(sqlFor("0009_retire_legacy_auth.sql"));
  assert.deepEqual(data(),baseline);
  assert.equal(db.prepare("SELECT count(*) n FROM staff_members").get().n,before[names.findIndex(x=>x.name==="staff_members")].length);
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check,"ok");
  assert.throws(()=>db.prepare("SELECT * FROM otp_challenges"),/no such table/);
  assert.throws(()=>db.prepare("SELECT * FROM otp_request_limits"),/no such table/);
  assert.throws(()=>db.prepare("SELECT * FROM otp_email_request_limits"),/no such table/);
  assert.throws(()=>db.prepare("SELECT * FROM auth_request_limits"),/no such table/);
  assert.throws(()=>db.prepare("SELECT * FROM staff_sessions"),/no such table/);
  const activeTables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row=>row.name);
  assert.equal(activeTables.some(name=>/otp|auth_request_limits|staff_sessions/i.test(name)),false);
  const activeColumns=activeTables.flatMap(table=>db.prepare(`PRAGMA table_info("${table}")`).all().map(row=>row.name));
  assert.equal(activeColumns.some(name=>/otp|one_time_code/i.test(name)),false);
  const staffMemberColumns=db.prepare("PRAGMA table_info(staff_members)").all().map(row=>row.name);
  assert.ok(!staffMemberColumns.includes("last_synced_at") && !staffMemberColumns.includes("sync_lease_until"));
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("patient records migration creates expected tables and columns with working foreign keys", () => {
  const db = database();
  try {
    assert.equal(db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
    const expected = {
      clinics: ["clinic_id", "name", "created_at", "archived_at"],
      clinic_staff: ["clinic_id", "email", "role", "active", "created_at", "updated_at"],
      patients: ["patient_id", "clinic_id", "legacy_patient_id", "name", "phone", "phone_normalized", "age", "gender", "address", "start_date", "archived_at", "created_by_email", "updated_by_email", "created_at", "updated_at"],
      patient_assessments: ["assessment_id", "clinic_id", "patient_id", "chief_complaint", "medical_history", "diagnosis", "assessment_text", "recorded_by_email", "created_at"],
      treatment_plans: ["plan_id", "clinic_id", "patient_id", "plan_group_id", "version_number", "setting", "rate_minor", "currency", "notes", "status", "created_by_email", "created_at", "updated_at"],
      plan_treatments: ["plan_id", "sort_order", "treatment_name"],
      therapy_sessions: ["session_id", "clinic_id", "patient_id", "plan_id", "session_date", "setting", "attendance", "duration_minutes", "fee_minor", "pain_before", "pain_after", "patient_response", "notes", "recorded_by_email", "archived_at", "created_at", "updated_at"],
      session_treatments: ["session_id", "sort_order", "treatment_name"],
      audit_events: ["event_id", "clinic_id", "actor_email", "action", "record_type", "record_id", "request_id", "occurred_at"],
      patient_import_batches: ["batch_id", "clinic_id", "created_by_email", "status", "patient_count", "visit_count", "source_hash", "created_at", "completed_at"],
      auth_request_limits: ["scope", "subject_hash", "window_start", "request_count"],
      otp_email_request_limits: ["email_hash", "last_requested_at"],
      staff_access_overrides: ["email", "forced_inactive", "actor_email", "occurred_at"],
      staff_access_audit_events: ["event_id", "email", "action", "source", "old_role", "new_role", "old_active", "new_active", "actor_email", "occurred_at"],
    };
    for (const [table, columns] of Object.entries(expected)) {
      const found = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
      assert.ok(found.length, `${table} exists`);
      for (const column of columns) assert.ok(found.includes(column), `${table}.${column} exists`);
    }
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='index' AND name='idx_audit_patient_create_idempotency'").get().count, 1);
    patient(db);
    assert.throws(() => db.prepare("INSERT INTO clinic_staff (clinic_id,email,role,created_at,updated_at) VALUES ('missing','unknown@example.test','admin','x','x')").run(), /FOREIGN KEY/);
    assert.throws(() => db.prepare("INSERT INTO clinic_staff (clinic_id,email,role,created_at,updated_at) VALUES ('clinic-a','admin@example.test','owner','x','x')").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("INSERT INTO auth_request_limits (scope,subject_hash,window_start,request_count) VALUES ('email','x',0,1)").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("INSERT INTO staff_access_overrides (email,forced_inactive,actor_email,occurred_at) VALUES ('x@example.test',0,'a@example.test','now')").run(), /CHECK constraint/);
    assert.throws(() => db.prepare("INSERT INTO staff_access_audit_events (event_id,email,action,source,occurred_at) VALUES ('e','x@example.test','patient_update','admin','now')").run(), /CHECK constraint/);
  } finally { db.close(); }
});

test("checks reject invalid session values, fees, pain scores, and staff roles", () => {
  const db = database();
  try {
    patient(db);
    for (const [sql, values] of [
      ["INSERT INTO clinic_staff (clinic_id,email,role,created_at,updated_at) VALUES ('clinic-a','admin@example.test','owner','x','x')", []],
      ["INSERT INTO therapy_sessions (session_id,clinic_id,patient_id,session_date,setting,attendance,fee_minor,recorded_by_email,created_at,updated_at) VALUES (?, 'clinic-a', ?, '2026-01-01', 'Invalid', 'Completed', 0, 'doctor@example.test', 'x', 'x')", [id(11), id(1)]],
      ["INSERT INTO therapy_sessions (session_id,clinic_id,patient_id,session_date,setting,attendance,fee_minor,recorded_by_email,created_at,updated_at) VALUES (?, 'clinic-a', ?, '2026-01-01', 'Inclinic', 'Unknown', 0, 'doctor@example.test', 'x', 'x')", [id(12), id(1)]],
      ["INSERT INTO therapy_sessions (session_id,clinic_id,patient_id,session_date,setting,attendance,fee_minor,recorded_by_email,created_at,updated_at) VALUES (?, 'clinic-a', ?, '2026-01-01', 'Inclinic', 'Completed', -1, 'doctor@example.test', 'x', 'x')", [id(13), id(1)]],
      ["INSERT INTO therapy_sessions (session_id,clinic_id,patient_id,session_date,setting,attendance,fee_minor,pain_before,recorded_by_email,created_at,updated_at) VALUES (?, 'clinic-a', ?, '2026-01-01', 'Inclinic', 'Completed', 0, 11, 'doctor@example.test', 'x', 'x')", [id(14), id(1)]],
    ]) assert.throws(() => db.prepare(sql).run(...values));
    assert.throws(() => plan(db, { setting: "Clinic" }));
    assert.throws(() => plan(db, { planId: id(20), group: id(21), status: "pending" }));
  } finally { db.close(); }
});

test("multiple sessions per day are allowed and clinic-scoped patient/session links reject cross-clinic references", () => {
  const db = database();
  try {
    patient(db);
    session(db, { sessionId: id(30) });
    session(db, { sessionId: id(31), date: "2026-01-01" });
    assert.equal(db.prepare("SELECT count(*) AS count FROM therapy_sessions WHERE patient_id = ? AND session_date = ?").get(id(1), "2026-01-01").count, 2);
    assert.throws(() => session(db, { sessionId: id(32), clinic: "clinic-b" }), /FOREIGN KEY/);
    assert.throws(() => patient(db, { patientId: id(33), clinic: "clinic-b", actor: "admin@example.test" }), /FOREIGN KEY/);
    patient(db, { patientId: id(34), clinic: "clinic-b", actor: "doctor@example.test" });
    assert.throws(() => session(db, { sessionId: id(35), clinic: "clinic-b", patientId: id(1) }), /FOREIGN KEY/);
  } finally { db.close(); }
});

test("only one active plan per patient and setting; old versions remain immutable and available", () => {
  const db = database();
  try {
    patient(db);
    plan(db);
    db.prepare("INSERT INTO plan_treatments (plan_id,sort_order,treatment_name) VALUES (?,0,'ROM')").run(id(2));
    assert.throws(() => plan(db, { planId: id(40), group: id(41) }), /UNIQUE constraint/);
    assert.throws(() => plan(db, { planId: id(42), group: id(3), version: 1, setting: "HomeVisit" }), /UNIQUE constraint/);
    db.prepare("UPDATE treatment_plans SET status='superseded', updated_at='2026-02-01' WHERE plan_id=?").run(id(2));
    plan(db, { planId: id(43), group: id(3), version: 2 });
    assert.throws(() => db.prepare("UPDATE treatment_plans SET rate_minor=1 WHERE plan_id=?").run(id(2)), /immutable/);
    assert.throws(() => db.prepare("UPDATE plan_treatments SET treatment_name='changed' WHERE plan_id=?").run(id(2)), /immutable/);
    assert.throws(() => db.prepare("DELETE FROM treatment_plans WHERE plan_id=?").run(id(2)), /cannot be deleted/);
    assert.equal(db.prepare("SELECT count(*) AS count FROM treatment_plans WHERE plan_group_id=?").get(id(3)).count, 2);
    assert.equal(db.prepare("SELECT count(*) AS count FROM plan_treatments WHERE plan_id=?").get(id(2)).count, 1);
  } finally { db.close(); }
});

test("clinical history uses RESTRICT deletion and is not cascade-deleted", () => {
  const db = database();
  try {
    patient(db);
    plan(db);
    session(db, { planId: id(2) });
    db.prepare("INSERT INTO patient_assessments (assessment_id,clinic_id,patient_id,recorded_by_email,created_at) VALUES (?, 'clinic-a', ?, 'doctor@example.test', '2026-01-01')").run(id(50), id(1));
    db.prepare("INSERT INTO session_treatments (session_id,sort_order,treatment_name) VALUES (?,0,'TENS')").run(id(4));
    assert.throws(() => db.prepare("DELETE FROM patients WHERE patient_id=?").run(id(1)), /FOREIGN KEY/);
    assert.throws(() => db.prepare("DELETE FROM clinics WHERE clinic_id='clinic-a'").run(), /FOREIGN KEY/);
    assert.equal(db.prepare("SELECT count(*) AS count FROM patient_assessments").get().count, 1);
    assert.equal(db.prepare("SELECT count(*) AS count FROM therapy_sessions").get().count, 1);
    assert.equal(db.prepare("SELECT count(*) AS count FROM session_treatments").get().count, 1);
  } finally { db.close(); }
});
