import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validateStagingConfig } from "../scripts/validate-staging-config.js";

const parseConfig = (url) => JSON.parse(readFileSync(url, "utf8").replace(/^\uFEFF/, ""));
const staging = parseConfig(new URL("../wrangler.jsonc", import.meta.url));
const production = parseConfig(new URL("../wrangler.production.jsonc", import.meta.url));

test("staging config uses a separate project and rejects unresolved resource/config placeholders", () => {
  assert.deepEqual(validateStagingConfig(staging, production), [], "the configured, isolated staging resources should validate");

  const unresolved = structuredClone(staging);
  unresolved.vars.GOOGLE_SHEET_ID = "REPLACE_WITH_STAGING_SHEET_ID";
  unresolved.vars.GOOGLE_APPS_SCRIPT_URL = "https://replace-staging.invalid/exec";
  const errors = validateStagingConfig(unresolved, production);
  assert.ok(errors.some((message) => message.includes("GOOGLE_SHEET_ID")));
  assert.ok(errors.some((message) => message.includes("Apps Script URL")));
  assert.equal(errors.length, 2, "the approved staging D1 ID is accepted while unresolved Google values remain guarded");
  assert.equal(staging.name, "sitaphysio-stage");
  assert.equal(staging.d1_databases[0].database_name, "sita-clinic-staging-db");
  assert.equal(staging.d1_databases[0].database_id, "07d6450f-5896-4373-83b7-92bb106df0f6");
  assert.equal(production.name, "sitaphysio");
  assert.equal(production.d1_databases[0].database_name, "sita-clinic-auth");
  assert.notEqual(staging.d1_databases[0].database_id, production.d1_databases[0].database_id);
  assert.notEqual(staging.vars.GOOGLE_SHEET_ID, production.vars.GOOGLE_SHEET_ID);
  assert.notEqual(staging.vars.GOOGLE_APPS_SCRIPT_URL, production.vars.GOOGLE_APPS_SCRIPT_URL);
});

test("staging config accepts a complete isolated setup and rejects production IDs or secrets in vars", () => {
  const valid = structuredClone(staging);
  valid.vars.GOOGLE_SHEET_ID = "staging-only-sheet-id";
  valid.vars.GOOGLE_APPS_SCRIPT_URL = "https://script.google.com/macros/s/staging-only/exec";
  assert.deepEqual(validateStagingConfig(valid, production), []);

  const reusedProduction = structuredClone(valid);
  reusedProduction.d1_databases[0].database_id = production.d1_databases[0].database_id;
  reusedProduction.vars.GOOGLE_SHEET_ID = production.vars.GOOGLE_SHEET_ID;
  reusedProduction.vars.GOOGLE_APPS_SCRIPT_URL = production.vars.GOOGLE_APPS_SCRIPT_URL;
  reusedProduction.vars.SESSION_SECRET = "must-not-be-configured-here";
  const errors = validateStagingConfig(reusedProduction, production);
  assert.ok(errors.some((message) => message.includes("must not equal production D1 ID")));
  assert.ok(errors.some((message) => message.includes("must not equal production Google Sheet ID")));
  assert.ok(errors.some((message) => message.includes("must not equal production Apps Script URL")));
  assert.ok(errors.some((message) => message.includes("secrets must not be stored")));

  const unapprovedDatabase = structuredClone(valid);
  unapprovedDatabase.d1_databases[0].database_id = "11111111-1111-4111-8111-111111111111";
  assert.ok(validateStagingConfig(unapprovedDatabase, production).some((message) => message.includes("owner-approved staging database")));
});

test("staging build is validated and Cloudflare Git integration owns deployment", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(packageJson.scripts["build:staging"], /validate:staging/);
  assert.match(packageJson.scripts["pages:dev:staging"], /--env-file \.dev\.vars\.staging/);
  assert.doesNotMatch(packageJson.scripts["pages:dev:staging"], /--config/);
  assert.equal(packageJson.scripts["deploy:staging"], undefined);
  assert.equal(packageJson.scripts["deploy:pages"], undefined);
});
