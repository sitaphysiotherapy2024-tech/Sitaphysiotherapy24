import { base64url, constantTimeEqual, hmac, jsonError, sessionCookie } from "../../_shared/auth.js";
import { findSheetUser } from "../../_shared/google-sheet.js";

export async function onRequestPost(context) {
  const { request, env } = context;
  let input;
  try { input = await request.json(); } catch { return jsonError("Enter the email and six-digit code.", 400); }
  const email = String(input.email || "").trim().toLowerCase();
  const code = String(input.code || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) return jsonError("Enter the email and six-digit code.", 400);
  if (!env.DB || !env.OTP_SECRET || !env.SESSION_SECRET) return jsonError("Email sign-in is not configured yet.", 503);

  try {
    const now = Math.floor(Date.now() / 1000);
    const challenge = await env.DB.prepare("SELECT code_hash, expires_at, attempts FROM otp_challenges WHERE email = ?").bind(email).first();
    if (!challenge || challenge.expires_at <= now || challenge.attempts >= 5) {
      await env.DB.prepare("DELETE FROM otp_challenges WHERE email = ?").bind(email).run();
      return jsonError("That code is invalid or expired. Request a new code.", 401);
    }
    const suppliedHash = await hmac(email + ":" + code, env.OTP_SECRET);
    if (!constantTimeEqual(suppliedHash, challenge.code_hash)) {
      await env.DB.prepare("UPDATE otp_challenges SET attempts = attempts + 1 WHERE email = ?").bind(email).run();
      return jsonError("That code is invalid or expired. Request a new code.", 401);
    }

    const claimed = await env.DB.prepare(
      "UPDATE otp_challenges SET attempts = 5 WHERE email = ? AND code_hash = ? AND expires_at > ? AND attempts < 5",
    ).bind(email, challenge.code_hash, now).run();
    if (claimed.meta?.changes !== 1) return jsonError("That code is invalid or expired. Request a new code.", 401);

    const user = await findSheetUser(env, email);
    if (!user) {
      await env.DB.prepare("DELETE FROM otp_challenges WHERE email = ?").bind(email).run();
      return jsonError("This account is inactive or not registered.", 403);
    }
    const existing = await env.DB.prepare("SELECT active FROM staff_members WHERE email = ? COLLATE NOCASE").bind(email).first();
    if (existing && !existing.active) return jsonError("This account is inactive or not registered.", 403);
    const date = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      "INSERT INTO staff_members (email, full_name, role, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(email) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, active = 1, updated_at = excluded.updated_at",
    ).bind(user.email, user.fullName, user.role, date, date).run();

    const token = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const expiresAt = now + 28800;
    await env.DB.prepare("INSERT INTO staff_sessions (token_hash, email, expires_at) VALUES (?, ?, ?)").bind(await hmac(token, env.SESSION_SECRET), user.email, expiresAt).run();
    return Response.json({ ok: true, redirect: "/clinic/" }, {
      headers: { "Set-Cookie": sessionCookie(token), "Cache-Control": "no-store" },
    });
  } catch {
    return jsonError("Sign-in service is temporarily unavailable.", 503);
  }
}
