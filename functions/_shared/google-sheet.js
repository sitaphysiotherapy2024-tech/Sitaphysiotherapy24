let accessToken = "";
let accessTokenUntil = 0;

function base64urlBytes(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64url(value) {
  return base64urlBytes(new TextEncoder().encode(value));
}

function pemBytes(pem) {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, "");
  const binary = atob(body);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function googleToken(env) {
  if (accessToken && Date.now() < accessTokenUntil) return accessToken;
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY) {
    throw new Error("Google service account is not configured");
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
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemBytes(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const jwt = unsigned + "." + base64urlBytes(new Uint8Array(signature));
  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
    signal: AbortSignal.timeout(10000),
  });
  const tokenData = await tokenResponse.json();
  if (!tokenResponse.ok || !tokenData.access_token) throw new Error("Google authorization failed");
  accessToken = tokenData.access_token;
  accessTokenUntil = Date.now() + (Number(tokenData.expires_in || 3600) - 60) * 1000;
  return accessToken;
}

async function sheetRequest(env, range, options = {}, action = "") {
  if (!env.GOOGLE_SHEET_ID) throw new Error("Google Sheet ID is not configured");
  const [a1Range, query] = range.split("?");
  const url = "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(env.GOOGLE_SHEET_ID) + "/values/" + encodeURIComponent(a1Range) + (action ? ":" + action : "") + (query ? "?" + query : "");
  const result = await fetch(url, {
    ...options,
    headers: { Authorization: "Bearer " + await googleToken(env), "Content-Type": "application/json", ...(options.headers || {}) },
    signal: options.signal || AbortSignal.timeout(10000),
  });
  const data = await result.json().catch(() => ({}));
  if (!result.ok) throw new Error("Google Sheets request failed: " + (data.error?.message || result.status));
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

export async function listSheetUsers(env) {
  const data = await sheetRequest(env, "Users!A2:H");
  return (data.values || []).map((row, index) => mapUser(row, index + 2)).filter((user) => user.email);
}

export async function findSheetUser(env, email) {
  const normalized = email.trim().toLowerCase();
  return (await listSheetUsers(env)).find((user) => user.email === normalized && ["admin", "doctor", "staff"].includes(user.role) && user.status === "active") || null;
}

export async function upsertSheetUser(env, user) {
  const users = await listSheetUsers(env);
  const existing = users.find((entry) => entry.email === user.email);
  const timestamp = new Date().toISOString().slice(0, 10);
  const userId = existing?.userId || "SIT" + String(Math.max(0, ...users.map((entry) => Number(entry.userId.replace(/^SIT/i, "")) || 0)) + 1).padStart(3, "0");
  const row = [userId, user.fullName, user.email, user.mobile || existing?.mobile || "", user.role, user.status || "Active", existing?.createdDate || timestamp, timestamp];
  if (existing) {
    await sheetRequest(env, "Users!A" + existing.rowNumber + ":H" + existing.rowNumber + "?valueInputOption=RAW", {
      method: "PUT",
      body: JSON.stringify({ values: [row], majorDimension: "ROWS" }),
    });
  } else {
    await sheetRequest(env, "Users!A:H?valueInputOption=RAW", {
      method: "POST",
      body: JSON.stringify({ values: [row], majorDimension: "ROWS" }),
    }, "append");
  }
  return mapUser(row, existing?.rowNumber || users.length + 2);
}
