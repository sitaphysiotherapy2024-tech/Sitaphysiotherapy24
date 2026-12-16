import { modules } from "../functions/_shared/modules.js";
import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet as listPatients, onRequestPost as createPatientApi } from "../functions/api/patients.js";
import { onRequestGet as getPatient, onRequestPatch as patchPatient } from "../functions/api/patients/[id].js";
import { onRequestGet as listAssessments, onRequestPost as createAssessment } from "../functions/api/patients/[id]/assessments.js";
import { onRequestGet as listPlans, onRequestPost as createPlan } from "../functions/api/patients/[id]/treatment-plans.js";
import { onRequestGet as listSessions, onRequestPost as createSession } from "../functions/api/patients/[id]/sessions.js";
import { onRequestPatch as patchSession } from "../functions/api/sessions/[id].js";
import { onRequestPost as archivePatient } from "../functions/api/patients/[id]/archive.js";
import { SqliteD1, seedPatientD1, patientUuid } from "./helpers/patient-d1.js";

const origin = "https://clinic.example";
let sequence = 100;
const key = () => `00000000-0000-4000-8000-${String(sequence++).padStart(12, "0")}`;

function setup() {
  const DB = new SqliteD1();
  seedPatientD1(DB);
  return DB;
}

function context(DB, role = "admin", options = {}) {
  const path = options.path || "/api/patients";
  const method = options.method || "GET";
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  if (options.origin !== false) headers.set("Origin", options.origin || origin);
  const request = new Request(`${origin}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : typeof options.body === "string" ? options.body : JSON.stringify(options.body),
  });
  return {
    request,
    env: { DB },
    data: { staff: role ? { email: `${role}@example.test`, role, modules } : null },
    params: options.params || {},
  };
}

async function createPatientRoute(DB, role, body, idempotencyKey = key()) {
  return createPatientApi(context(DB, role, { method: "POST", body, headers: { "Idempotency-Key": idempotencyKey } }));
}

async function addPatient(DB, role = "admin", input = { name: "Asha Patient", phone: "+91 98765 43210", age: 42, gender: "Female", address: "Clinic Road", startDate: "2026-12-01" }) {
  const response = await createPatientRoute(DB, role, input);
  assert.ok(response.status === 201 || response.status === 200, await response.clone().text());
  return (await response.json()).patient;
}

function detailContext(DB, patientId, role = "admin", options = {}) {
  return context(DB, role, { ...options, path: `/api/patients/${patientId}`, params: { id: patientId } });
}

function noStore(response) { assert.equal(response.headers.get("Cache-Control"), "no-store"); }

test("patient endpoints require an authenticated staff identity and exactly one active clinic membership", async () => {
  const DB = setup();
  try {
    const noSession = await listPatients(context(DB, null));
    assert.equal(noSession.status, 401);
    const noMembership = await listPatients(context(DB, "nobody"));
    assert.equal(noMembership.status, 403);
    assert.throws(()=>DB.sqlite.exec("UPDATE clinic_staff SET active=0 WHERE role='admin'"),/protected administrator/);
    DB.sqlite.prepare("UPDATE clinic_staff SET active=0 WHERE email='doctor@example.test'").run();
    const inactive = await listPatients(context(DB, "doctor"));
    assert.equal(inactive.status, 403);
    DB.sqlite.prepare("UPDATE clinic_staff SET active=1, role='staff' WHERE email='doctor@example.test'").run();
    const mismatch = await listPatients(context(DB, "doctor"));
    assert.equal(mismatch.status, 403);
    DB.sqlite.prepare("UPDATE clinic_staff SET role='doctor' WHERE email='doctor@example.test'").run();
    DB.sqlite.prepare("INSERT INTO clinic_staff (clinic_id,email,role,active,created_at,updated_at) VALUES ('clinic-b','admin@example.test','admin',1,'x','x')").run();
    const ambiguous = await listPatients(context(DB, "admin"));
    assert.equal(ambiguous.status, 403);
    noStore(ambiguous);
  } finally { DB.close(); }
});

test("all roles can register demographic patients; IDs are server UUIDs and retries are idempotent", async () => {
  const DB = setup();
  try {
    for (const role of ["admin", "doctor", "staff"]) {
      const idempotencyKey = key();
      const body = { name: `Patient ${role}`, phone: "(987) 654-321" + ["admin","doctor","staff"].indexOf(role), age: 29, ...(role==="staff" ? {} : {address:"Private address"}) };
      const first = await createPatientRoute(DB, role, body, idempotencyKey);
      assert.equal(first.status, 201);
      noStore(first);
      const patient = (await first.json()).patient;
      assert.match(patient.patientId, /^[0-9a-f-]{36}$/i);
      assert.notEqual(patient.patientId, body.phone);
      const retry = await createPatientRoute(DB, role, body, idempotencyKey);
      assert.equal(retry.status, 200);
      assert.equal((await retry.json()).patient.patientId, patient.patientId);
      const conflict = await createPatientRoute(DB, role, { ...body, name: "Different Patient" }, idempotencyKey);
      assert.equal(conflict.status, 409);
      const bad = await createPatientRoute(DB, role, { name: "Bad", diagnosis: "not demographics" });
      assert.equal(bad.status, 400);
    }
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM patients").get().count, 3);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM audit_events WHERE action='patient.created'").get().count, 3);
  } finally { DB.close(); }
});

test("patient search, pagination, limited staff fields, clinic isolation, and audited demographic updates", async () => {
  const DB = setup();
  try {
    const p1 = await addPatient(DB, "admin", { name: "Asha Rao", phone: "+91 98765 43210", address: "Secret address" });
    await addPatient(DB, "admin", { name: "Maya Das", phone: "9123456789" });
    await addPatient(DB, "admin", { name: "Asha Sen", phone: "9000000000" });
    const byName = await listPatients(context(DB, "admin", { path: "/api/patients?search=Asha&page=1&pageSize=1" }));
    const byNameBody = await byName.json();
    assert.equal(byNameBody.total, 2);
    assert.equal(byNameBody.patients.length, 1);
    assert.equal(byNameBody.page, 1);
    const byPhone = await listPatients(context(DB, "admin", { path: "/api/patients?search=9876543210" }));
    assert.equal((await byPhone.json()).patients[0].patientId, p1.patientId);
    const byId = await listPatients(context(DB, "admin", { path: `/api/patients?search=${p1.patientId}` }));
    assert.equal((await byId.json()).total, 1);
    const ignoredClinic = await listPatients(context(DB, "admin", { path: "/api/patients?clinicId=clinic-b" }));
    assert.equal((await ignoredClinic.json()).total, 3);
    const staffList = await listPatients(context(DB, "staff"));
    assert.equal("address" in (await staffList.json()).patients[0], false);
    const other = "other@example.test";
    DB.sqlite.prepare("INSERT INTO staff_members (email,full_name,role,active) VALUES (?, 'Other Clinic Staff','staff',1)").run(other);
    DB.sqlite.prepare("INSERT INTO clinic_staff (clinic_id,email,role,active,created_at,updated_at) VALUES ('clinic-b',?,'staff',1,'x','x')").run(other);
    const clinicBPatient = patientUuid(888);
    DB.sqlite.prepare(`INSERT INTO patients (patient_id,clinic_id,name,created_by_email,updated_by_email,created_at,updated_at)
      VALUES (?,'clinic-b','Other clinic patient',? ,?,'x','x')`).run(clinicBPatient, other, other);
    const crossClinic = await getPatient(detailContext(DB, clinicBPatient, "admin"));
    assert.equal(crossClinic.status, 404);
    const updated = await patchPatient(detailContext(DB, p1.patientId, "staff", { method: "PATCH", body: { name: "Updated name" } }));
    assert.equal(updated.status, 200);
    const hiddenAddress = await patchPatient(detailContext(DB, p1.patientId, "staff", { method: "PATCH", body: { address: "Not visible to staff" } }));
    assert.equal(hiddenAddress.status, 400);
    const forbiddenClinical = await patchPatient(detailContext(DB, p1.patientId, "staff", { method: "PATCH", body: { diagnosis: "forbidden" } }));
    assert.equal(forbiddenClinical.status, 400);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM audit_events WHERE action='patient.updated'").get().count, 1);
  } finally { DB.close(); }
});

test("assessment records are admin/doctor only, append-only, clinic-scoped and audited", async () => {
  const DB = setup();
  try {
    const patient = await addPatient(DB);
    const forbidden = await createAssessment(context(DB, "staff", { path: `/api/patients/${patient.patientId}/assessments`, params: { id: patient.patientId }, method: "POST", body: { diagnosis: "Should fail" } }));
    assert.equal(forbidden.status, 403);
    const input = { chiefComplaint: "Shoulder pain", medicalHistory: "Prior injury", diagnosis: "Tendon irritation", assessment: "Limited range" };
    const first = await createAssessment(context(DB, "doctor", { path: `/api/patients/${patient.patientId}/assessments`, params: { id: patient.patientId }, method: "POST", body: input }));
    const second = await createAssessment(context(DB, "doctor", { path: `/api/patients/${patient.patientId}/assessments`, params: { id: patient.patientId }, method: "POST", body: { diagnosis: "Updated diagnosis" } }));
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    const history = await listAssessments(context(DB, "admin", { path: `/api/patients/${patient.patientId}/assessments`, params: { id: patient.patientId } }));
    assert.equal((await history.json()).total, 2);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM audit_events WHERE action='assessment.created'").get().count, 2);
    const wrongPatient = await listAssessments(context(DB, "doctor", { path: `/api/patients/${patientUuid(999)}/assessments`, params: { id: patientUuid(999) } }));
    assert.equal(wrongPatient.status, 404);
  } finally { DB.close(); }
});

test("treatment-plan changes create immutable versions atomically and retain distinct treatments", async () => {
  const DB = setup();
  try {
    const patient = await addPatient(DB);
    const makePlan = (body) => createPlan(context(DB, "doctor", { path: `/api/patients/${patient.patientId}/treatment-plans`, params: { id: patient.patientId }, method: "POST", body }));
    const first = await makePlan({ setting: "Inclinic", rateMinor: 125000, treatments: ["TENS", "ROM"], notes: "Initial plan" });
    assert.equal(first.status, 201);
    const plan1 = (await first.json()).treatmentPlan;
    const second = await makePlan({ setting: "Inclinic", rateMinor: 150000, treatments: ["IFT"], notes: "Revised plan" });
    assert.equal(second.status, 201);
    const plan2 = (await second.json()).treatmentPlan;
    assert.equal(plan2.version, 2);
    assert.equal(plan2.planGroupId, plan1.planGroupId);
    const plans = await listPlans(context(DB, "doctor", { path: `/api/patients/${patient.patientId}/treatment-plans`, params: { id: patient.patientId } }));
    const history = (await plans.json()).treatmentPlans;
    assert.equal(history.length, 2);
    assert.equal(history.find((entry) => entry.version === 1).status, "superseded");
    assert.deepEqual(history.find((entry) => entry.version === 1).treatments, ["TENS", "ROM"]);
    assert.deepEqual(history.find((entry) => entry.version === 2).treatments, ["IFT"]);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM audit_events WHERE action LIKE 'treatment_plan.%'").get().count, 3);
    const invalid = await makePlan({ setting: "Home", rateMinor: -1, treatments: [] });
    assert.equal(invalid.status, 400);
    const staffView = await listPlans(context(DB, "staff", { path: `/api/patients/${patient.patientId}/treatment-plans`, params: { id: patient.patientId } }));
    assert.equal(staffView.status, 403);
  } finally { DB.close(); }
});

test("therapy sessions allow same-day entries and preserve actual treatments separately from plans", async () => {
  const DB = setup();
  try {
    const patient = await addPatient(DB);
    const makePlan = await createPlan(context(DB, "doctor", { path: `/api/patients/${patient.patientId}/treatment-plans`, params: { id: patient.patientId }, method: "POST", body: { setting: "Inclinic", rateMinor: 12000, treatments: ["TENS"] } }));
    const planId = (await makePlan.json()).treatmentPlan.planId;
    const path = `/api/patients/${patient.patientId}/sessions`;
    const post = (role, body) => createSession(context(DB, role, { path, params: { id: patient.patientId }, method: "POST", body }));
    const sessionBody = { sessionDate: "2026-12-15", setting: "Inclinic", attendance: "Completed", planId, feeMinor: 9000, painBefore: 7, painAfter: 3, durationMinutes: 45, treatments: ["Manual therapy"] };
    const first = await post("doctor", sessionBody);
    const second = await post("doctor", { ...sessionBody, treatments: ["Exercise therapy"] });
    assert.equal(first.status, 201);
    assert.equal(second.status, 201);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM therapy_sessions WHERE patient_id=? AND session_date='2026-12-15'").get(patient.patientId).count, 2);
    const history = await listSessions(context(DB, "doctor", { path, params: { id: patient.patientId } }));
    const sessions = (await history.json()).sessions;
    assert.deepEqual(sessions.map((entry) => entry.treatments).sort((a, b) => a[0].localeCompare(b[0])), [["Exercise therapy"], ["Manual therapy"]]);
    const invalid = await post("doctor", { ...sessionBody, painBefore: 11 });
    assert.equal(invalid.status, 400);
    const wrongPlan = await post("doctor", { ...sessionBody, planId: patientUuid(987) });
    assert.equal(wrongPlan.status, 400);
    const wrongSetting = await post("doctor", { ...sessionBody, setting: "HomeVisit" });
    assert.equal(wrongSetting.status, 400);
    const staffInvalid = await post("staff", { sessionDate: "2026-12-15", setting: "Inclinic", attendance: "Completed", notes: "Not allowed" });
    assert.equal(staffInvalid.status, 400);
    const staffCreated = await post("staff", { sessionDate: "2026-12-15", setting: "Inclinic", attendance: "Absent" });
    assert.equal(staffCreated.status, 201);
    const staffCreatedBody = await staffCreated.json();
    assert.equal("notes" in staffCreatedBody.session, false);
    const staffHistory = await listSessions(context(DB, "staff", { path, params: { id: patient.patientId } }));
    const staffHistoryItems = (await staffHistory.json()).sessions;
    const staffSession = staffHistoryItems.find((entry) => entry.sessionId === staffCreatedBody.session.sessionId);
    assert.equal("feeMinor" in staffSession, false);
    assert.equal("treatments" in staffSession, false);
    let staffSessionRow = DB.sqlite.prepare("SELECT session_id,plan_id,fee_minor FROM therapy_sessions WHERE session_id=?").get(staffCreatedBody.session.sessionId);
    assert.equal(staffSessionRow.plan_id, planId);
    assert.equal(staffSessionRow.fee_minor, 0);
    const markedPresent = await patchSession(context(DB, "staff", { path: `/api/sessions/${staffSessionRow.session_id}`, params: { id: staffSessionRow.session_id }, method: "PATCH", body: { attendance: "Completed", expectedUpdatedAt: staffSession.updatedAt } }));
    assert.equal(markedPresent.status, 200);
    staffSessionRow = DB.sqlite.prepare("SELECT session_id,plan_id,fee_minor FROM therapy_sessions WHERE session_id=?").get(staffCreatedBody.session.sessionId);
    assert.equal(staffSessionRow.fee_minor, 12000);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM session_treatments WHERE session_id=?").get(staffSessionRow.session_id).count, 0);
  } finally { DB.close(); }
});

test("a failed multi-statement plan transaction rolls back superseding and new history together", async () => {
  const DB = setup();
  try {
    const patient = await addPatient(DB);
    const path = `/api/patients/${patient.patientId}/treatment-plans`;
    const first = await createPlan(context(DB, "doctor", { path, params: { id: patient.patientId }, method: "POST", body: { setting: "Inclinic", rateMinor: 5000, treatments: ["TENS"] } }));
    const planId = (await first.json()).treatmentPlan.planId;
    const originalBatch = DB.batch.bind(DB);
    DB.batch = (statements) => originalBatch([...statements, DB.prepare("INSERT INTO missing_table VALUES (1)")]);
    const failure = await createPlan(context(DB, "doctor", { path, params: { id: patient.patientId }, method: "POST", body: { setting: "Inclinic", rateMinor: 6000, treatments: ["IFT"] } }));
    DB.batch = originalBatch;
    assert.equal(failure.status, 503);
    assert.equal(DB.sqlite.prepare("SELECT status FROM treatment_plans WHERE plan_id=?").get(planId).status, "active");
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM treatment_plans WHERE clinic_id='clinic-a' AND patient_id=?").get(patient.patientId).count, 1);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM audit_events WHERE action='treatment_plan.superseded'").get().count, 0);
  } finally { DB.close(); }
});

test("session updates enforce staff attendance-only access and optimistic concurrency", async () => {
  const DB = setup();
  try {
    const patient = await addPatient(DB);
    const path = `/api/patients/${patient.patientId}/sessions`;
    const created = await createSession(context(DB, "doctor", { path, params: { id: patient.patientId }, method: "POST", body: { sessionDate: "2026-12-15", setting: "HomeVisit", attendance: "Absent", treatments: ["Home exercise"] } }));
    const row = (await created.json()).session;
    const patchPath = `/api/sessions/${row.sessionId}`;
    const update = await patchSession(context(DB, "staff", { path: patchPath, params: { id: row.sessionId }, method: "PATCH", body: { attendance: "Completed", expectedUpdatedAt: row.updatedAt } }));
    assert.equal(update.status, 200);
    const updateBody = await update.json();
    assert.equal(updateBody.session.attendance, "Completed");
    const stale = await patchSession(context(DB, "doctor", { path: patchPath, params: { id: row.sessionId }, method: "PATCH", body: { notes: "corrected", expectedUpdatedAt: row.updatedAt } }));
    assert.equal(stale.status, 409);
    const staffClinical = await patchSession(context(DB, "staff", { path: patchPath, params: { id: row.sessionId }, method: "PATCH", body: { attendance: "Absent", notes: "forbidden", expectedUpdatedAt: updateBody.session.updatedAt } }));
    assert.equal(staffClinical.status, 400);
    const sessionList = await (await listSessions(context(DB, "doctor", { path, params: { id: patient.patientId } }))).json();
    const expectedUpdatedAt = sessionList.sessions[0].updatedAt;
    const corrected = await patchSession(context(DB, "doctor", { path: patchPath, params: { id: row.sessionId }, method: "PATCH", body: { notes: "Correction", treatments: ["Updated actual treatment"], expectedUpdatedAt } }));
    assert.equal(corrected.status, 200);
    assert.deepEqual((await corrected.json()).session.treatments, ["Updated actual treatment"]);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM audit_events WHERE action IN ('session.created','session.attendance_updated','session.corrected')").get().count, 3);
  } finally { DB.close(); }
});

test("patient archive is admin-only, soft, audited and leaves related history intact", async () => {
  const DB = setup();
  try {
    const patient = await addPatient(DB);
    const path = `/api/patients/${patient.patientId}/archive`;
    const forbidden = await archivePatient(context(DB, "doctor", { path, params: { id: patient.patientId }, method: "POST", body: {} }));
    assert.equal(forbidden.status, 403);
    const response = await archivePatient(context(DB, "admin", { path, params: { id: patient.patientId }, method: "POST", body: {} }));
    assert.equal(response.status, 200);
    noStore(response);
    assert.ok(DB.sqlite.prepare("SELECT archived_at FROM patients WHERE patient_id=?").get(patient.patientId).archived_at);
    assert.equal((await getPatient(detailContext(DB, patient.patientId))).status, 404);
    assert.equal((await (await listPatients(context(DB, "admin"))).json()).total, 0);
    assert.equal(DB.sqlite.prepare("SELECT count(*) AS count FROM audit_events WHERE action='patient.archived'").get().count, 1);
  } finally { DB.close(); }
});

test("writes reject CSRF origins, wrong content types, oversized JSON, and hide D1 errors", async () => {
  const DB = setup();
  try {
    const badOrigin = await createPatientApi(context(DB, "admin", { method: "POST", body: { name: "X" }, origin: "https://attacker.example", headers: { "Idempotency-Key": key() } }));
    assert.equal(badOrigin.status, 403);
    const wrongType = await createPatientApi(context(DB, "admin", { method: "POST", body: "{}", headers: { "Content-Type": "text/plain", "Idempotency-Key": key() } }));
    assert.equal(wrongType.status, 415);
    const oversized = await createPatientApi(context(DB, "admin", { method: "POST", body: { name: "x".repeat(33000) }, headers: { "Idempotency-Key": key() } }));
    assert.equal(oversized.status, 413);
    const broken = { prepare() { throw new Error("private SQL details"); } };
    const response = await listPatients(context(broken, "admin"));
    assert.equal(response.status, 503);
    const body = await response.text();
    assert.equal(body.includes("private SQL details"), false);
    noStore(response);
  } finally { DB.close(); }
});
