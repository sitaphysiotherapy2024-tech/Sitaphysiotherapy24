import { hmac, jsonError } from "../../_shared/auth.js";
import { sendOtpEmail } from "../../_shared/apps-script.js";
import { generateOtp } from "../../_shared/otp.js";
import { syncStaffCache } from "../../_shared/staff-cache.js";
import { findSheetUser } from "../../_shared/google-sheet.js";
import { logAuthDiagnostic, requestCorrelationId } from "../../_shared/diagnostics.js";

const IP_LIMIT_PER_MINUTE = 5;
const GLOBAL_LIMIT_PER_MINUTE = 10;
const MIN_RESPONSE_MS = 600;

const generic = () => Response.json(
  { ok: true, message: "If this address is registered and active, a sign-in code may arrive shortly. You can try again after one minute." },
  { headers: { "Cache-Control": "no-store" } },
);

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function genericAfterMinimumDelay(startedAt, dependencies) {
  const elapsed = (dependencies.monotonicNow || (() => performance.now()))() - startedAt;
  const remaining = Math.max(0, (dependencies.minimumResponseMs ?? MIN_RESPONSE_MS) - elapsed);
  if (remaining) await (dependencies.sleep || delay)(remaining);
  return generic();
}

const counterSql = `INSERT INTO auth_request_limits (scope, subject_hash, window_start, request_count)
  VALUES (?, ?, ?, 1)
  ON CONFLICT(scope, subject_hash) DO UPDATE SET
    window_start = excluded.window_start,
    request_count = CASE WHEN auth_request_limits.window_start < excluded.window_start THEN 1 ELSE auth_request_limits.request_count + 1 END
  WHERE auth_request_limits.window_start < excluded.window_start
     OR (auth_request_limits.window_start = excluded.window_start AND auth_request_limits.request_count < ?)
  RETURNING subject_hash`;

async function reserveRequest(env, request, email, now) {
  const windowStart = Math.floor(now / 60) * 60;
  const clientIp = request.headers.get("CF-Connecting-IP")?.trim() || "unknown";
  const [ipHash, emailHash] = await Promise.all([
    hmac(`otp-ip:${clientIp}`, env.OTP_SECRET),
    hmac(`otp-email:${email}`, env.OTP_SECRET),
  ]);
  const results = await env.DB.batch([
    env.DB.prepare(counterSql).bind("global", "global", windowStart, GLOBAL_LIMIT_PER_MINUTE),
    env.DB.prepare(counterSql).bind("ip", ipHash, windowStart, IP_LIMIT_PER_MINUTE),
    env.DB.prepare(`INSERT INTO otp_email_request_limits (email_hash, last_requested_at) VALUES (?, ?)
      ON CONFLICT(email_hash) DO UPDATE SET last_requested_at = excluded.last_requested_at
      WHERE otp_email_request_limits.last_requested_at <= excluded.last_requested_at - 60
      RETURNING email_hash`).bind(emailHash, now),
    // Keep attacker-controlled addresses and IP hashes bounded to one day.
    env.DB.prepare("DELETE FROM otp_email_request_limits WHERE last_requested_at < ?").bind(now - 86400),
    env.DB.prepare("DELETE FROM auth_request_limits WHERE window_start < ?").bind(windowStart - 86400),
  ]);
  return [0, 1, 2].every((index) => (results?.[index]?.results || []).length === 1);
}

export async function onRequestPost(context, dependencies = {}) {
  const monotonicNow = dependencies.monotonicNow || (() => performance.now());
  const startedAt = monotonicNow();
  const genericReply = () => genericAfterMinimumDelay(startedAt, dependencies);
  const { request, env } = context;
  const requestId = requestCorrelationId(request);
  const lookupStaff = dependencies.findSheetUser || findSheetUser;
  const deliverOtp = dependencies.sendOtpEmail || sendOtpEmail;
  const makeOtp = dependencies.generateOtp || generateOtp;
  const now = dependencies.now ?? Math.floor(Date.now() / 1000);
  let input;
  try { input = await request.json(); } catch { return jsonError("Provide a valid email address.", 400); }
  const email = String(input.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return jsonError("Enter a valid email address.", 400);
  if (!env.DB || !env.OTP_SECRET) {
    return jsonError("Email sign-in is not configured yet.", 503);
  }
  if (!env.GOOGLE_APPS_SCRIPT_URL || !env.CLINIC_SHARED_SECRET) {
    logAuthDiagnostic("GOOGLE_CONFIG_MISSING", requestId);
    return jsonError("Email sign-in is not configured yet.", 503);
  }

  try {
    // All request scopes are reserved in one D1 transaction before Sheets,
    // challenge writes, or Apps Script work can occur.
    if (!await reserveRequest(env, request, email, now)) return await genericReply();

    const user = await lookupStaff(env, email, { requestId });
    if (!user) {
      await syncStaffCache(env, email, null, now, { source: "google_sheets", requestId });
      return await genericReply();
    }

    const cache = await syncStaffCache(env, email, user, now, { source: "google_sheets", requestId });
    if (!cache.active) return await genericReply();

    const code = makeOtp();
    const codeHash = await hmac(email + ":" + code, env.OTP_SECRET);
    try {
      await env.DB.prepare(
        "INSERT INTO otp_challenges (email, code_hash, expires_at, attempts, last_sent_at, status, created_at, consumed_at) VALUES (?, ?, ?, 0, ?, 'pending', ?, NULL) ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, last_sent_at = excluded.last_sent_at, status = 'pending', created_at = excluded.created_at, consumed_at = NULL",
      ).bind(email, codeHash, now + 600, now, now).run();
    } catch {
      logAuthDiagnostic("OTP_CHALLENGE_CREATE_FAILED", requestId);
      return await genericReply();
    }
    logAuthDiagnostic("OTP_CHALLENGE_CREATED", requestId);

    const delivery = Promise.resolve().then(async () => {
      const delivered = await deliverOtp(env, { to: email, otp: code });
      if (delivered === false) throw new Error("OTP delivery was not confirmed");
      logAuthDiagnostic("OTP_DELIVERY_SUCCESS", requestId);
    }).catch(async () => {
      logAuthDiagnostic("OTP_DELIVERY_FAILED", requestId);
      try {
        await env.DB.prepare(
          "UPDATE otp_challenges SET status = 'failed_delivery' WHERE email = ? COLLATE NOCASE AND status = 'pending' AND code_hash = ?",
        ).bind(email, codeHash).run();
      } catch { /* The public response remains generic if delivery status cannot be recorded. */ }
    });
    if (typeof context.waitUntil === "function") context.waitUntil(delivery);
    else await delivery;
    return await genericReply();
  } catch {
    // Lookup, throttling, sync, and email failures share the same response.
    return await genericReply();
  }
}
