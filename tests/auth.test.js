import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost as requestOtp } from "../functions/api/auth/request.js";
import { onRequestPost as verifyOtp } from "../functions/api/auth/verify.js";
import { onRequest as protect } from "../functions/_middleware.js";
import { onRequestGet as listStaff, onRequestPost as addStaff, onRequestDelete as deactivateStaff } from "../functions/api/staff.js";
import { onRequestGet as getMe } from "../functions/api/me.js";
import { sendOtpEmail } from "../functions/_shared/apps-script.js";
import { generateOtp } from "../functions/_shared/otp.js";
import { hmac } from "../functions/_shared/auth.js";
import { syncStaffCache } from "../functions/_shared/staff-cache.js";
import { FakeD1 } from "./helpers/fake-d1.js";

const NOW = 1_700_000_200;
const OTP = "123456";
const email = "staff@example.com";
const envFor = (DB) => ({ DB, OTP_SECRET: "test-otp-secret", SESSION_SECRET: "test-session-secret", GOOGLE_APPS_SCRIPT_URL: "https://script.google.com/macros/s/test-deployment/exec", CLINIC_SHARED_SECRET: "test-shared-secret" });
const userFor = (role = "staff", address = email) => ({ userId: "SIT001", email: address, fullName: "Clinic Staff", role, status: "active", createdDate: "2026-01-01" });
const post = (path, body, ip = "203.0.113.10") => new Request(`https://clinic.example${path}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://clinic.example", "CF-Connecting-IP": ip }, body: JSON.stringify(body) });
async function issueCode(DB, role = "staff", dependencies = {}) {
  const context = { request: post("/api/auth/request", { email }), env: envFor(DB) };
  const response = await requestOtp(context, {
    now: NOW,
    minimumResponseMs: 0,
    generateOtp: () => OTP,
    findSheetUser: async () => userFor(role),
    sendOtpEmail: async () => true,
    ...dependencies,
  });
  return response;
}

async function verifyCode(DB, code = OTP, now = NOW, dependencies = {}) {
  const context = { request: post("/api/auth/verify", { email, code }), env: envFor(DB) };
  return verifyOtp(context, { now, findSheetUser: async () => userFor("staff"), ...dependencies });
}

test("OTP generation returns six digits and rejects biased out-of-range samples", () => {
  const samples = [0xffffffff, 4_293_999_999];
  let reads = 0;
  const fakeCrypto = { getRandomValues(values) { values[0] = samples[reads++]; return values; } };
  assert.equal(generateOtp(fakeCrypto), "999999");
  assert.equal(reads, 2);
});

test("Apps Script delivery sends the secret and OTP only in the server-side HTTPS request", async () => {
  let captured;
  await sendOtpEmail(envFor(new FakeD1()), { to: email, otp: OTP }, async (url, init) => {
    captured = { url: String(url), init };
    return Response.json({ success: true });
  });
  assert.match(captured.url, /^https:\/\/script\.google\.com\//);
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.redirect, "manual");
  assert.deepEqual(JSON.parse(captured.init.body), { secret: "test-shared-secret", to: email, otp: OTP });
  assert.equal(captured.init.signal.aborted, false);
});

test("Apps Script 302 redirects are followed without forwarding the shared secret", async () => {
  const calls = [];
  await sendOtpEmail(envFor(new FakeD1()), { to: email, otp: OTP }, async (url, init) => {
    calls.push({ url: String(url), init });
    if (calls.length === 1) return new Response(null, { status: 302, headers: { Location: "https://script.googleusercontent.com/macros/echo?key=test" } });
    return Response.json({ ok: true });
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].init.method, "GET");
  assert.equal(calls[1].init.body, undefined);
});

test("Apps Script rejects unsafe redirects, invalid JSON, negative delivery, and network failure", async () => {
  const env = envFor(new FakeD1());
  await assert.rejects(sendOtpEmail(env, { to: email, otp: OTP }, async () => new Response(null, { status: 302, headers: { Location: "https://attacker.example/steal" } })), /untrusted host/);
  await assert.rejects(sendOtpEmail(env, { to: email, otp: OTP }, async () => new Response("not json", { status: 200 })), /valid JSON/);
  await assert.rejects(sendOtpEmail(env, { to: email, otp: OTP }, async () => Response.json({ success: false })), /confirm email delivery/);
  await assert.rejects(sendOtpEmail(env, { to: email, otp: OTP }, async () => Response.json({ ok: true, success: false })), /confirm email delivery/);
  await assert.rejects(sendOtpEmail(env, { to: email, otp: OTP }, async () => { throw new Error("network failure"); }), /network failure/);
});

test("active admin, doctor, and staff can request and verify an OTP", async () => {
  for (const role of ["admin", "doctor", "staff"]) {
    const DB = new FakeD1();
    let delivered = 0;
    const sent = await issueCode(DB, role, { sendOtpEmail: async (_env, message) => { delivered++; assert.deepEqual(message, { to: email, otp: OTP }); } });
    assert.equal(sent.status, 200);
    assert.equal(delivered, 1);
    const challenge = DB.challenges.get(email);
    assert.equal(challenge.status, "pending");
    assert.equal(challenge.expires_at, NOW + 600);
    assert.notEqual(challenge.code_hash, OTP);
    assert.equal(JSON.stringify(challenge).includes(OTP), false);

    const result = await verifyCode(DB);
    assert.equal(result.status, 200);
    assert.equal((await result.json()).redirect, "/clinic/");
    const setCookie = result.headers.get("Set-Cookie");
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.match(setCookie, /SameSite=Strict/);
    assert.equal(DB.challenges.get(email).status, "consumed");
    assert.equal(DB.sessions.size, 1);
    const [tokenHash, session] = [...DB.sessions.entries()][0];
    assert.notEqual(tokenHash, setCookie.match(/sita_staff_session=([^;]+)/)[1]);
    assert.equal(session.expires_at, NOW + 28800);
  }
});

test("unknown addresses, Sheets failures, and Apps Script delivery failures have the same public request response", async () => {
  const unknownDb = new FakeD1();
  const unknown = await requestOtp({ request: post("/api/auth/request", { email }), env: envFor(unknownDb) }, {
    now: NOW, minimumResponseMs: 0, findSheetUser: async () => null, generateOtp: () => OTP, sendOtpEmail: async () => assert.fail("must not send"),
  });

  const sheetFailure = await requestOtp({ request: post("/api/auth/request", { email }), env: envFor(new FakeD1()) }, {
    now: NOW, minimumResponseMs: 0, findSheetUser: async () => { throw new Error("Sheets unavailable"); }, generateOtp: () => OTP, sendOtpEmail: async () => true,
  });

  const failedDb = new FakeD1();
  const mailFailure = await requestOtp({ request: post("/api/auth/request", { email }), env: envFor(failedDb) }, {
    now: NOW, minimumResponseMs: 0, findSheetUser: async () => userFor(), generateOtp: () => OTP, sendOtpEmail: async () => { throw new Error("Apps Script unavailable"); },
  });

  for (const response of [unknown, sheetFailure, mailFailure]) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, message: "If this address is registered and active, a sign-in code may arrive shortly. You can try again after one minute." });
  }
  assert.equal(failedDb.challenges.get(email).status, "failed_delivery");
});

test("OTP request throttling is atomic and occurs before the Sheets lookup", async () => {
  const DB = new FakeD1();
  let lookups = 0;
  const dependencies = { now: NOW, generateOtp: () => OTP, findSheetUser: async () => { lookups++; return userFor(); }, sendOtpEmail: async () => true };
  const invoke = (now) => requestOtp({ request: post("/api/auth/request", { email }), env: envFor(DB) }, { ...dependencies, now });
  await Promise.all([invoke(NOW), invoke(NOW)]);
  assert.equal(lookups, 1);
  assert.equal(DB.emailRequestLimits.size, 1);
  assert.equal(DB.authRequestLimits.get("global:global").count, 2, "both incoming requests consume the global/IP abuse budget even though only one reaches Sheets");
  assert.equal([...DB.authRequestLimits.values()].find((row) => row.windowStart === Math.floor(NOW / 60) * 60).count, 2);

  await invoke(NOW + 60);
  assert.equal(lookups, 2);
});

test("per-IP and global OTP limits are atomic and stop Sheets lookups", async () => {
  const perIpDb = new FakeD1();
  let lookups = 0;
  const invoke = (emailValue, ip, index) => requestOtp({
    request: post("/api/auth/request", { email: emailValue }, ip), env: envFor(perIpDb),
  }, { now: NOW + index, minimumResponseMs: 0, findSheetUser: async () => { lookups++; return userFor(); }, sendOtpEmail: async () => true, generateOtp: () => OTP });
  for (let index = 0; index < 6; index++) await invoke(`person${index}@example.test`, "203.0.113.11", index);
  assert.equal(lookups, 5);
  const ipCounter = [...perIpDb.authRequestLimits.entries()].find(([key]) => key.startsWith("ip:"))[1];
  assert.equal(ipCounter.count, 5);

  const globalDb = new FakeD1();
  lookups = 0;
  const globalInvoke = (index) => requestOtp({
    request: post("/api/auth/request", { email: `global${index}@example.test` }, `198.51.100.${index + 1}`), env: envFor(globalDb),
  }, { now: NOW + index, minimumResponseMs: 0, findSheetUser: async () => { lookups++; return userFor(); }, sendOtpEmail: async () => true, generateOtp: () => OTP });
  for (let index = 0; index < 11; index++) await globalInvoke(index);
  assert.equal(lookups, 10);
  assert.equal(globalDb.authRequestLimits.get("global:global").count, 10);
});

test("registered, unregistered, inactive, and delivery-failure responses use the same minimum timing", async () => {
  const responseTimes = [];
  for (const scenario of ["active", "unknown", "inactive", "delivery-failure"]) {
    let elapsed = 0;
    const DB = new FakeD1();
    const result = await requestOtp({ request: post("/api/auth/request", { email: `${scenario}@example.test` }), env: envFor(DB) }, {
      now: NOW,
      minimumResponseMs: 600,
      monotonicNow: () => elapsed,
      sleep: async (value) => { elapsed += value; },
      findSheetUser: async () => scenario === "unknown" ? null : scenario === "inactive" ? { ...userFor(), status: "inactive" } : userFor(),
      sendOtpEmail: async () => { if (scenario === "delivery-failure") throw new Error("not delivered"); },
      generateOtp: () => OTP,
    });
    responseTimes.push(elapsed);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { ok: true, message: "If this address is registered and active, a sign-in code may arrive shortly. You can try again after one minute." });
  }
  assert.deepEqual(responseTimes, [600, 600, 600, 600]);
});

test("failed OTP attempts expire the challenge after five tries", async () => {
  const DB = new FakeD1();
  await issueCode(DB);
  for (let index = 0; index < 5; index++) assert.equal((await verifyCode(DB, "000000")).status, 401);
  assert.equal(DB.challenges.get(email).attempts, 5);
  assert.equal(DB.challenges.get(email).status, "expired");
  assert.equal((await verifyCode(DB)).status, 401);
  assert.equal(DB.sessions.size, 0);
});

test("expired OTPs are marked expired and cannot create sessions", async () => {
  const DB = new FakeD1();
  await issueCode(DB);
  assert.equal((await verifyCode(DB, OTP, NOW + 601)).status, 401);
  assert.equal(DB.challenges.get(email).status, "expired");
  assert.equal(DB.sessions.size, 0);
});

test("failed delivery cannot be verified", async () => {
  const DB = new FakeD1();
  await issueCode(DB, "staff", { sendOtpEmail: async () => { throw new Error("delivery failed"); } });
  assert.equal(DB.challenges.get(email).status, "failed_delivery");
  assert.equal((await verifyCode(DB)).status, 401);
  assert.equal(DB.sessions.size, 0);
});

test("duplicate concurrent OTP verification consumes one challenge and creates one session", async () => {
  const DB = new FakeD1();
  await issueCode(DB);
  const results = await Promise.all([verifyCode(DB), verifyCode(DB)]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 401]);
  assert.equal(DB.challenges.get(email).status, "consumed");
  assert.equal(DB.sessions.size, 1);
});

test("a valid cookie authorizes the clinic API and protected responses are not cached", async () => {
  const DB = new FakeD1();
  await issueCode(DB);
  const result = await verifyCode(DB);
  const token = result.headers.get("Set-Cookie").match(/sita_staff_session=([^;]+)/)[1];
  const hash = await hmac(token, "test-session-secret");
  const context = { request: new Request("https://clinic.example/api/me", { headers: { Cookie: `sita_staff_session=${token}` } }), env: envFor(DB), data: {}, next: async () => Response.json({ ok: true }) };
  DB.staff.get(email).last_synced_at = NOW;
  const protectedResponse = await protect(context, { now: NOW });
  assert.equal(protectedResponse.status, 200);
  assert.equal(protectedResponse.headers.get("Cache-Control"), "no-store");
  assert.equal(context.data.staff.role, "staff");
  assert.equal(DB.sessions.has(hash), true);
});

test("/api/me responses explicitly disable caching", async () => {
  const result = await getMe({ data: { staff: { email, full_name: "Clinic Staff", role: "doctor" } } });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("Cache-Control"), "no-store");
});

test("expired sessions and unauthorized API or clinic requests are rejected", async () => {
  const DB = new FakeD1();
  DB.staff.set(email, { email, full_name: "Clinic Staff", role: "staff", active: 1, last_synced_at: NOW, sync_lease_until: 0 });
  DB.sessions.set("expired-token-hash", { token_hash: "expired-token-hash", email, expires_at: NOW - 1 });
  const expiredToken = "x".repeat(43);
  const expiredHash = await hmac(expiredToken, "test-session-secret");
  DB.sessions.set(expiredHash, { token_hash: expiredHash, email, expires_at: NOW - 1 });
  const api = await protect({ request: new Request("https://clinic.example/api/me", { headers: { Cookie: `sita_staff_session=${expiredToken}` } }), env: envFor(DB), data: {}, next: async () => new Response("unexpected") }, { now: NOW });
  assert.equal(api.status, 401);
  const anonymousApi = await protect({ request: new Request("https://clinic.example/api/me"), env: envFor(DB), data: {}, next: async () => new Response("unexpected") }, { now: NOW });
  assert.equal(anonymousApi.status, 401);
  const tampered = await protect({ request: new Request("https://clinic.example/api/me", { headers: { Cookie: `sita_staff_session=${"z".repeat(43)}` } }), env: envFor(DB), data: {}, next: async () => new Response("unexpected") }, { now: NOW });
  assert.equal(tampered.status, 401);
  const anonymousClinic = await protect({ request: new Request("https://clinic.example/clinic/"), env: envFor(DB), data: {}, next: async () => new Response("unexpected") }, { now: NOW });
  assert.equal(anonymousClinic.status, 302);
  assert.match(anonymousClinic.headers.get("Location"), /staff-login/);
});

test("stale cache sync rejects deactivated users and invalidates sessions after a role change", async () => {
  for (const currentUser of [null, userFor("staff")]) {
    const DB = new FakeD1();
    const cachedRole = currentUser ? "admin" : "doctor";
    DB.staff.set(email, { email, full_name: "Clinic Staff", role: cachedRole, active: 1, created_at: "2026-01-01", updated_at: "2026-01-01", last_synced_at: NOW - 301, sync_lease_until: 0 });
    DB.sessions.set("test-hash", { token_hash: "test-hash", email, expires_at: NOW + 1000 });
    const token = "t".repeat(43);
    const hash = await hmac(token, "test-session-secret");
    DB.sessions.set(hash, { token_hash: hash, email, expires_at: NOW + 1000 });
    const context = { request: new Request("https://clinic.example/api/me", { headers: { Cookie: `sita_staff_session=${token}` } }), env: envFor(DB), data: {}, next: async () => new Response("unexpected") };
    const response = await protect(context, { now: NOW, findSheetUser: async () => currentUser });
    assert.equal(response.status, 401);
    assert.equal(DB.sessions.has(hash), false);
    if (!currentUser) assert.equal(DB.staff.get(email).active, 0);
    else assert.equal(DB.staff.get(email).role, "staff");
  }
});

test("cache synchronization tolerates brief Sheets outages and fails closed after ten minutes", async () => {
  for (const age of [301, 601]) {
    const DB = new FakeD1();
    DB.staff.set(email, { email, full_name: "Clinic Staff", role: "staff", active: 1, created_at: "2026-01-01", updated_at: "2026-01-01", last_synced_at: NOW - age, sync_lease_until: 0 });
    const token = "s".repeat(43);
    const hash = await hmac(token, "test-session-secret");
    DB.sessions.set(hash, { token_hash: hash, email, expires_at: NOW + 1000 });
    const context = { request: new Request("https://clinic.example/api/me", { headers: { Cookie: `sita_staff_session=${token}` } }), env: envFor(DB), data: {}, next: async () => Response.json({ ok: true }) };
    const response = await protect(context, { now: NOW, findSheetUser: async () => { throw new Error("Sheets unavailable"); } });
    assert.equal(response.status, age > 600 ? 401 : 200);
  }
});

test("staff administration is enforced by backend role checks", async () => {
  const DB = new FakeD1();
  DB.staff.set(email, { email, full_name: "Clinic Staff", role: "doctor", active: 1, last_synced_at: NOW });
  DB.memberships.set(email, { email, clinic_id: "clinic-a", role: "doctor", active: 1 });
  const response = await listStaff({ data: { staff: { email, role: "doctor" } }, env: envFor(DB) });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, "You do not have permission to perform this action.");
});

test("admin can add a staff member and deactivate them", async () => {
  const DB = new FakeD1();
  DB.staff.set("admin@example.com", { email: "admin@example.com", full_name: "Admin", role: "admin", active: 1, last_synced_at: NOW });
  DB.memberships.set("admin@example.com", { email: "admin@example.com", clinic_id: "clinic-a", role: "admin", active: 1 });
  const directory = [];
  const adminContext = (path, body) => ({
    request: new Request(`https://clinic.example${path}`, { method: body ? "POST" : "DELETE", headers: body ? { "Content-Type": "application/json", Origin: "https://clinic.example" } : { Origin: "https://clinic.example" }, body: body ? JSON.stringify(body) : undefined }),
    env: envFor(DB),
    data: { staff: { email: "admin@example.com", role: "admin" } },
  });
  const dependencies = {
    listSheetUsers: async () => [...directory],
    upsertSheetUser: async (_env, user) => {
      const saved = userFor(user.role, user.email);
      saved.fullName = user.fullName;
      saved.mobile = user.mobile;
      saved.status = user.status.toLowerCase();
      const found = directory.findIndex((entry) => entry.email === user.email);
      if (found >= 0) directory[found] = saved; else directory.push(saved);
      return saved;
    },
  };
  const addResponse = await addStaff(adminContext("/api/staff", { email: "new@example.com", fullName: "New Clinician", role: "doctor", mobile: "9876543210" }), dependencies);
  assert.equal(addResponse.status, 201);
  assert.equal(DB.staff.get("new@example.com").role, "doctor");
  assert.equal(DB.memberships.has("new@example.com"), false, "registration must not grant clinic membership");
  DB.sessions.set("new-session", { token_hash: "new-session", email: "new@example.com", expires_at: NOW + 500 });

  const deleteResponse = await deactivateStaff(adminContext("/api/staff?email=new%40example.com"), dependencies);
  assert.equal(deleteResponse.status, 200);
  assert.equal(directory[0].status, "inactive");
  assert.equal(DB.staff.get("new@example.com").active, 0);
  assert.equal(DB.overrides.get("new@example.com").forced_inactive, 1);
  assert.equal(DB.sessions.size, 0);
  const staleSync = await syncStaffCache(envFor(DB), "new@example.com", userFor("doctor", "new@example.com"), NOW + 1);
  assert.equal(staleSync.active, false);
  assert.equal(DB.staff.get("new@example.com").active, 0);
  assert.ok(DB.staffAudit.some((entry) => entry.action === "deactivation_requested"));
});

test("staff deactivation removes its D1 sessions and marks the cache inactive", async () => {
  const DB = new FakeD1();
  DB.staff.set(email, { email, full_name: "Clinic Staff", role: "staff", active: 1, created_at: "2026-01-01", updated_at: "2026-01-01", last_synced_at: NOW, sync_lease_until: 0 });
  DB.sessions.set("some-session", { token_hash: "some-session", email, expires_at: NOW + 1000 });
  await syncStaffCache(envFor(DB), email, null, NOW + 1);
  assert.equal(DB.staff.get(email).active, 0);
  assert.equal(DB.sessions.size, 0);
});
