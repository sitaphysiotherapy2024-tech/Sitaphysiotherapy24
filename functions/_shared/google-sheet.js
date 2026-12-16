import { logAuthDiagnostic, requestCorrelationId } from "./diagnostics.js";

let accessToken = "";
let accessTokenUntil = 0;

const USERS_HEADERS = ["User_ID", "Full_Name", "Email", "Mobile", "Role", "Status", "Created_Date", "Updated_Date"];

function base64urlBytes(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64url(value) {
  return base64urlBytes(new TextEncoder().encode(value));
}

export function parsePkcs8Pem(pem) {
  if (typeof pem !== "string") throw new Error("Invalid PKCS#8 PEM");
  const normalized = pem.replace(/\\n/g, "\n").replace(/\r\n?/g, "\n").trim();
  const match = normalized.match(/^-----BEGIN PRIVATE KEY-----\s*([A-Za-z0-9+/=\s]+?)\s*-----END PRIVATE KEY-----$/);
  if (!match || normalized.indexOf("-----BEGIN PRIVATE KEY-----") !== normalized.lastIndexOf("-----BEGIN PRIVATE KEY-----") ||
      normalized.indexOf("-----END PRIVATE KEY-----") !== normalized.lastIndexOf("-----END PRIVATE KEY-----")) {
    throw new Error("Invalid PKCS#8 PEM");
  }
  const body = match[1].replace(/\s/g, "");
  if (!body || body.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body)) {
    throw new Error("Invalid PKCS#8 PEM");
  }
  let binary;
  try { binary = atob(body); } catch { throw new Error("Invalid PKCS#8 PEM"); }
  if (!binary.length) throw new Error("Invalid PKCS#8 PEM");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function googleToken(env, requestId) {
  if (accessToken && Date.now() < accessTokenUntil) return accessToken;
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    logAuthDiagnostic("GOOGLE_CONFIG_MISSING", requestId);
    throw new Error("Google authentication is not configured");
  }

  let der;
  try {
    der = parsePkcs8Pem(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY);
  } catch {
    logAuthDiagnostic("GOOGLE_PRIVATE_KEY_INVALID", requestId);
    throw new Error("Google private key is invalid");
  }

  let key;
  try {
    key = await crypto.subtle.importKey(
      "pkcs8",
      der,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  } catch {
    logAuthDiagnostic("GOOGLE_PRIVATE_KEY_INVALID", requestId);
    throw new Error("Google private key is invalid");
  }

  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(JSON.stringify({
    iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = header + "." + claims;
  let signature;
  try {
    signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  } catch {
    logAuthDiagnostic("GOOGLE_JWT_SIGNING_FAILED", requestId);
    throw new Error("Google token signing failed");
  }
  const jwt = unsigned + "." + base64urlBytes(new Uint8Array(signature));

  let tokenResponse;
  try {
    tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    logAuthDiagnostic("GOOGLE_TOKEN_REQUEST_FAILED", requestId);
    throw new Error("Google token request failed");
  }

  let tokenData;
  try { tokenData = await tokenResponse.json(); } catch { tokenData = null; }
  if (!tokenResponse.ok || !tokenData?.access_token) {
    logAuthDiagnostic("GOOGLE_TOKEN_REQUEST_FAILED", requestId, tokenResponse.status);
    throw new Error("Google token request failed");
  }
  accessToken = tokenData.access_token;
  accessTokenUntil = Date.now() + (Number(tokenData.expires_in || 3600) - 60) * 1000;
  return accessToken;
}

async function sheetRequest(env, range, options = {}, action = "", context = {}) {
  const requestId = requestCorrelationId(null, context.requestId);
  if (!env.GOOGLE_SHEET_ID) {
    logAuthDiagnostic("GOOGLE_CONFIG_MISSING", requestId);
    throw new Error("Google Sheet configuration is missing");
  }
  const [a1Range, query] = range.split("?");
  const url = "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(env.GOOGLE_SHEET_ID) + "/values/" + encodeURIComponent(a1Range) + (action ? ":" + action : "") + (query ? "?" + query : "");
  let result;
  try {
    result = await fetch(url, {
      ...options,
      headers: { Authorization: "Bearer " + await googleToken(env, requestId), "Content-Type": "application/json", ...(options.headers || {}) },
      signal: options.signal || AbortSignal.timeout(10000),
    });
  } catch (error) {
    // Google auth failures already have a more specific diagnostic category.
    if (error?.message === "Google token request failed" || error?.message === "Google private key is invalid" ||
        error?.message === "Google token signing failed" || error?.message === "Google authentication is not configured") throw error;
    logAuthDiagnostic("GOOGLE_SHEET_READ_FAILED", requestId);
    throw new Error("Google Sheets read failed");
  }
  const data = await result.json().catch(() => null);
  if (!result.ok) {
    const category = result.status === 403 ? "GOOGLE_SHEET_ACCESS_DENIED" : result.status === 404 ? "GOOGLE_SHEET_NOT_FOUND" : "GOOGLE_SHEET_READ_FAILED";
    const error = data?.error;
    // Prefer specific ErrorInfo reasons over legacy errors and generic status.
    const reasons = [error?.details, error?.errors]
      .flatMap((entries) => Array.isArray(entries) ? entries.map((entry) => entry?.reason) : []);
    logAuthDiagnostic(category, requestId, result.status, [...reasons, error?.status]);
    throw new Error("Google Sheets read failed");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    logAuthDiagnostic("GOOGLE_SHEET_INVALID_STRUCTURE", requestId, result.status);
    throw new Error("Google Sheets response is invalid");
  }
  return data;
}

function mapUser(row, rowNumber) {
  return {
    userId: String(row[0] || ""),
    fullName: String(row[1] || ""),
    email: String(row[2] || "").trim().toLowerCase(),
    mobile: String(row[3] || ""),
    role: String(row[4] || "").trim().toLowerCase(),
    status: String(row[5] || "").trim().toLowerCase(),
    createdDate: String(row[6] || ""),
    updatedDate: String(row[7] || ""),
    rowNumber,
  };
}

export async function listSheetUsers(env, context = {}) {
  const requestId = requestCorrelationId(null, context.requestId);
  const data = await sheetRequest(env, "Users!A1:H", {}, "", { requestId });
  const values = data.values;
  const headers = Array.isArray(values?.[0]) ? values[0].map((value) => String(value || "").trim().toLowerCase()) : [];
  const expectedHeaders = USERS_HEADERS.map((value) => value.toLowerCase());
  if (!Array.isArray(values) || headers.length !== expectedHeaders.length || headers.some((value, index) => value !== expectedHeaders[index])) {
    logAuthDiagnostic("GOOGLE_SHEET_INVALID_STRUCTURE", requestId);
    throw new Error("Google Users worksheet structure is invalid");
  }
  const rows = values.slice(1);
  if (rows.some((row) => !Array.isArray(row) || row.length > 8 || (row[2] && row.length < 6))) {
    logAuthDiagnostic("GOOGLE_SHEET_INVALID_STRUCTURE", requestId);
    throw new Error("Google Users worksheet structure is invalid");
  }
  return rows.map((row, index) => mapUser(row, index + 2)).filter((user) => user.email);
}

export async function findSheetUser(env, email, context = {}) {
  const requestId = requestCorrelationId(null, context.requestId);
  const normalized = email.trim().toLowerCase();
  const user = (await listSheetUsers(env, { requestId })).find((entry) => entry.email === normalized && ["admin", "doctor", "staff"].includes(entry.role) && entry.status === "active") || null;
  if (!user) logAuthDiagnostic("STAFF_NOT_ELIGIBLE", requestId);
  return user;
}

export async function upsertSheetUser(env, user, context = {}) {
  const requestId = requestCorrelationId(null, context.requestId);
  const users = await listSheetUsers(env, { requestId });
  const existing = users.find((entry) => entry.email === user.email);
  const timestamp = new Date().toISOString().slice(0, 10);
  const userId = existing?.userId || "SIT" + String(Math.max(0, ...users.map((entry) => Number(entry.userId.replace(/^SIT/i, "")) || 0)) + 1).padStart(3, "0");
  const row = [userId, user.fullName, user.email, user.mobile || existing?.mobile || "", user.role, user.status || "Active", existing?.createdDate || timestamp, timestamp];
  if (existing) {
    await sheetRequest(env, "Users!A" + existing.rowNumber + ":H" + existing.rowNumber + "?valueInputOption=RAW", {
      method: "PUT",
      body: JSON.stringify({ values: [row], majorDimension: "ROWS" }),
    }, "", { requestId });
  } else {
    await sheetRequest(env, "Users!A:H?valueInputOption=RAW", {
      method: "POST",
      body: JSON.stringify({ values: [row], majorDimension: "ROWS" }),
    }, "append", { requestId });
  }
  return mapUser(row, existing?.rowNumber || users.length + 2);
}
