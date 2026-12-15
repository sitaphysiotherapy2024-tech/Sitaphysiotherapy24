import { hmac, jsonError } from "../../_shared/auth.js";
import { sendOtpEmail } from "../../_shared/apps-script.js";
import { generateOtp } from "../../_shared/otp.js";
import { syncStaffCache } from "../../_shared/staff-cache.js";
import { findSheetUser } from "../../_shared/google-sheet.js";

const generic = () => Response.json(
  { ok: true, message: "If this address is registered and active, a sign-in code may arrive shortly. You can try again after one minute." },
  { headers: { "Cache-Control": "no-store" } },
);

async function reserveRequest(env, email, now) {
  // Opportunistically prune old email keys while keeping routine requests to
  // one atomic D1 write. The indexed sweep runs during the first minute/hour.
  if (now % 3600 < 60) {
    await env.DB.prepare("DELETE FROM otp_request_limits WHERE last_requested_at < ?").bind(now - 86400).run();
  }
  return env.DB.prepare(
    "INSERT INTO otp_request_limits (email, last_requested_at) VALUES (?, ?) ON CONFLICT(email) DO UPDATE SET last_requested_at = excluded.last_requested_at WHERE otp_request_limits.last_requested_at <= excluded.last_requested_at - 60 RETURNING email",
  ).bind(email, now).first();
}

export async function onRequestPost(context, dependencies = {}) {
  const { request, env } = context;
  const lookupStaff = dependencies.findSheetUser || findSheetUser;
  const deliverOtp = dependencies.sendOtpEmail || sendOtpEmail;
  const makeOtp = dependencies.generateOtp || generateOtp;
  const now = dependencies.now ?? Math.floor(Date.now() / 1000);
  let input;
  try { input = await request.json(); } catch { return jsonError("Provide a valid email address.", 400); }
  const email = String(input.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return jsonError("Enter a valid email address.", 400);
  if (!env.DB || !env.OTP_SECRET || !env.GOOGLE_APPS_SCRIPT_URL || !env.CLINIC_SHARED_SECRET) {
    return jsonError("Email sign-in is not configured yet.", 503);
  }

  try {
    // Reserve the email's one-minute window before querying Google Sheets.
    // The conditional upsert is atomic across concurrent Pages invocations.
    const admitted = await reserveRequest(env, email, now);
    if (!admitted) return generic();

    const user = await lookupStaff(env, email);
    if (!user) {
      await syncStaffCache(env, email, null, now);
      return generic();
    }

    await syncStaffCache(env, email, user, now);
    const code = makeOtp();
    const codeHash = await hmac(email + ":" + code, env.OTP_SECRET);
    await env.DB.prepare(
      "INSERT INTO otp_challenges (email, code_hash, expires_at, attempts, last_sent_at, status, created_at, consumed_at) VALUES (?, ?, ?, 0, ?, 'pending', ?, NULL) ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, last_sent_at = excluded.last_sent_at, status = 'pending', created_at = excluded.created_at, consumed_at = NULL",
    ).bind(email, codeHash, now + 600, now, now).run();

    try {
      await deliverOtp(env, { to: email, otp: code });
    } catch {
      await env.DB.prepare(
        "UPDATE otp_challenges SET status = 'failed_delivery' WHERE email = ? COLLATE NOCASE AND status = 'pending' AND code_hash = ?",
      ).bind(email, codeHash).run();
    }
    return generic();
  } catch {
    // Keep lookup, rate-limit and mail failures indistinguishable to callers.
    return generic();
  }
}
