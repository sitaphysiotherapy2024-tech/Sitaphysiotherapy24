import { hmac, jsonError } from "../../_shared/auth.js";
import { findSheetUser } from "../../_shared/google-sheet.js";

const generic = () => Response.json({ ok: true, message: "If this email is registered and active, a sign-in code will arrive shortly." }, { headers: { "Cache-Control": "no-store" } });

export async function onRequestPost(context) {
  const { request, env } = context;
  let input;
  try { input = await request.json(); } catch { return jsonError("Provide a valid email address.", 400); }
  const email = String(input.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return jsonError("Enter a valid email address.", 400);
  if (!env.DB || !env.OTP_SECRET || !env.RESEND_API_KEY || !env.OTP_FROM_EMAIL) return jsonError("Email sign-in is not configured yet.", 503);

  try {
    const user = await findSheetUser(env, email);
    if (!user) return generic();
    const existing = await env.DB.prepare("SELECT active FROM staff_members WHERE email = ? COLLATE NOCASE").bind(email).first();
    if (existing && !existing.active) return generic();
    const now = Math.floor(Date.now() / 1000);
    const previous = await env.DB.prepare("SELECT last_sent_at FROM otp_challenges WHERE email = ?").bind(email).first();
    if (previous && now - previous.last_sent_at < 60) return generic();

    const random = new Uint32Array(1);
    crypto.getRandomValues(random);
    const code = String(random[0] % 1000000).padStart(6, "0");
    const codeHash = await hmac(email + ":" + code, env.OTP_SECRET);
    await env.DB.prepare(
      "INSERT INTO otp_challenges (email, code_hash, expires_at, attempts, last_sent_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, last_sent_at = excluded.last_sent_at",
    ).bind(email, codeHash, now + 600, now).run();

    const mail = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: env.OTP_FROM_EMAIL,
        to: [email],
        subject: "Your Sita Physiotherapy Clinic sign-in code",
        text: `Your sign-in code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
      }),
    });
    if (!mail.ok) {
      await env.DB.prepare("DELETE FROM otp_challenges WHERE email = ?").bind(email).run();
      return jsonError("Could not send the sign-in email. Please try again later.", 502);
    }
    return generic();
  } catch {
    return jsonError("Sign-in service is temporarily unavailable.", 503);
  }
}
