import test from "node:test";
import assert from "node:assert/strict";
import { onRequestGet as dashboard } from "../functions/api/dashboard.js";
import { onRequestGet as clinicSessions } from "../functions/api/sessions.js";
import { onRequestGet as patients, onRequestPost as addPatient } from "../functions/api/patients.js";
import { onRequestPost as addPlan } from "../functions/api/patients/[id]/treatment-plans.js";
import { onRequestPost as addSession } from "../functions/api/patients/[id]/sessions.js";
import { SqliteD1, seedPatientD1 } from "./helpers/patient-d1.js";

let serial = 700;
const uuid = () => `00000000-0000-4000-8000-${String(serial++).padStart(12, "0")}`;
const base = "https://clinic.example";

function requestContext(DB, role, path, { method = "GET", body, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (body !== undefined && !requestHeaders.has("Content-Type")) requestHeaders.set("Content-Type", "application/json");
  if (body !== undefined) requestHeaders.set("Origin", base);
  return {
    request: new Request(`${base}${path}`, { method, headers: requestHeaders, body: body === undefined ? undefined : JSON.stringify(body) }),
    env: { DB },
    data: { staff: { email: `${role}@example.test`, role } },
    params: { id: path.split("/")[3] },
  };
}

async function seedPatient(DB) {
  const response = await addPatient(requestContext(DB, "admin", "/api/patients", {
    method: "POST", body: { name: "Report Patient", phone: "9876543210" }, headers: { "Idempotency-Key": uuid() },
  }));
  assert.equal(response.status, 201);
  return (await response.json()).patient;
}

test("dashboard aggregates patient, attendance and visit-charge totals without representing payments", async () => {
  const DB = new SqliteD1();
  seedPatientD1(DB);
  try {
    const patient = await seedPatient(DB);
    const planResponse = await addPlan(requestContext(DB, "doctor", `/api/patients/${patient.patientId}/treatment-plans`, {
      method: "POST", body: { setting: "Inclinic", rateMinor: 8000, treatments: ["TENS"] },
    }));
    assert.equal(planResponse.status, 201);
    for (const [attendance, feeMinor] of [["Completed", 8000], ["Completed", 8000], ["Absent", 0], ["Cancelled", 0]]) {
      const response = await addSession(requestContext(DB, "doctor", `/api/patients/${patient.patientId}/sessions`, {
        method: "POST", body: { sessionDate: "2026-12-15", setting: "Inclinic", attendance, feeMinor, treatments: [] },
      }));
      assert.equal(response.status, 201);
    }
    const adminResponse = await dashboard(requestContext(DB, "admin", "/api/dashboard"));
    const admin = await adminResponse.json();
    assert.equal(admin.totals.patients, 1);
    assert.equal(admin.totals.sessions, 4);
    assert.equal(admin.totals.completedSessions, 2);
    assert.equal(admin.totals.absentSessions, 1);
    assert.equal(admin.totals.cancelledSessions, 1);
    assert.equal(admin.totals.chargesMinor, 16000);
    assert.equal(admin.totals.chargesReceived, undefined);
    assert.equal(adminResponse.headers.get("Cache-Control"), "no-store");
    const staff = await (await dashboard(requestContext(DB, "staff", "/api/dashboard"))).json();
    assert.equal(staff.totals.chargesMinor, null);
    assert.equal(staff.recent.some((row) => Object.hasOwn(row, "clinicalNotes")), false);
    assert.equal(staff.performance.every((row) => row.chargesMinor === null), true);
  } finally { DB.close(); }
});

test("global session tracker is clinic-scoped, paginated, searchable, and limits staff fields", async () => {
  const DB = new SqliteD1();
  seedPatientD1(DB);
  try {
    const patient = await seedPatient(DB);
    await addPlan(requestContext(DB, "doctor", `/api/patients/${patient.patientId}/treatment-plans`, {
      method: "POST", body: { setting: "HomeVisit", rateMinor: 10500, treatments: ["Manual therapy"] },
    }));
    await addSession(requestContext(DB, "doctor", `/api/patients/${patient.patientId}/sessions`, {
      method: "POST", body: { sessionDate: "2026-12-14", setting: "HomeVisit", attendance: "Completed", feeMinor: 10500, notes: "clinical note", treatments: ["Actual session work"] },
    }));
    const response = await clinicSessions(requestContext(DB, "doctor", "/api/sessions?page=1&pageSize=1&setting=HomeVisit&search=Report"));
    const result = await response.json();
    assert.equal(result.total, 1);
    assert.equal(result.sessions.length, 1);
    assert.deepEqual(result.sessions[0].treatments, ["Actual session work"]);
    assert.equal(result.sessions[0].notes, "clinical note");
    const staffResponse = await clinicSessions(requestContext(DB, "staff", "/api/sessions"));
    const staffSession = (await staffResponse.json()).sessions[0];
    assert.equal("notes" in staffSession, false);
    assert.equal("feeMinor" in staffSession, false);
    assert.equal("treatments" in staffSession, false);
    const patientPage = await (await patients(requestContext(DB, "doctor", "/api/patients?page=1&pageSize=1"))).json();
    assert.deepEqual(patientPage.patients[0].activeSettings, ["HomeVisit"]);
    assert.equal(patientPage.patients[0].sessionSummary.completed, 1);
  } finally { DB.close(); }
});
