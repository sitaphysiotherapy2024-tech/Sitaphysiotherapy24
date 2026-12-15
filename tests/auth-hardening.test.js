import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost as requestOtp } from "../functions/api/auth/request.js";
import { onRequestPost as manageMembership } from "../functions/api/staff/membership.js";
import { onRequestPost as addStaff, onRequestDelete as deactivateStaff } from "../functions/api/staff.js";
import { syncStaffCache } from "../functions/_shared/staff-cache.js";
import { SqliteD1, seedPatientD1 } from "./helpers/patient-d1.js";

const NOW = 1_800_000_000;
const OTP_ENV = (DB) => ({
  DB,
  OTP_SECRET: "unit-test-otp-secret",
  SESSION_SECRET: "unit-test-session-secret",
  GOOGLE_APPS_SCRIPT_URL: "https://script.google.com/macros/s/test/exec",
  CLINIC_SHARED_SECRET: "unit-test-apps-script-secret",
});
const activeUser = (email, role = "staff") => ({ email, fullName: "Test User", role, status: "active", createdDate: "2026-01-01" });
const request = (path, body, ip = "192.0.2.1") => new Request(`https://clinic.example${path}`, {
  method: "POST",
  headers: { "Content-Type": "application/json", Origin: "https://clinic.example", "CF-Connecting-IP": ip },
  body: JSON.stringify(body),
});

test("local D1 atomically enforces email, IP, and global request caps before Sheets or delivery", async () => {
  const DB = new SqliteD1();
  try {
    let lookups = 0;
    let deliveries = 0;
    const call = (email, ip, second) => requestOtp({ request: request("/api/auth/request", { email }, ip), env: OTP_ENV(DB) }, {
      now: NOW + second,
      minimumResponseMs: 0,
      findSheetUser: async (_env, address) => { lookups++; return activeUser(address); },
      sendOtpEmail: async () => { deliveries++; },
      generateOtp: () => "246810",
    });
    const duplicate = await Promise.all([
      call("same@example.test", "192.0.2.2", 0),
      call("same@example.test", "192.0.2.2", 0),
    ]);
    assert.deepEqual(duplicate.map((result) => result.status), [200, 200]);
    assert.equal(lookups, 1);
    assert.equal(deliveries, 1);

    const ipDb = new SqliteD1();
    try {
      let ipLookups = 0;
      for (let index = 0; index < 6; index++) await requestOtp({ request: request("/api/auth/request", { email: `ip${index}@example.test` }, "198.51.100.2"), env: OTP_ENV(ipDb) }, {
        now: NOW + index,
        minimumResponseMs: 0,
        findSheetUser: async (_env, address) => { ipLookups++; return activeUser(address); },
        sendOtpEmail: async () => {},
        generateOtp: () => "246810",
      });
      assert.equal(ipLookups, 5);
    } finally { ipDb.close(); }

    const globalDb = new SqliteD1();
    try {
      let globalLookups = 0;
      for (let index = 0; index < 11; index++) await requestOtp({ request: request("/api/auth/request", { email: `global${index}@example.test` }, `203.0.113.${index + 1}`), env: OTP_ENV(globalDb) }, {
        now: NOW + index,
        minimumResponseMs: 0,
        findSheetUser: async (_env, address) => { globalLookups++; return activeUser(address); },
        sendOtpEmail: async () => {},
        generateOtp: () => "246810",
      });
      assert.equal(globalLookups, 10);
      const counter = globalDb.sqlite.prepare("SELECT request_count FROM auth_request_limits WHERE scope = 'global'").get();
      assert.equal(counter.request_count, 10);
      assert.equal(globalDb.sqlite.prepare("SELECT COUNT(*) AS total FROM auth_request_limits WHERE subject_hash LIKE '%203.0.113.%'").get().total, 0, "raw client IPs are not stored");
    } finally { globalDb.close(); }
  } finally { DB.close(); }
});

test("uniform generic response timing is padded independently of account eligibility and email delivery", async () => {
  const observed = [];
  for (const status of ["active", "unknown", "inactive", "delivery-failure"]) {
    const DB = new SqliteD1();
    try {
      let elapsed = 0;
      const response = await requestOtp({ request: request("/api/auth/request", { email: `${status}@example.test` }), env: OTP_ENV(DB) }, {
        now: NOW,
        minimumResponseMs: 600,
        monotonicNow: () => elapsed,
        sleep: async (milliseconds) => { elapsed += milliseconds; },
        findSheetUser: async (_env, email) => status === "unknown" ? null : status === "inactive" ? { ...activeUser(email), status: "inactive" } : activeUser(email),
        sendOtpEmail: async () => { if (status === "delivery-failure") throw new Error("mail unavailable"); },
        generateOtp: () => "246810",
      });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true, message: "If this address is registered and active, a sign-in code may arrive shortly. You can try again after one minute." });
      observed.push(elapsed);
    } finally { DB.close(); }
  }
  assert.deepEqual(observed, [600, 600, 600, 600]);
});

test("Sheets role changes revoke sessions and disable stale clinic memberships", async () => {
  const DB = new SqliteD1();
  try {
    seedPatientD1(DB);
    DB.sqlite.prepare("INSERT INTO staff_sessions (token_hash,email,expires_at) VALUES ('live-doctor-session','doctor@example.test',?)").run(NOW + 3600);
    const result = await syncStaffCache(OTP_ENV(DB), "doctor@example.test", activeUser("doctor@example.test", "staff"), NOW, { source: "google_sheets" });
    assert.equal(result.roleChanged, true);
    const cached = DB.sqlite.prepare("SELECT role,active FROM staff_members WHERE email='doctor@example.test'").get();
    const membership = DB.sqlite.prepare("SELECT role,active FROM clinic_staff WHERE email='doctor@example.test'").get();
    assert.equal(cached.role, "staff");
    assert.equal(cached.active, 1);
    assert.equal(membership.role, "staff");
    assert.equal(membership.active, 0);
    assert.equal(DB.sqlite.prepare("SELECT COUNT(*) AS total FROM staff_sessions WHERE email='doctor@example.test'").get().total, 0);
    assert.equal(DB.sqlite.prepare("SELECT action FROM staff_access_audit_events WHERE email='doctor@example.test'").get().action, "role_changed");
  } finally { DB.close(); }
});

test("failed Sheets deactivation leaves a durable local deny override and explicit recovery keeps membership gated", async () => {
  const DB = new SqliteD1();
  try {
    seedPatientD1(DB);
    DB.sqlite.prepare("INSERT INTO staff_sessions (token_hash,email,expires_at) VALUES ('live-doctor-session','doctor@example.test',?)").run(NOW + 3600);
    const directory = [activeUser("doctor@example.test", "doctor")];
    const context = (method, body = undefined) => ({
      request: new Request("https://clinic.example/api/staff?email=doctor%40example.test", {
        method,
        headers: { Origin: "https://clinic.example", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }),
      env: OTP_ENV(DB),
      data: { staff: { email: "admin@example.test", role: "admin" } },
    });
    const failed = await deactivateStaff(context("DELETE"), {
      listSheetUsers: async () => directory,
      upsertSheetUser: async () => { throw new Error("Sheets unavailable"); },
    });
    assert.equal(failed.status, 503);
    assert.equal(DB.sqlite.prepare("SELECT active FROM staff_members WHERE email='doctor@example.test'").get().active, 0);
    assert.equal(DB.sqlite.prepare("SELECT active FROM clinic_staff WHERE email='doctor@example.test'").get().active, 0);
    assert.equal(DB.sqlite.prepare("SELECT COUNT(*) AS total FROM staff_sessions WHERE email='doctor@example.test'").get().total, 0);
    assert.equal(DB.sqlite.prepare("SELECT forced_inactive FROM staff_access_overrides WHERE email='doctor@example.test'").get().forced_inactive, 1);

    const stillBlocked = await syncStaffCache(OTP_ENV(DB), "doctor@example.test", directory[0], NOW + 1, { source: "google_sheets" });
    assert.equal(stillBlocked.active, false);
    assert.equal(DB.sqlite.prepare("SELECT active FROM staff_members WHERE email='doctor@example.test'").get().active, 0);

    const recovered = await addStaff(context("POST", { email: "doctor@example.test", fullName: "Test User", role: "doctor", mobile: "" }), {
      listSheetUsers: async () => directory,
      upsertSheetUser: async (_env, user) => {
        const updated = { ...user, status: "active" };
        directory[0] = updated;
        return updated;
      },
    });
    assert.equal(recovered.status, 201);
    assert.equal(DB.sqlite.prepare("SELECT COUNT(*) AS total FROM staff_access_overrides WHERE email='doctor@example.test'").get().total, 0);
    assert.equal(DB.sqlite.prepare("SELECT active FROM staff_members WHERE email='doctor@example.test'").get().active, 1);
    assert.equal(DB.sqlite.prepare("SELECT active FROM clinic_staff WHERE email='doctor@example.test'").get().active, 0, "reactivation does not silently restore clinic membership");
    assert.ok(DB.sqlite.prepare("SELECT COUNT(*) AS total FROM staff_access_audit_events WHERE email='doctor@example.test'").get().total >= 2);
  } finally { DB.close(); }
});

test("staff registration needs a separate admin clinic membership grant", async () => {
  const DB = new SqliteD1();
  try {
    seedPatientD1(DB);
    const target = activeUser("new-staff@example.test", "staff");
    const context = {
      request: request("/api/staff/membership", { email: target.email }),
      env: OTP_ENV(DB),
      data: { staff: { email: "admin@example.test", role: "admin" } },
    };
    const created = await syncStaffCache(OTP_ENV(DB), target.email, target, NOW);
    assert.equal(created.active, true);
    assert.equal(DB.sqlite.prepare("SELECT COUNT(*) AS total FROM clinic_staff WHERE email=?").get(target.email).total, 0);
    const granted = await manageMembership(context, { findSheetUser: async () => target });
    assert.equal(granted.status, 201);
    const membership = DB.sqlite.prepare("SELECT clinic_id,role,active FROM clinic_staff WHERE email=?").get(target.email);
    assert.equal(membership.clinic_id, "clinic-a");
    assert.equal(membership.role, "staff");
    assert.equal(membership.active, 1);
    assert.equal(DB.sqlite.prepare("SELECT COUNT(*) AS total FROM staff_access_audit_events WHERE email=? AND action='clinic_membership_granted'").get(target.email).total, 1);
  } finally { DB.close(); }
});
