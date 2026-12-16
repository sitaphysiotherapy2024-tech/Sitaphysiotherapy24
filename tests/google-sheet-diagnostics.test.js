import test from "node:test";
import assert from "node:assert/strict";
import { SqliteD1 } from "./helpers/patient-d1.js";
import { syncStaffCache } from "../functions/_shared/staff-cache.js";
import { onRequestPost as requestOtp } from "../functions/api/auth/request.js";
import { FakeD1 } from "./helpers/fake-d1.js";

let moduleSerial = 0;
async function freshGoogleSheetModule() {
  moduleSerial += 1;
  return import(`../functions/_shared/google-sheet.js?test=${moduleSerial}`);
}

async function makePem() {
  const pair = await crypto.subtle.generateKey({
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  }, true, ["sign", "verify"]);
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  const base64 = Buffer.from(der).toString("base64");
  const lines = base64.match(/.{1,64}/g).join("\n");
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----`;
}

function environment(privateKey) {
  return {
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "diagnostic-test@project.iam.gserviceaccount.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: privateKey,
    GOOGLE_SHEET_ID: "staging-sheet-id-for-tests",
  };
}

function mockGoogleFetch(t, { tokenStatus = 200, sheetStatus = 200, sheetBody } = {}) {
  const calls = [];
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    if (String(url).includes("oauth2.googleapis.com/token")) {
      return Response.json(tokenStatus === 200
        ? { access_token: "access-token-sentinel", expires_in: 3600 }
        : { error: "invalid_grant", error_description: "private-key-sentinel" }, { status: tokenStatus });
    }
    if (sheetBody !== undefined) return Response.json(sheetBody, { status: sheetStatus });
    if (sheetStatus !== 200) return Response.json({ error: { message: "shared-secret-sentinel staff@example.test" } }, { status: sheetStatus });
    return Response.json({ values: [
      ["User_ID", "Full_Name", "Email", "Mobile", "Role", "Status", "Created_Date", "Updated_Date"],
      ["SIT001", "Test Administrator", "admin@example.test", "", "Admin", "Active", "2026-01-01", "2026-01-01"],
    ] });
  };
  t.after(() => { globalThis.fetch = oldFetch; });
  return calls;
}

function captureLogs(t) {
  const records = [];
  const oldInfo = console.info;
  console.info = (...args) => records.push(args.join(" "));
  t.after(() => { console.info = oldInfo; });
  return records;
}

async function lookupWithKey(t, privateKey) {
  mockGoogleFetch(t);
  const { findSheetUser } = await freshGoogleSheetModule();
  return findSheetUser(environment(privateKey), "ADMIN@example.test", { requestId: "cf-ray-test-123456" });
}

test("Google Sheets client accepts multiline and literal escaped-newline PKCS#8 PEM", async (t) => {
  const pem = await makePem();
  const multilineUser = await lookupWithKey(t, pem);
  assert.equal(multilineUser.role, "admin");
  assert.equal(multilineUser.status, "active");
  assert.equal(multilineUser.rowNumber, 2);

  const escaped = pem.replace(/\n/g, "\\n");
  const escapedUser = await lookupWithKey(t, escaped);
  assert.equal(escapedUser.email, "admin@example.test");
});

test("invalid PEM is rejected safely and logged only as a diagnostic category", async (t) => {
  const calls = mockGoogleFetch(t);
  const logs = captureLogs(t);
  const { listSheetUsers } = await freshGoogleSheetModule();
  await assert.rejects(listSheetUsers(environment("private-key-sentinel"), { requestId: "cf-ray-test-123456" }), /private key is invalid/);
  assert.equal(calls.length, 0, "invalid PEM is rejected before outbound requests");
  assert.match(logs.join("\n"), /GOOGLE_PRIVATE_KEY_INVALID/);
  assert.doesNotMatch(logs.join("\n"), /private-key-sentinel|access-token-sentinel|shared-secret-sentinel/);
});

test("PKCS#8 PEM with invalid DER is rejected during key import", async (t) => {
  const calls = mockGoogleFetch(t);
  const logs = captureLogs(t);
  const { listSheetUsers } = await freshGoogleSheetModule();
  const malformedDer = Buffer.from("not a PKCS#8 private key").toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${malformedDer}\n-----END PRIVATE KEY-----`;
  await assert.rejects(listSheetUsers(environment(pem), { requestId: "cf-ray-test-123456" }), /private key is invalid/);
  assert.equal(calls.length, 0);
  assert.match(logs.join("\n"), /GOOGLE_PRIVATE_KEY_INVALID/);
});

test("missing service-account credentials are categorized without exposing values", async (t) => {
  mockGoogleFetch(t);
  const logs = captureLogs(t);
  const { listSheetUsers } = await freshGoogleSheetModule();
  await assert.rejects(listSheetUsers({ GOOGLE_SHEET_ID: "staging-sheet-id-for-tests" }), /not configured/);
  assert.match(logs.join("\n"), /GOOGLE_CONFIG_MISSING/);
  assert.doesNotMatch(logs.join("\n"), /private-key-sentinel|access-token-sentinel|staff@example/);
});

test("Google OAuth failure records only its category and sanitized status", async (t) => {
  mockGoogleFetch(t, { tokenStatus: 401 });
  const logs = captureLogs(t);
  const { listSheetUsers } = await freshGoogleSheetModule();
  await assert.rejects(listSheetUsers(environment(await makePem()), { requestId: "cf-ray-test-123456" }), /token request failed/);
  assert.match(logs.join("\n"), /GOOGLE_TOKEN_REQUEST_FAILED/);
  assert.match(logs.join("\n"), /"status":401/);
  assert.doesNotMatch(logs.join("\n"), /private-key-sentinel|access-token-sentinel|shared-secret-sentinel/);
});

test("Sheets permission denial and missing worksheet receive distinct safe diagnostics", async (t) => {
  const pem = await makePem();
  for (const [status, category] of [[403, "GOOGLE_SHEET_ACCESS_DENIED"], [404, "GOOGLE_SHEET_NOT_FOUND"]]) {
    mockGoogleFetch(t, { sheetStatus: status });
    const logs = captureLogs(t);
    const { listSheetUsers } = await freshGoogleSheetModule();
    await assert.rejects(listSheetUsers(environment(pem), { requestId: "cf-ray-test-123456" }), /Sheets read failed/);
    assert.match(logs.join("\n"), new RegExp(category));
    assert.match(logs.join("\n"), new RegExp(`"status":${status}`));
    assert.doesNotMatch(logs.join("\n"), /shared-secret-sentinel|staff@example\.test/);
  }
});

test("Sheets diagnostics prefer specific allowlisted reasons and discard untrusted fields", async (t) => {
  const env = environment(await makePem());
  const logs = captureLogs(t);
  for (const [fields, expected] of [
    [{ details: [null, { reason: "SERVICE_DISABLED" }], status: "PERMISSION_DENIED" }, "SERVICE_DISABLED"],
    [{ details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] }, "ACCESS_TOKEN_SCOPE_INSUFFICIENT"],
    [{ errors: [{ reason: "accessNotConfigured" }] }, "accessNotConfigured"],
    [{ details: {}, status: "PERMISSION_DENIED" }, "PERMISSION_DENIED"],
    [{ details: [{ reason: "UNKNOWN_PRIVATE_VALUE" }], status: "private" }, undefined],
  ]) {
    mockGoogleFetch(t, { sheetStatus: 403, sheetBody: { error: { message: "private", ...fields } } });
    const { listSheetUsers } = await freshGoogleSheetModule();
    await assert.rejects(listSheetUsers(env, { requestId: "test-request" }), /Sheets read failed/);
    assert.deepEqual(JSON.parse(logs.pop()), {
      event: "clinic_auth_diagnostic", category: "GOOGLE_SHEET_ACCESS_DENIED",
      requestId: "test-request", status: 403, ...(expected ? { googleReason: expected } : {}),
    });
  }
});

test("Users worksheet header and row structure are validated without logging row values", async (t) => {
  const pem = await makePem();
  mockGoogleFetch(t, { sheetBody: { values: [["wrong-header", "private-row-sentinel"]] } });
  const logs = captureLogs(t);
  const { listSheetUsers } = await freshGoogleSheetModule();
  await assert.rejects(listSheetUsers(environment(pem), { requestId: "cf-ray-test-123456" }), /worksheet structure is invalid/);
  assert.match(logs.join("\n"), /GOOGLE_SHEET_INVALID_STRUCTURE/);
  assert.doesNotMatch(logs.join("\n"), /private-row-sentinel/);
});

test("an unregistered directory lookup emits only STAFF_NOT_ELIGIBLE", async (t) => {
  mockGoogleFetch(t);
  const logs = captureLogs(t);
  const { findSheetUser } = await freshGoogleSheetModule();
  const user = await findSheetUser(environment(await makePem()), "unknown@example.test", { requestId: "cf-ray-test-123456" });
  assert.equal(user, null);
  assert.match(logs.join("\n"), /STAFF_NOT_ELIGIBLE/);
  assert.doesNotMatch(logs.join("\n"), /unknown@example\.test|access-token-sentinel/);
});

test("staff cache sync logs success and failure without identity or database error details", async (t) => {
  const logs = captureLogs(t);
  const db = new SqliteD1();
  t.after(() => db.close());
  await syncStaffCache({ DB: db }, "admin@example.test", {
    fullName: "Private Name Sentinel", role: "admin", status: "active", createdDate: "2026-01-01",
  }, 1_800_000_000, { requestId: "cf-ray-test-123456" });
  assert.match(logs.join("\n"), /STAFF_CACHE_SYNC_SUCCESS/);
  assert.doesNotMatch(logs.join("\n"), /admin@example\.test|Private Name Sentinel/);

  const brokenDb = { prepare() { return { bind() { return this; }, async first() { throw new Error("private-db-error-sentinel"); } }; } };
  await assert.rejects(syncStaffCache({ DB: brokenDb }, "admin@example.test", null, 1_800_000_000, { requestId: "cf-ray-test-123456" }), /synchronization failed/);
  assert.match(logs.join("\n"), /STAFF_CACHE_SYNC_FAILED/);
  assert.doesNotMatch(logs.join("\n"), /private-db-error-sentinel|admin@example\.test/);
});

test("OTP public response remains generic while diagnostics omit email, OTP, token and secrets", async (t) => {
  const logs = captureLogs(t);
  const email = "admin@example.test";
  const otp = "654321";
  const db = new FakeD1();
  const request = new Request("https://clinic.example/api/auth/request", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://clinic.example", "CF-Connecting-IP": "203.0.113.10", "CF-Ray": "cf-ray-test-123456" },
    body: JSON.stringify({ email }),
  });
  const response = await requestOtp({ request, env: {
    DB: db, OTP_SECRET: "otp-secret-sentinel", SESSION_SECRET: "session-secret-sentinel",
    GOOGLE_APPS_SCRIPT_URL: "https://script.google.com/macros/s/staging/exec", CLINIC_SHARED_SECRET: "shared-secret-sentinel",
  } }, {
    now: 1_800_000_000,
    minimumResponseMs: 0,
    findSheetUser: async () => ({ email, fullName: "Private Name Sentinel", role: "admin", status: "active" }),
    generateOtp: () => otp,
    sendOtpEmail: async () => true,
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    message: "If this address is registered and active, a sign-in code may arrive shortly. You can try again after one minute.",
  });
  const output = logs.join("\n");
  assert.match(output, /OTP_CHALLENGE_CREATED/);
  assert.match(output, /OTP_DELIVERY_SUCCESS/);
  for (const sensitive of [email, otp, "otp-secret-sentinel", "session-secret-sentinel", "shared-secret-sentinel", "Private Name Sentinel"]) {
    assert.equal(output.includes(sensitive), false, `diagnostic logs must not include ${sensitive}`);
  }
  assert.equal(db.challenges.get(email).status, "pending");
});
