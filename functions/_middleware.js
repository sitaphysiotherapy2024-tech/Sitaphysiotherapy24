let cachedJwks = null;
let cachedJwksUntil = 0;
const jwkCache = new Map();

function decodeBase64Url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJsonPart(value) {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value)));
}

async function getSigningKey(teamDomain, keyId) {
  const cacheKey = teamDomain + ":" + keyId;
  const current = jwkCache.get(cacheKey);
  if (current) return current;

  if (!cachedJwks || Date.now() > cachedJwksUntil) {
    const response = await fetch(teamDomain + "/cdn-cgi/access/certs", {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Could not load Access signing keys");
    cachedJwks = await response.json();
    cachedJwksUntil = Date.now() + 5 * 60 * 1000;
    jwkCache.clear();
  }

  const jwk = (cachedJwks.keys || []).find(
    (key) => key.kid === keyId && key.kty === "RSA" && key.alg === "RS256",
  );
  if (!jwk) throw new Error("Access signing key was not found");
  const cryptoKey = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  jwkCache.set(cacheKey, cryptoKey);
  return cryptoKey;
}

async function verifyAccessJwt(token, env) {
  if (!token || token.length > 16384) throw new Error("Missing or oversized token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed token");

  const header = decodeJsonPart(parts[0]);
  const claims = decodeJsonPart(parts[1]);
  if (header.alg !== "RS256" || !header.kid) throw new Error("Unsupported token");

  const teamDomain = String(env.ACCESS_TEAM_DOMAIN || "").replace(/\/$/, "");
  const teamUrl = new URL(teamDomain);
  if (
    teamUrl.protocol !== "https:" ||
    !teamUrl.hostname.endsWith(".cloudflareaccess.com") ||
    !env.ACCESS_AUD
  ) {
    throw new Error("Access is not configured");
  }

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const now = Math.floor(Date.now() / 1000);
  if (
    claims.iss !== teamDomain ||
    !audiences.includes(env.ACCESS_AUD) ||
    !Number.isFinite(claims.exp) ||
    claims.exp <= now ||
    (claims.nbf && claims.nbf > now) ||
    typeof claims.email !== "string"
  ) {
    throw new Error("Invalid token claims");
  }

  const key = await getSigningKey(teamDomain, header.kid);
  const valid = await crypto.subtle.verify(
    { name: "RSASSA-PKCS1-v1_5" },
    key,
    decodeBase64Url(parts[2]),
    new TextEncoder().encode(parts[0] + "." + parts[1]),
  );
  if (!valid) throw new Error("Invalid token signature");
  return claims;
}

function deny(request, status, message) {
  const isApi = new URL(request.url).pathname.startsWith("/api/");
  return new Response(
    isApi ? JSON.stringify({ error: message }) : message,
    {
      status,
      headers: {
        "Content-Type": isApi ? "application/json; charset=utf-8" : "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export async function onRequest(context) {
  const url = new URL(context.request.url);
  const protectedPath =
    url.pathname === "/clinic" ||
    url.pathname.startsWith("/clinic/") ||
    url.pathname === "/api" ||
    url.pathname.startsWith("/api/");

  if (!protectedPath) return context.next();
  if (!context.env.DB) return deny(context.request, 503, "Clinic authorization is not configured.");

  let claims;
  try {
    claims = await verifyAccessJwt(
      context.request.headers.get("cf-access-jwt-assertion"),
      context.env,
    );
  } catch {
    return deny(context.request, 403, "Clinic access requires a valid Cloudflare Access session.");
  }

  const email = claims.email.trim().toLowerCase();
  const staff = await context.env.DB.prepare(
    "SELECT email, full_name, role FROM staff_members WHERE email = ? COLLATE NOCASE AND active = 1",
  )
    .bind(email)
    .first();

  if (!staff) return deny(context.request, 403, "This email is not registered as active clinic staff.");
  context.data.staff = staff;
  return context.next();
}
