import { grants, permitted } from "./modules.js";
const BODY_LIMIT = 32 * 1024;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function json(data, status = 200, requestId = undefined) {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "X-Content-Type-Options": "nosniff",
  });
  if (requestId) headers.set("X-Request-ID", requestId);
  return Response.json(data, { status, headers });
}

export function error(message, status, requestId) {
  return json({ error: message, requestId }, status, requestId);
}

export function isUuid(value) { return typeof value === "string" && UUID.test(value); }

export function newId() { return crypto.randomUUID(); }

export function nowIso() { return new Date().toISOString(); }

export function nextIso(previous) {
  const now = Date.now();
  const prior = Date.parse(previous || "");
  return new Date(Number.isFinite(prior) && prior >= now ? prior + 1 : now).toISOString();
}

export function assertRole(membership, roles) {
  if (!roles.includes(membership.role)) throw new ApiError(403, "You do not have permission to perform this action.");
}

export async function resolveClinic(context) {
  const staff = context.data?.staff;
  if (!staff?.email || !staff?.role) throw new ApiError(401, "Please sign in to continue.");
  if (!context.env?.DB) throw new ApiError(503, "Patient services are temporarily unavailable.");
  const rows = await context.env.DB.prepare(`
    SELECT cs.clinic_id, cs.email, cs.role
    FROM clinic_staff cs
    JOIN clinics c ON c.clinic_id = cs.clinic_id AND c.archived_at IS NULL
    JOIN staff_members sm ON sm.email = cs.email COLLATE NOCASE AND sm.active = 1 AND sm.role = cs.role
    WHERE cs.email = ? COLLATE NOCASE AND cs.active = 1
    LIMIT 2
  `).bind(staff.email).all();
  const matches = rows?.results || rows || [];
  if (matches.length !== 1) throw new ApiError(403, "No unique active clinic membership is available for this account.");
  if (matches[0].role !== (staff.primaryRole ?? staff.role) || staff.clinic_id && staff.clinic_id !== matches[0].clinic_id) throw new ApiError(403, "Your clinic permissions must be synchronized before continuing.");
  const modules=grants(staff.role,staff.modules);
  if (!permitted({role:staff.role,modules},new URL(context.request.url),context.request.method))
    throw new ApiError(403,"Module access denied.");
  if (staff.sessionKey) {
    const live=await context.env.DB.prepare(`SELECT 1 FROM password_sessions s JOIN staff_accounts a
      ON a.email=s.email AND s.version=a.version WHERE s.token_hash=? AND s.version=? AND s.expires_at>unixepoch()
      AND a.temporary_until IS NULL`).bind(staff.sessionKey,staff.version).first();
    if (!live) throw new ApiError(401,"Please sign in again.");
  }
  return { clinicId:matches[0].clinic_id,email:matches[0].email,role:staff.role,modules,
    clinical:modules.includes("doctorView"), billing:modules.includes("invoiceView") };

}

export async function runPatientApi(context, handler) {
  const requestId = newId();
  try {
    const membership = await resolveClinic(context);
    return await handler({ context, db: context.env.DB, membership, requestId });
  } catch (cause) {
    if (cause instanceof ApiError) return error(cause.message, cause.status, requestId);
    if (/patient_mobile_in_use|patients.clinic_id, patients.phone_normalized/.test(String(cause?.message))) return error("An active patient already uses this mobile number.",409,requestId);
    // Never log request bodies, SQL errors, clinical data, or credentials.
    return error("Patient services are temporarily unavailable.", 503, requestId);
  }
}

export async function readJson(context) {
  const { request } = context;
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("Content-Type") || "")) {
    throw new ApiError(415, "Content-Type must be application/json.");
  }
  const origin = request.headers.get("Origin");
  if (!origin || origin === "null" || origin !== new URL(request.url).origin) {
    throw new ApiError(403, "The request origin is not allowed.");
  }
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    throw new ApiError(403, "The request origin is not allowed.");
  }
  const declared = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declared) && declared > BODY_LIMIT) throw new ApiError(413, "Request body is too large.");
  let body = "";
  try {
    if (request.body) {
      const reader = request.body.getReader();
      const chunks = [];
      let size = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > BODY_LIMIT) {
          await reader.cancel().catch(() => {});
          throw new ApiError(413, "Request body is too large.");
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
      body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    }
  } catch (cause) {
    if (cause instanceof ApiError) throw cause;
    throw new ApiError(400, "Provide a valid JSON request.");
  }
  let value;
  try { value = JSON.parse(body); } catch { throw new ApiError(400, "Provide a valid JSON request."); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "Provide a JSON object.");
  return value;
}

export function assertFields(input, allowed) {
  const unexpected = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unexpected.length) throw new ApiError(400, "The request contains unsupported fields.");
}

export function cleanText(value, field, max, { required = false } = {}) {
  if (value == null && !required) return null;
  if (typeof value !== "string") throw new ApiError(400, `${field} must be text.`);
  const result = value.trim();
  if ((!result && required) || result.length > max) throw new ApiError(400, `${field} is invalid.`);
  return result || null;
}

export function validateDate(value, field, { required = false } = {}) {
  if (value == null && !required) return null;
  if (typeof value !== "string" || !ISO_DATE.test(value)) throw new ApiError(400, `${field} must use YYYY-MM-DD format.`);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw new ApiError(400, `${field} is invalid.`);
  return value;
}

export function validateInt(value, field, min, max, { nullable = false } = {}) {
  if (nullable && value == null) return null;
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new ApiError(400, `${field} is invalid.`);
  return value;
}

export function validateTreatments(value, { required = false } = {}) {
  if (value == null && !required) return [];
  if (!Array.isArray(value) || (required && value.length === 0) || value.length > 100) {
    throw new ApiError(400, "Treatments must be a list of up to 100 items.");
  }
  return value.map((entry) => cleanText(entry, "Treatment", 120, { required: true }));
}

export function auditStatement(db, { clinicId, actorEmail, action, recordType, recordId, requestId, occurredAt }) {
  return db.prepare(`INSERT INTO audit_events
    (event_id, clinic_id, actor_email, action, record_type, record_id, request_id, occurred_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId(), clinicId, actorEmail, action, recordType, recordId, requestId, occurredAt);
}

export function allRows(result) { return result?.results || result || []; }

export function changed(result) { return Number(result?.meta?.changes || result?.changes || 0); }

export function pageParams(url) {
  const pageRaw = url.searchParams.get("page") || "1";
  const sizeRaw = url.searchParams.get("pageSize") || "25";
  if (!/^\d+$/.test(pageRaw) || !/^\d+$/.test(sizeRaw)) throw new ApiError(400, "Pagination values must be positive integers.");
  const page = Number(pageRaw);
  const pageSize = Number(sizeRaw);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new ApiError(400, "Pagination values are out of range.");
  }
  return { page, pageSize, offset: (page - 1) * pageSize };
}
