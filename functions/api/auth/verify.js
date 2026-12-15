import { base64url, constantTimeEqual, hmac, jsonError, sessionCookie } from "../../_shared/auth.js";
import { syncStaffCache } from "../../_shared/staff-cache.js";
import { findSheetUser } from "../../_shared/google-sheet.js";

const invalidCode = () => jsonError("That code is invalid or expired. Request a new code.", 401);

export async function onRequestPost(context, dependencies = {}) {
  const { request, env } = context;
  const lookupStaff = dependencies.findSheetUser || findSheetUser;
  const now = dependencies.now ?? Math.floor(Date.now() / 1000);
  let input;
  try { input = await request.json(); } catch { return jsonError("Enter the email and six-digit code.", 400); }
  const email = String(input.email || "").trim().toLowerCase();
  const code = String(input.code || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) return jsonError("Enter the email and six-digit code.", 400);
  if (!env.DB || !env.OTP_SECRET || !env.SESSION_SECRET) return jsonError("Email sign-in is not configured yet.", 503);

  try {
    const challenge = await env.DB.prepare(
      "SELECT code_hash, expires_at, attempts, status FROM otp_challenges WHERE email = ? COLLATE NOCASE",
    ).bind(email).first();
    if (!challenge || challenge.status !== "pending") return invalidCode();
    if (challenge.expires_at <= now || challenge.attempts >= 5) {
      await env.DB.prepare(
        "UPDATE otp_challenges SET status = 'expired' WHERE email = ? COLLATE NOCASE AND status = 'pending'",
      ).bind(email).run();
      return invalidCode();
    }

    const suppliedHash = await hmac(email + ":" + code, env.OTP_SECRET);
    if (!constantTimeEqual(suppliedHash, challenge.code_hash)) {
      await env.DB.prepare(
        "UPDATE otp_challenges SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= 5 THEN 'expired' ELSE 'pending' END WHERE email = ? COLLATE NOCASE AND status = 'pending' AND expires_at > ? AND attempts < 5",
      ).bind(email, now).run();
      return invalidCode();
    }

    // A conditional state transition is the single-use claim. Concurrent
    // submissions of the same correct code can only consume one challenge.
    const claimed = await env.DB.prepare(
      "UPDATE otp_challenges SET status = 'consumed', consumed_at = ? WHERE email = ? COLLATE NOCASE AND code_hash = ? AND status = 'pending' AND expires_at > ? AND attempts < 5",
    ).bind(now, email, challenge.code_hash, now).run();
    if (claimed.meta?.changes !== 1) return invalidCode();

    const user = await lookupStaff(env, email);
    if (!user) {
      await syncStaffCache(env, email, null, now);
      return invalidCode();
    }
    const cache = await syncStaffCache(env, email, user, now, { source: "google_sheets" });
    if (!cache.active) return invalidCode();

    const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const expiresAt = now + 28800;
    const session = await env.DB.prepare(`INSERT INTO staff_sessions (token_hash, email, expires_at)
      SELECT ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM staff_members WHERE email = ? COLLATE NOCASE AND active = 1 AND role = ?)
        AND NOT EXISTS (SELECT 1 FROM staff_access_overrides WHERE email = ? COLLATE NOCASE AND forced_inactive = 1)
      RETURNING token_hash`)
      .bind(await hmac(token, env.SESSION_SECRET), user.email, expiresAt, user.email, user.role, user.email).first();
    if (!session) return invalidCode();
    return Response.json({ ok: true, redirect: "/clinic/" }, {
      headers: { "Set-Cookie": sessionCookie(token), "Cache-Control": "no-store" },
    });
  } catch {
    // Do not reveal whether a submitted code reached a registered account.
    return invalidCode();
  }
}
