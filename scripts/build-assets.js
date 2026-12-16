import { copyFile, lstat, mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = resolve(projectRoot, "dist");
if (dirname(outputDir) !== projectRoot) throw new Error("Unsafe deployment output path");

const assets = [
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

await rm(outputDir, { recursive: true, force: true });
for (const asset of assets) {
  const source = resolve(projectRoot, asset==="clinic/mobile.js" ? "functions/_shared/mobile.js" : asset);
  const info = await lstat(source);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error(`Expected a regular source asset: ${asset}`);
  const destination = join(outputDir, asset);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
}

console.log(`Copied ${assets.length} allowlisted public assets to dist/.`);
