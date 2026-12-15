import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const approvedStagingDatabaseId = '07d6450f-5896-4373-83b7-92bb106df0f6';
const placeholder = /^(?:replace[_ -]|<|TODO|CHANGE_ME)/i;

function parseConfig(text) {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

export function validateStagingConfig(staging, production) {
  const problems = [];
  if (staging.name !== 'sitaphysio-stage')
    problems.push('staging Pages project name must be sitaphysio-stage');
  if (staging.pages_build_output_dir !== './dist')
    problems.push('staging Pages assets must use ./dist');

  if (production.name !== 'sitaphysio')
    problems.push('production reference Pages project name must be sitaphysio');

  const databases = staging.d1_databases || [];
  if (databases.length !== 1) problems.push('staging must bind exactly one D1 database');
  const database = databases[0];
  const productionId = production.d1_databases?.find(
    (entry) => entry.binding === 'DB',
  )?.database_id;
  const productionDatabase = production.d1_databases?.find(
    (entry) => entry.binding === 'DB',
  );
  if (!productionDatabase || productionDatabase.database_name !== 'sita-clinic-auth')
    problems.push('production reference must use sita-clinic-auth');
  if (!productionDatabase || productionDatabase.database_id !== 'a1e5a9b9-9007-449e-a6b6-6d85268f9da8')
    problems.push('production reference D1 ID is incorrect');
  if (!database || database.binding !== 'DB') problems.push('staging D1 binding must be DB');
  if (!database || database.database_name !== 'sita-clinic-staging-db')
    problems.push('staging D1 database name is incorrect');
  if (
    !database ||
    !uuid.test(database.database_id || '') ||
    database.database_id !== approvedStagingDatabaseId
  )
    problems.push('staging D1 ID must match the verified, owner-approved staging database');
  if (database?.database_id && database.database_id === productionId)
    problems.push('staging D1 ID must not equal production D1 ID');
  if (database?.migrations_dir !== 'migrations')
    problems.push('staging migrations_dir must be migrations');

  const vars = staging.vars || {};
  const expectedVars = ['GOOGLE_SHEET_ID', 'GOOGLE_APPS_SCRIPT_URL'];
  if (
    Object.keys(vars).length !== expectedVars.length ||
    expectedVars.some((name) => !(name in vars))
  ) {
    problems.push('staging vars must contain only GOOGLE_SHEET_ID and GOOGLE_APPS_SCRIPT_URL');
  }
  for (const name of expectedVars) {
    const value = String(vars[name] || '').trim();
    if (!value || placeholder.test(value))
      problems.push(`${name} must be replaced with a staging-only value`);
  }
  if (vars.GOOGLE_SHEET_ID && vars.GOOGLE_SHEET_ID === production.vars?.GOOGLE_SHEET_ID) {
    problems.push('staging Google Sheet ID must not equal production Google Sheet ID');
  }
  if (
    vars.GOOGLE_APPS_SCRIPT_URL &&
    vars.GOOGLE_APPS_SCRIPT_URL === production.vars?.GOOGLE_APPS_SCRIPT_URL
  ) {
    problems.push('staging Apps Script URL must not equal production Apps Script URL');
  }
  try {
    const endpoint = new URL(vars.GOOGLE_APPS_SCRIPT_URL);
    if (endpoint.protocol !== 'https:') problems.push('staging Apps Script URL must use HTTPS');
    if (/replace|placeholder|example/i.test(endpoint.hostname))
      problems.push('staging Apps Script URL still contains a placeholder hostname');
  } catch {
    problems.push('staging Apps Script URL must be a valid HTTPS URL');
  }
  if (
    [
      'CLINIC_SHARED_SECRET',
      'OTP_SECRET',
      'SESSION_SECRET',
      'GOOGLE_SERVICE_ACCOUNT_EMAIL',
      'GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY',
    ].some((key) => key in vars)
  ) {
    problems.push('staging secrets must not be stored in Wrangler vars');
  }
  return problems;
}

async function main() {
  const [stagingText, productionText] = await Promise.all([
    readFile(resolve(root, 'wrangler.jsonc'), 'utf8'),
    readFile(resolve(root, 'wrangler.production.jsonc'), 'utf8'),
  ]);
  const problems = validateStagingConfig(parseConfig(stagingText), parseConfig(productionText));
  if (problems.length) {
    console.error('Staging config is not deployable:');
    for (const problem of problems) console.error(`- ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    'Staging config validated; project, D1, Sheet, and Apps Script are isolated from production.',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  await main();
