const CATEGORIES = new Set([
  "GOOGLE_CONFIG_MISSING",
  "GOOGLE_PRIVATE_KEY_INVALID",
  "GOOGLE_JWT_SIGNING_FAILED",
  "GOOGLE_TOKEN_REQUEST_FAILED",
  "GOOGLE_SHEET_ACCESS_DENIED",
  "GOOGLE_SHEET_NOT_FOUND",
  "GOOGLE_SHEET_READ_FAILED",
  "GOOGLE_SHEET_INVALID_STRUCTURE",
  "STAFF_NOT_ELIGIBLE",
  "STAFF_CACHE_SYNC_FAILED",
  "STAFF_CACHE_SYNC_SUCCESS",
  "OTP_CHALLENGE_CREATED",
  "OTP_CHALLENGE_CREATE_FAILED",
  "OTP_DELIVERY_FAILED",
  "OTP_DELIVERY_SUCCESS",
]);

const SAFE_ID = /^[A-Za-z0-9_-]{8,128}$/;

export function requestCorrelationId(request, fallback = "") {
  const supplied = fallback || request?.headers?.get("CF-Ray") || request?.headers?.get("X-Request-ID") || "";
  if (SAFE_ID.test(supplied)) return supplied;
  return crypto.randomUUID();
}

const GOOGLE_REASONS = new Set([
  "SERVICE_DISABLED", "ACCESS_TOKEN_SCOPE_INSUFFICIENT", "PERMISSION_DENIED",
  "CONSUMER_INVALID", "ORG_RESTRICTION_VIOLATION", "SECURITY_POLICY_VIOLATED",
  "RATE_LIMIT_EXCEEDED", "QUOTA_EXCEEDED", "forbidden", "insufficientPermissions",
  "accessNotConfigured", "rateLimitExceeded", "userRateLimitExceeded",
]);

export function logAuthDiagnostic(category, requestId, status, googleReasons = []) {
  if (!CATEGORIES.has(category)) return;
  const event = {
    event: "clinic_auth_diagnostic",
    category,
    requestId: SAFE_ID.test(requestId || "") ? requestId : crypto.randomUUID(),
  };
  if (Number.isInteger(status) && status >= 100 && status <= 599) event.status = status;
  const reason = googleReasons.find((value) => GOOGLE_REASONS.has(value));
  if (reason) event.googleReason = reason;
  console.info(JSON.stringify(event));
}
