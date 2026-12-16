import { currentSession, setupOpen } from "./_shared/password.js";
import { authReady } from "./_shared/config.js";
import { grants, permitted } from "./_shared/modules.js";
import { applySecurityHeaders } from "./_shared/security-headers.js";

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

export async function onRequest(context) {
  const {request,env}=context;
  const url=new URL(request.url);
  const path=url.pathname;
  try {
    if (path.startsWith("/super-admin/setup") || path==="/api/auth/setup" && request.method==="GET") {
      const open=authReady(env) && Boolean(await setupOpen(env.DB));
      if (path==="/api/auth/setup") return withNoStore(Response.json({open}));
      if (!open) return response(request,404,"Setup is closed.");
      return withNoStore(await context.next());
    }
    if (path.startsWith("/api/auth/")) {
      if (!/^\/api\/auth\/(admin|doctor|staff|logout|change|setup)$/.test(path))
        return response(request,404,"Unknown endpoint.");
      if (request.method!=="POST") return response(request,405,"Use POST.");
      return withNoStore(await context.next());
    }
    if (!/^\/(api|clinic)(\/|$)/.test(path)) return context.next();
    if (!authReady(env)) return response(request,503,"Staff services unavailable.");
    const staff=await currentSession(context);
    if (!staff || staff.temporary_until!==null) {
      if (path.startsWith("/clinic")) return loginRedirect(request);
      return response(request,401,"Please sign in again.");
    }
    staff.modules=grants(staff.role,JSON.parse(staff.modules));
    if (path.startsWith("/api") && !permitted(staff,url,request.method))
      return response(request,403,"Module access denied.");
    context.data.staff=staff;
    return withNoStore(await context.next());
  } catch {
    return response(request,503,"Staff services unavailable.");
  }
}
