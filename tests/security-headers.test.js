import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest as middleware } from "../functions/_middleware.js";
import { SECURITY_HEADERS } from "../functions/_shared/security-headers.js";

const headersFile = readFileSync(new URL("../_headers", import.meta.url), "utf8");
const buildScript = readFileSync(new URL("../scripts/build-assets.js", import.meta.url), "utf8");
const assetValidator = readFileSync(new URL("../scripts/validate-assets.js", import.meta.url), "utf8");

test("static Pages headers use a restrictive self-only policy and protect frames and browser features", () => {
  assert.match(buildScript, /"_headers"/);
  assert.match(assetValidator, /"_headers"/);
  const [cspLine] = headersFile.split(/\r?\n/).filter((line) => line.includes("Content-Security-Policy:"));
  assert.ok(cspLine);
  const csp = cspLine.slice(cspLine.indexOf(":") + 1);
  for (const directive of ["default-src 'self'", "script-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'", "connect-src 'self'"]) assert.ok(csp.includes(directive), directive);
  assert.ok(csp.includes("style-src 'self' 'unsafe-inline'"), "inline styles exist in the current markup and rendered chart UI");
  assert.doesNotMatch(csp, /script-src[^;]*(?:unsafe-inline|unsafe-eval|https?:)/i);
  for (const header of ["X-Content-Type-Options: nosniff", "Referrer-Policy: strict-origin-when-cross-origin", "X-Frame-Options: DENY", "Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()"])
    assert.ok(headersFile.includes(header), header);
  assert.match(headersFile, /\/clinic\/\*[\s\S]*?Cache-Control: no-store/);
});

test("Pages Function middleware applies security headers and no-store to auth and protected responses", async () => {
  for (const path of ["/api/auth/request", "/api/auth/verify", "/api/auth/logout", "/api/me"]) {
    const request = new Request(`https://clinic.example${path}`, { method: "GET" });
    const response = await middleware({
      request,
      env: { DB: {}, SESSION_SECRET: "test" },
      data: {},
      next: async () => Response.json({ ok: true }),
    }, { now: 1_800_000_000 });
    assert.equal(response.headers.get("Cache-Control"), "no-store", path);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(response.headers.get(name), value, `${path} ${name}`);
  }
});
