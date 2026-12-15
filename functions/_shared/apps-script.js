const APPS_SCRIPT_HOST = "script.google.com";
const REDIRECT_HOSTS = new Set(["script.google.com", "script.googleusercontent.com"]);
const DELIVERY_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 4;

function validateEndpoint(value) {
  let endpoint;
  try { endpoint = new URL(value); } catch { throw new Error("Apps Script endpoint is invalid"); }
  if (endpoint.protocol !== "https:" || endpoint.hostname !== APPS_SCRIPT_HOST || !/^\/macros\/s\/[^/]+\/exec\/?$/.test(endpoint.pathname)) {
    throw new Error("Apps Script endpoint is not an approved HTTPS Web App URL");
  }
  return endpoint;
}

export async function sendOtpEmail(env, { to, otp }, fetchImpl = fetch) {
  if (!env.GOOGLE_APPS_SCRIPT_URL || !env.CLINIC_SHARED_SECRET) {
    throw new Error("Apps Script delivery is not configured");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to) || to.length > 254 || !/^\d{6}$/.test(otp)) {
    throw new Error("Apps Script delivery payload is invalid");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
  const payload = JSON.stringify({ secret: env.CLINIC_SHARED_SECRET, to, otp });
  let url = validateEndpoint(env.GOOGLE_APPS_SCRIPT_URL);
  let method = "POST";
  let body = payload;

  try {
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const response = await fetchImpl(url, {
        method,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body,
        redirect: "manual",
        signal: controller.signal,
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("Location");
        if (!location || redirects === MAX_REDIRECTS) throw new Error("Apps Script redirect was invalid");
        const nextUrl = new URL(location, url);
        if (nextUrl.protocol !== "https:" || !REDIRECT_HOSTS.has(nextUrl.hostname)) {
          throw new Error("Apps Script redirected to an untrusted host");
        }
        if ([301, 302, 303].includes(response.status)) {
          method = "GET";
          body = undefined;
        }
        url = nextUrl;
        continue;
      }

      if (!response.ok) throw new Error("Apps Script delivery failed");
      if (response.url) {
        const finalUrl = new URL(response.url);
        if (finalUrl.protocol !== "https:" || !REDIRECT_HOSTS.has(finalUrl.hostname)) {
          throw new Error("Apps Script response came from an untrusted host");
        }
      }
      const raw = await response.text();
      if (raw.length > 4096) throw new Error("Apps Script response is too large");
      let result;
      try { result = JSON.parse(raw); } catch { throw new Error("Apps Script response was not valid JSON"); }
      const delivered = result && (result.ok === true || result.success === true) && result.ok !== false && result.success !== false;
      if (!delivered) {
        throw new Error("Apps Script did not confirm email delivery");
      }
      return true;
    }
    throw new Error("Apps Script redirect limit exceeded");
  } finally {
    clearTimeout(timer);
  }
}
