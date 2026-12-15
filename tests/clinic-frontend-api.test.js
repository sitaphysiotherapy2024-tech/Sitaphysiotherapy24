import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ClinicApiClient, ClinicApiError, minorToRupees, rupeesToMinor } from "../clinic/clinic-api.js";

function jsonResponse(value, status = 200) {
  return Response.json(value, { status });
}

test("same-origin patient requests include cookies, no-store caching, JSON and idempotency headers", async () => {
  const calls = [];
  const api = new ClinicApiClient({ fetchImpl: async (url, init) => { calls.push({ url, init }); return jsonResponse({ patient: { patientId: "generated-uuid" } }, 201); } });
  const key = "6fa4c4d2-64bd-41e7-8b7f-b8c24ea9aa2f";
  const result = await api.post("/api/patients", { name: "Patient", phone: "9876543210" }, { idempotencyKey: key });
  assert.equal(result.patient.patientId, "generated-uuid");
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.get("Content-Type"), "application/json");
  assert.equal(calls[0].init.headers.get("Idempotency-Key"), key);
  assert.deepEqual(JSON.parse(calls[0].init.body), { name: "Patient", phone: "9876543210" });
});

test("API client maps authorization, not-found, conflict, validation and server errors safely", async () => {
  const messages = new Map([[401, "expired"], [403, "denied"], [404, "missing"], [409, "conflict"], [422, "validation"], [500, "private server text"]]);
  for (const [status, message] of messages) {
    let unauthorized = 0;
    const api = new ClinicApiClient({ fetchImpl: async () => jsonResponse({ error: message }, status), onUnauthorized: () => unauthorized++ });
    await assert.rejects(api.get("/api/patients"), (error) => {
      assert.ok(error instanceof ClinicApiError);
      assert.equal(error.status, status);
      const expected = status === 401 ? "Your clinic session has expired. Please sign in again." : status === 500 ? "The clinic service had a problem. Your form data is still available; please try again." : message;
      assert.equal(error.message, expected);
      return true;
    });
    assert.equal(unauthorized, status === 401 ? 1 : 0);
  }
});

test("abort signals cancel requests and rate conversions use integer paise", async () => {
  const controller = new AbortController();
  const api = new ClinicApiClient({ fetchImpl: (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true })) });
  const pending = api.get("/api/patients", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (error) => error.name === "AbortError");
  assert.equal(rupeesToMinor("125.50"), 12550);
  assert.equal(minorToRupees(12550), 125.5);
  assert.throws(() => rupeesToMinor(-1), RangeError);
});

test("session cleanup can abort every in-flight API request", async () => {
  const api = new ClinicApiClient({ fetchImpl: (_url, init) => new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true })) });
  const pending = api.get("/api/patients");
  assert.equal(api.controllers.size, 1);
  api.abortAll();
  await assert.rejects(pending, (error) => error.name === "AbortError");
  assert.equal(api.controllers.size, 0);
});

test("frontend contract covers patient, assessment, plan, session, dashboard, archive and logout routes", () => {
  const source = readFileSync("clinic/clinic.js", "utf8");
  const client = readFileSync("clinic/clinic-api.js", "utf8");
  for (const route of [
    "/api/patients",
    "/treatment-plans",
    "/assessments",
    "/sessions",
    "/api/sessions",
    "/api/dashboard",
    "/archive",
  ]) assert.ok(source.includes(route), `frontend references ${route}`);
  assert.match(client, /\/api\/auth\/logout/);
  assert.match(source, /expectedUpdatedAt/);
  assert.match(source, /attendance: "Cancelled"|"Cancelled"/);
});

test("legacy data is only read by the explicit admin export and is never changed or used as a fallback", () => {
  const source = readFileSync("clinic/clinic.js", "utf8");
  assert.equal((source.match(/sitaPhysioClinic\.v1/g) || []).length, 1);
  assert.match(readFileSync("clinic/index.html", "utf8"), /Export legacy browser data \(migration only\)/);
  assert.match(source, /localStorage\.getItem\("sitaPhysioClinic\.v1"\)/);
  assert.doesNotMatch(source, /localStorage\.(?:setItem|removeItem)|sessionStorage/);
  assert.match(source, /if \(state\.role !== "admin"\) return/);
});
