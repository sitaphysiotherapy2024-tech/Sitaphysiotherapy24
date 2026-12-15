import { ApiError, allRows, assertFields, assertRole, json, readJson, runPatientApi } from "../_shared/patient-api.js";
import { listSheetUsers, upsertSheetUser } from "../_shared/google-sheet.js";
import { deactivateStaffCache, recordStaffAccessEvent, syncStaffCache } from "../_shared/staff-cache.js";

function sheetStaff(user) {
  return {
    email: user.email,
    full_name: user.fullName,
    role: user.role,
    active: user.status === "active" ? 1 : 0,
    created_at: user.createdDate,
  };
}

function safeError(cause, fallback) {
  return cause instanceof ApiError ? cause : new ApiError(503, fallback);
}

async function loadStaff(context, dependencies = {}) {
  const getUsers = dependencies.listSheetUsers || listSheetUsers;
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin"]);
    let users;
    try { users = await getUsers(context.env); }
    catch (cause) { throw safeError(cause, "Could not read the staff register from Google Sheets."); }
    const beforeSync = allRows(await db.prepare(`SELECT cs.email, sm.role AS cache_role, sm.active AS cache_active
      FROM clinic_staff cs LEFT JOIN staff_members sm ON sm.email = cs.email COLLATE NOCASE
      WHERE cs.clinic_id = ? AND cs.active = 1`).bind(membership.clinicId).all());
    for (const cached of beforeSync) {
      const current = users.find((user) => user.email.toLowerCase() === cached.email.toLowerCase() && user.status === "active");
      if (!current || cached.cache_active !== 1 || cached.cache_role !== current.role) {
        await syncStaffCache(context.env, cached.email, current || null, Math.floor(Date.now() / 1000), { source: "google_sheets" });
      }
    }
    const accessRows = allRows(await db.prepare(`SELECT cs.email, cs.role, cs.active, sm.role AS cache_role, sm.active AS cache_active,
      EXISTS (SELECT 1 FROM staff_access_overrides o WHERE o.email = cs.email COLLATE NOCASE) AS blocked
      FROM clinic_staff cs LEFT JOIN staff_members sm ON sm.email = cs.email COLLATE NOCASE
      WHERE cs.clinic_id = ?`).bind(membership.clinicId).all());
    const access = new Map(accessRows.map((row) => [row.email.toLowerCase(), row]));
    const staff = users.map((user) => {
      const cached = access.get(user.email.toLowerCase());
      const sheetActive = user.status === "active" && ["admin", "doctor", "staff"].includes(user.role);
      return {
        ...sheetStaff(user),
        clinicAccess: Boolean(sheetActive && cached?.active === 1 && cached?.cache_active === 1
          && cached?.role === user.role && cached?.cache_role === user.role && !cached?.blocked),
        accessBlocked: Boolean(cached?.blocked || cached?.cache_active === 0),
      };
    });
    return json({ staff }, 200, requestId);
  });
}

export async function onRequestGet(context, dependencies = {}) {
  return loadStaff(context, dependencies);
}

export async function onRequestPost(context, dependencies = {}) {
  const getUsers = dependencies.listSheetUsers || listSheetUsers;
  const saveUser = dependencies.upsertSheetUser || upsertSheetUser;
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin"]);
    const input = await readJson(context);
    assertFields(input, ["email", "fullName", "mobile", "role"]);
    const email = String(input.email || "").trim().toLowerCase();
    const fullName = String(input.fullName || "").trim();
    const role = String(input.role || "").toLowerCase();
    const mobile = String(input.mobile || "").trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new ApiError(400, "Enter a valid staff email address.");
    if (!fullName || fullName.length > 100) throw new ApiError(400, "Enter a name up to 100 characters.");
    if (mobile.length > 20) throw new ApiError(400, "Enter a valid mobile number.");
    if (role !== "doctor" && role !== "staff") throw new ApiError(400, "Choose Doctor or Clinic staff.");

    try {
      const users = await getUsers(context.env);
      const existing = users.find((user) => user.email.toLowerCase() === email);
      if (existing?.role === "admin") throw new ApiError(409, "Administrator accounts cannot be changed from this form.");
      if (existing && (existing.role !== role || existing.status !== "active")) {
        // Block the old authorization before a role change/reactivation write.
        // If Sheets succeeds but its response is lost, stale cache cannot keep
        // the old role or silently restore the account.
        await deactivateStaffCache(context.env, existing, membership.email, Math.floor(Date.now() / 1000), "role_change_pending");
      }
      const user = await saveUser(context.env, { email, fullName, mobile, role, status: "Active" });
      // Successful explicit activation in the admin UI is the only operation
      // that clears a failed-deactivation deny override.
      await db.prepare("DELETE FROM staff_access_overrides WHERE email = ? COLLATE NOCASE").bind(email).run();
      const synchronized = await syncStaffCache(context.env, email, user, Math.floor(Date.now() / 1000), {
        source: "admin", actorEmail: membership.email,
      });
      if (!synchronized.active) throw new ApiError(503, "Staff access remains blocked until synchronization succeeds.");
      return json({ ok: true, email, fullName, role, clinicAccessRequired: true }, 201, requestId);
    } catch (cause) {
      if (cause instanceof ApiError) throw cause;
      throw new ApiError(503, "Could not update the Google Sheet staff register.");
    }
  });
}

export async function onRequestDelete(context, dependencies = {}) {
  const getUsers = dependencies.listSheetUsers || listSheetUsers;
  const saveUser = dependencies.upsertSheetUser || upsertSheetUser;
  return runPatientApi(context, async ({ membership, requestId }) => {
    assertRole(membership, ["admin"]);
    const origin = context.request.headers.get("Origin");
    if (!origin || origin !== new URL(context.request.url).origin) throw new ApiError(403, "The request origin is not allowed.");
    const email = String(new URL(context.request.url).searchParams.get("email") || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new ApiError(400, "A valid staff email is required.");
    if (email === membership.email.toLowerCase()) throw new ApiError(409, "You cannot deactivate your own administrator account.");
    try {
      const users = await getUsers(context.env);
      const user = users.find((entry) => entry.email.toLowerCase() === email);
      if (!user) throw new ApiError(404, "Staff account was not found.");
      if (user.role === "admin") throw new ApiError(409, "Administrator accounts cannot be deactivated from this form.");

      // Revoke D1 access and sessions first. A failed Sheets update leaves a
      // durable local deny override so a later sync cannot reactivate access.
      await deactivateStaffCache(context.env, user, membership.email, Math.floor(Date.now() / 1000));
      try {
        await saveUser(context.env, { email, fullName: user.fullName, mobile: user.mobile, role: user.role, status: "Inactive" });
      } catch {
        throw new ApiError(503, "Access was blocked locally, but the staff register update needs an administrator retry.");
      }
      await recordStaffAccessEvent(context.env, {
        email,
        action: "deactivated",
        source: "admin",
        oldRole: user.role,
        newRole: user.role,
        oldActive: 1,
        newActive: 0,
        actorEmail: membership.email,
      });
      return json({ ok: true }, 200, requestId);
    } catch (cause) {
      if (cause instanceof ApiError) throw cause;
      throw new ApiError(503, "Could not deactivate this staff account.");
    }
  });
}
