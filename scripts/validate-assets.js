import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = resolve(projectRoot, "dist");
const expectedAssets = [
  "_headers",
  "index.html",
  "css/style.css",
  "js/script.js",
  "images/logo.png",
  "images/treatment-types.png",
  "images/electrotherapy-types.png",
  "images/manual-therapy-types.png",
  "images/exercise-therapy-types.png",
  "images/other-therapy-types.png",
  "super-admin/setup/index.html",
  "super-admin/login/index.html",
  "doctor/login/index.html",
  "clinic/admin.js",
  "clinic/mobile.js",
  "staff-login/index.html",
  "staff-login/login.js",
  "clinic/index.html",
  "clinic/clinic.js",
  "clinic/clinic-api.js",
];
const expected = new Set(expectedAssets);
const expectedDirectories = new Set(["doctor","doctor/login","super-admin","super-admin/setup","super-admin/login","css", "js", "images", "staff-login", "clinic"]);
const secretNames = [
  "GOOGLE_SERVICE_ACCOUNT_EMAIL",
  "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY",
  "PASSWORD_PEPPER",
  "PATIENT_SHEET_ID",
  "PATIENT_SHEET_CLINIC_ID",
  "SESSION_SECRET",
  "GOOGLE_SHEET_ID",
];
const textExtensions = new Set([".html", ".js", ".css", ".json", ".txt", ".xml", ".svg", ".map"]);
const credentialPatterns = [
  /-----BEGIN (?:RSA )?PRIVATE KEY-----/i,
  /"type"\s*:\s*"service_account"/i,
  /"private_key"\s*:/i,
  /AKIA[0-9A-Z]{16}/,
  /Bearer\s+[A-Za-z0-9._~-]{24,}/i,
];
const failures = [];

async function collect(directory, parent = "") {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const rel = [parent, entry.name].filter(Boolean).join("/");
    const fullPath = join(directory, entry.name);
    const info = await lstat(fullPath);
    if (info.isSymbolicLink()) {
      failures.push(`${rel}: symbolic links are not allowed`);
    } else if (info.isDirectory()) {
      if (!expectedDirectories.has(rel)) failures.push(`${rel}: unexpected deployment directory`);
      await collect(fullPath, rel);
    } else if (info.isFile()) {
      if (!expected.has(rel)) failures.push(`${rel}: unexpected deployment file`);
      else if (info.size === 0) failures.push(`${rel}: required asset is empty`);
      if (rel === "_headers" || textExtensions.has(extname(entry.name).toLowerCase())) {
        const contents = await readFile(fullPath, "utf8");
        for (const name of secretNames) {
          if (contents.includes(name)) failures.push(`${rel}: contains a configured secret or environment-variable name`);
        }
        if (credentialPatterns.some((pattern) => pattern.test(contents))) {
          failures.push(`${rel}: contains a credential marker`);
        }
      }
    } else {
      failures.push(`${rel}: unsupported file type`);
    }
  }
}

try {
  const outputInfo = await lstat(outputDir);
  if (!outputInfo.isDirectory() || outputInfo.isSymbolicLink()) throw new Error("dist must be a regular directory");
  await collect(outputDir);
} catch {
  failures.push("dist/: missing or unreadable deployment output");
}

for (const asset of expectedAssets) {
  try {
    const info = await lstat(join(outputDir, asset));
    if (!info.isFile() || info.isSymbolicLink()) failures.push(`${asset}: required route asset is missing`);
  } catch {
    failures.push(`${asset}: required route asset is missing`);
  }
}

const requiredFunctions = [
  "functions/_middleware.js",
  "functions/api/auth/[action].js",
  "functions/api/patients/[id]/invoices.js",
  "functions/api/auth/logout.js",
  "functions/api/me.js",
  "functions/api/staff.js",
  "functions/api/patient-sync.js",
  "functions/api/dashboard.js",
  "functions/api/sessions.js",
  "functions/api/patients.js",
  "functions/api/patients/[id].js",
  "functions/api/patients/[id]/assessments.js",
  "functions/api/patients/[id]/treatment-plans.js",
  "functions/api/patients/[id]/sessions.js",
  "functions/api/patients/[id]/archive.js",
  "functions/api/sessions/[id].js",
];
for (const file of requiredFunctions) {
  try {
    const info = await lstat(join(projectRoot, file));
    if (!info.isFile() || info.isSymbolicLink()) failures.push(`${file}: Pages Function source is missing`);
  } catch {
    failures.push(`${file}: Pages Function source is missing`);
  }
}

if (failures.length) {
  console.error("Deployment asset validation failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log(`Validated ${expectedAssets.length} deployment assets; no unexpected files or credential markers found.`);
  console.log(`Confirmed ${requiredFunctions.length} Pages Function entry points remain in the project-root functions/ directory.`);
}
