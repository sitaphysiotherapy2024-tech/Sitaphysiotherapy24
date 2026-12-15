import { hmac } from "./_shared/auth.js";
import { deferStaffSync, claimStaffSync, syncStaffCache } from "./_shared/staff-cache.js";
import { findSheetUser } from "./_shared/google-sheet.js";
import { applySecurityHeaders } from "./_shared/security-headers.js";

const CACHE_REFRESH_AFTER = 300;
const CACHE_MAX_AGE = 600;

function response(request, status, message) {
  const isApi = new URL(request.url).pathname.startsWith("/api/");
  return applySecurityHeaders(new Response(isApi ? JSON.stringify({ error: message }) : message, {
    status,
    headers: {
      "Content-Type": isApi ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  }), { noStore: true });
}

function loginRedirect(request) {
  return applySecurityHeaders(new Response(null, {
    status: 302,
    headers: { Location: new URL("/staff-login/", request.url), "Cache-Control": "no-store" },
  }), { noStore: true });
}

async function withNoStore(response) {
  return applySecurityHeaders(response, { noStore: true });
}

export async function onRequest(context, dependencies = {}) {
  const lookupStaff = dependencies.findSheetUser || findSheetUser;
  const now = dependencies.now ?? Math.floor(Date.now() / 1000);
  const { pathname } = new URL(context.request.url);
  if (["/api/auth/request", "/api/auth/verify", "/api/auth/logout"].includes(pathname)) {
    return applySecurityHeaders(await context.next(), { noStore: true });
  }

  const protectedPath = pathname === "/clinic" || pathname.startsWith("/clinic/") || pathname === "/api" || pathname.startsWith("/api/");
  if (!protectedPath) return context.next();
  if (!context.env.DB || !context.env.SESSION_SECRET) return response(context.request, 503, "Staff sign-in is not configured.");

  const cookie = context.request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)sita_staff_session=([A-Za-z0-9_-]{40,100})(?:;|$)/);
  if (!match) {
    if (pathname === "/clinic" || pathname.startsWith("/clinic/")) return loginRedirect(context.request);
    return response(context.request, 401, "Please sign in with your clinic email code.");
  }

  try {
    const tokenHash = await hmac(match[1], context.env.SESSION_SECRET);
    let staff = await context.env.DB.prepare(
      "SELECT m.email, m.full_name, m.role, s.expires_at, m.active, m.last_synced_at, m.sync_lease_until FROM staff_sessions s JOIN staff_members m ON m.email = s.email COLLATE NOCASE WHERE s.token_hash = ? AND s.expires_at > ?",
    ).bind(tokenHash, now).first();

    if (!staff || !staff.active) {
      if (pathname === "/clinic" || pathname.startsWith("/clinic/")) return loginRedirect(context.request);
      return response(context.request, 401, "Your session has expired. Please sign in again.");
    }

    const cacheAge = now - Number(staff.last_synced_at || 0);
    if (cacheAge >= CACHE_REFRESH_AFTER) {
      if (Number(staff.sync_lease_until || 0) <= now) {
        const claimed = await claimStaffSync(context.env, staff.email, now);
        if (claimed) {
          try {
            const current = await lookupStaff(context.env, staff.email);
            await syncStaffCache(context.env, staff.email, current, now);
          } catch {
            await deferStaffSync(context.env, staff.email, now + 60);
          }
        }
      }

      // Refresh at most once per five minutes per account. During a Sheets
      // outage cached access is tolerated for ten minutes total, then fails closed.
      staff = await context.env.DB.prepare(
        "SELECT m.email, m.full_name, m.role, s.expires_at, m.active, m.last_synced_at, m.sync_lease_until FROM staff_sessions s JOIN staff_members m ON m.email = s.email COLLATE NOCASE WHERE s.token_hash = ? AND s.expires_at > ?",
      ).bind(tokenHash, now).first();
      if (!staff || !staff.active || now - Number(staff.last_synced_at || 0) >= CACHE_MAX_AGE) {
        if (pathname === "/clinic" || pathname.startsWith("/clinic/")) return loginRedirect(context.request);
        return response(context.request, 401, "Your session must be refreshed. Please sign in again.");
      }
    }

    context.data.staff = { email: staff.email, full_name: staff.full_name, role: staff.role };
    return withNoStore(await context.next());
  } catch {
    return response(context.request, 503, "Staff authorization is temporarily unavailable.");
  }
}
