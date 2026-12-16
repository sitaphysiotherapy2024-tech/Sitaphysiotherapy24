const messages = new Map([
  [401, "Your clinic session has expired. Please sign in again."],
  [403, "Your account does not have permission for this action."],
  [404, "That record could not be found."],
  [409, "The record changed or this request was already processed. Refresh and try again."],
  [422, "Some submitted information needs correction."],
  [500, "The clinic service had a problem. Your form data is still available; please try again."],
]);

export class ClinicApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "ClinicApiError";
    this.status = status;
  }
}

export class ClinicApiClient {
  constructor({ fetchImpl = (...args) => fetch(...args), onUnauthorized = () => {}, timeoutMs = 15000 } = {}) {
    this.fetchImpl = fetchImpl;
    this.onUnauthorized = onUnauthorized;
    this.timeoutMs = timeoutMs;
    this.controllers = new Set();
  }

  setUnauthorizedHandler(handler) { this.onUnauthorized = handler; }

  abortAll() {
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
  }

  async request(path, { method = "GET", body, idempotencyKey, signal, headers = {} } = {}) {
    const controller = new AbortController();
    this.controllers.add(controller);
    const timeout = setTimeout(() => controller.abort(new DOMException("Request timed out", "AbortError")), this.timeoutMs);
    const abortExternal = () => controller.abort(signal.reason);
    if (signal?.aborted) abortExternal();
    else signal?.addEventListener("abort", abortExternal, { once: true });
    const requestHeaders = new Headers({ Accept: "application/json", ...headers });
    if (body !== undefined && !requestHeaders.has("Content-Type")) requestHeaders.set("Content-Type", "application/json");
    if (idempotencyKey) requestHeaders.set("Idempotency-Key", idempotencyKey);
    try {
      const response = await this.fetchImpl(path, {
        method,
        credentials: "same-origin",
        cache: "no-store",
        headers: requestHeaders,
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
        signal: controller.signal,
      });
      const contentType = response.headers?.get?.("Content-Type") || "";
      const result = contentType.includes("json") ? await response.json().catch(() => ({})) : {};
      if (response.status === 401) {
        this.onUnauthorized();
        throw new ClinicApiError(401, messages.get(401));
      }
      if (!response.ok) {
        const fallback = messages.get(response.status) || (response.status >= 500 ? "The clinic service is temporarily unavailable." : "The request could not be completed.");
        const userMessage = response.status >= 500 ? fallback : (result.error || fallback);
        throw new ClinicApiError(response.status, userMessage);
      }
      if (!contentType.includes("json")) throw new ClinicApiError(502,"Unexpected service response.");
      return result;
    } catch (cause) {
      if (cause instanceof ClinicApiError) throw cause;
      if (controller.signal.aborted) {
        const interrupted = new ClinicApiError(0, "The request was interrupted. Please try again.");
        interrupted.name = "AbortError";
        throw interrupted;
      }
      throw new ClinicApiError(0, "The clinic service could not be reached. Your unsaved form data is still available.");
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abortExternal);
      this.controllers.delete(controller);
    }
  }

  get(path, options = {}) { return this.request(path, { ...options, method: "GET" }); }
  post(path, body, options = {}) { return this.request(path, { ...options, method: "POST", body }); }
  patch(path, body, options = {}) { return this.request(path, { ...options, method: "PATCH", body }); }
  delete(path, options = {}) { return this.request(path, { ...options, method: "DELETE" }); }
  async logout() {
    return this.post("/api/auth/logout", {});
  }
}

export function rupeesToMinor(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 10_000_000_000) throw new RangeError("Enter a valid nonnegative rate.");
  return Math.round((amount + Number.EPSILON) * 100);
}

export function minorToRupees(value) {
  return Number(value || 0) / 100;
}

export const clinicApi = new ClinicApiClient();
