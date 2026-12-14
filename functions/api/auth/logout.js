import { hmac, jsonError, sessionCookie } from "../../_shared/auth.js";

export async function onRequestPost(context) {
  const cookie = context.request.headers.get("Cookie") || "";
  const token = cookie.match(/(?:^|;\s*)sita_staff_session=([A-Za-z0-9_-]{40,100})(?:;|$)/)?.[1];
  try {
    if (token && context.env.DB) {
      await context.env.DB.prepare("DELETE FROM staff_sessions WHERE token_hash = ?").bind(await hmac(token, context.env.SESSION_SECRET)).run();
    }
    return Response.json({ ok: true }, {
      headers: { "Set-Cookie": sessionCookie("", 0), "Cache-Control": "no-store" },
    });
  } catch {
    return jsonError("Could not end the session. Please close the browser.", 503);
  }
}
