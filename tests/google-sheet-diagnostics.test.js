import test from "node:test";
import assert from "node:assert/strict";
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
    return Response.json({ values: [["UUID"]] });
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

test("Google client accepts multiline and escaped PEM for the patient worksheet",async t=>{
  const key=await makePem();
  for (const pem of [key,key.replace(/\n/g,"\\n")]) {
    const calls=mockGoogleFetch(t);
    const {sheetRequest}=await freshGoogleSheetModule();
    const result=await sheetRequest(environment(pem),"Patients!A1");
    assert.deepEqual(result.values,[["UUID"]]);
    assert.equal(calls.length,2);
  }
});

test("invalid PEM is rejected safely and logged only as a diagnostic category", async (t) => {
  const calls = mockGoogleFetch(t);
  const logs = captureLogs(t);
  const { sheetRequest } = await freshGoogleSheetModule();
  await assert.rejects(sheetRequest(environment("private-key-sentinel"), "Patients!A1"), /private key is invalid/);
  assert.equal(calls.length, 0, "invalid PEM is rejected before outbound requests");
  assert.match(logs.join("\n"), /GOOGLE_PRIVATE_KEY_INVALID/);
  assert.doesNotMatch(logs.join("\n"), /private-key-sentinel|access-token-sentinel|shared-secret-sentinel/);
});

test("PKCS#8 PEM with invalid DER is rejected during key import", async (t) => {
  const calls = mockGoogleFetch(t);
  const logs = captureLogs(t);
  const { sheetRequest } = await freshGoogleSheetModule();
  const malformedDer = Buffer.from("not a PKCS#8 private key").toString("base64");
  const pem = `-----BEGIN PRIVATE KEY-----\n${malformedDer}\n-----END PRIVATE KEY-----`;
  await assert.rejects(sheetRequest(environment(pem), "Patients!A1"), /private key is invalid/);
  assert.equal(calls.length, 0);
  assert.match(logs.join("\n"), /GOOGLE_PRIVATE_KEY_INVALID/);
});

test("missing service-account credentials are categorized without exposing values", async (t) => {
  mockGoogleFetch(t);
  const logs = captureLogs(t);
  const { sheetRequest } = await freshGoogleSheetModule();
  await assert.rejects(sheetRequest({ GOOGLE_SHEET_ID: "staging-sheet-id-for-tests" }, "Patients!A1"), /not configured/);
  assert.match(logs.join("\n"), /GOOGLE_CONFIG_MISSING/);
  assert.doesNotMatch(logs.join("\n"), /private-key-sentinel|access-token-sentinel|staff@example/);
});

test("Google OAuth failure records only its category and sanitized status", async (t) => {
  mockGoogleFetch(t, { tokenStatus: 401 });
  const logs = captureLogs(t);
  const { sheetRequest } = await freshGoogleSheetModule();
  await assert.rejects(sheetRequest(environment(await makePem()), "Patients!A1"), /token request failed/);
  assert.match(logs.join("\n"), /GOOGLE_TOKEN_REQUEST_FAILED/);
  assert.match(logs.join("\n"), /"status":401/);
  assert.doesNotMatch(logs.join("\n"), /private-key-sentinel|access-token-sentinel|shared-secret-sentinel/);
});

test("Sheets permission denial and missing worksheet receive distinct safe diagnostics", async (t) => {
  const pem = await makePem();
  for (const [status, category] of [[403, "GOOGLE_SHEET_ACCESS_DENIED"], [404, "GOOGLE_SHEET_NOT_FOUND"]]) {
    mockGoogleFetch(t, { sheetStatus: status });
    const logs = captureLogs(t);
    const { sheetRequest } = await freshGoogleSheetModule();
    await assert.rejects(sheetRequest(environment(pem), "Patients!A1"), /Sheets read failed/);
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
    const { sheetRequest } = await freshGoogleSheetModule();
    await assert.rejects(sheetRequest(env, "Patients!A1", {}, "", { requestId:"test-request" }), /Sheets read failed/);
    assert.deepEqual(JSON.parse(logs.pop()), {
      event: "clinic_auth_diagnostic", category: "GOOGLE_SHEET_ACCESS_DENIED",
      requestId: "test-request", status: 403, ...(expected ? { googleReason: expected } : {}),
    });
  }
});
