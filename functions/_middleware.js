import { hmac } from "./_shared/auth.js";

function response(request, status, message) {
  const isApi = new URL(request.url).pathname.startsWith("/api/");
  return new Response(isApi ? JSON.stringify({ error: message }) : message, {
    status,
    headers: {
      "Content-Type": isApi ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function onRequest(context) {
  const { pathname } = new URL(context.request.url);
  if (pathname === "/api/auth/request" || pathname === "/api/auth/verify" || pathname === "/api/auth/logout") {
    return context.next();
  }

  const protectedPath = pathname === "/clinic" || pathname.startsWith("/clinic/") || pathname === "/api" || pathname.startsWith("/api/");
  if (!protectedPath) return context.next();
  if (!context.env.DB || !context.env.SESSION_SECRET) return response(context.request, 503, "Staff sign-in is not configured.");

  const cookie = context.request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)sita_staff_session=([A-Za-z0-9_-]{40,100})(?:;|$)/);
  if (!match) {
    if (pathname === "/clinic" || pathname.startsWith("/clinic/")) return Response.redirect(new URL("/staff-login/", context.request.url), 302);
    return response(context.request, 401, "Please sign in with your clinic email code.");
  }

  try {
    const tokenHash = await hmac(match[1], context.env.SESSION_SECRET);
    const staff = await context.env.DB.prepare(
      "SELECT s.email, s.full_name, s.role FROM staff_sessions x JOIN staff_members s ON s.email = x.email COLLATE NOCASE WHERE x.token_hash = ? AND x.expires_at > ? AND s.active = 1",
    ).bind(tokenHash, Math.floor(Date.now() / 1000)).first();
    if (!staff) {
      if (pathname === "/clinic" || pathname.startsWith("/clinic/")) return Response.redirect(new URL("/staff-login/", context.request.url), 302);
      return response(context.request, 401, "Your session has expired. Please sign in again.");
    }
    context.data.staff = staff;
    return context.next();
  } catch {
    return response(context.request, 503, "Staff authorization is temporarily unavailable.");
  }
}
