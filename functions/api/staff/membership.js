import { ApiError, assertFields, assertRole, json, readJson, runPatientApi } from "../../_shared/patient-api.js";
import { findSheetUser } from "../../_shared/google-sheet.js";
import { recordStaffAccessEvent, syncStaffCache } from "../../_shared/staff-cache.js";

export async function onRequestPost(context, dependencies = {}) {
  const findUser = dependencies.findSheetUser || findSheetUser;
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin"]);
    const input = await readJson(context);
    assertFields(input, ["email"]);
    const email = String(input.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new ApiError(400, "Enter a valid staff email address.");
    if (email === membership.email.toLowerCase()) throw new ApiError(409, "The administrator already has clinic access.");

    let user;
    try { user = await findUser(context.env, email); }
    catch { throw new ApiError(503, "Could not verify this staff member with the staff register."); }
    if (!user || !["doctor", "staff"].includes(user.role)) throw new ApiError(409, "Only an active registered doctor or staff member can receive clinic access.");

    const cache = await syncStaffCache(context.env, email, user, Math.floor(Date.now() / 1000), { source: "google_sheets" });
    if (!cache.active) throw new ApiError(409, "This account is locally blocked. An administrator must explicitly reactivate it first.");
    const otherMembership = await db.prepare(`SELECT COUNT(*) AS total FROM clinic_staff
      WHERE email = ? COLLATE NOCASE AND active = 1 AND clinic_id <> ?`).bind(email, membership.clinicId).first();
    if (Number(otherMembership?.total || 0) !== 0) throw new ApiError(409, "This account already has access to another clinic.");

    const now = new Date().toISOString();
    const grant = await db.prepare(`INSERT INTO clinic_staff (clinic_id, email, role, active, created_at, updated_at)
      SELECT ?, ?, ?, 1, ?, ?
      WHERE EXISTS (SELECT 1 FROM staff_members WHERE email = ? COLLATE NOCASE AND active = 1 AND role = ?)
        AND NOT EXISTS (SELECT 1 FROM staff_access_overrides WHERE email = ? COLLATE NOCASE AND forced_inactive = 1)
      ON CONFLICT(clinic_id, email) DO UPDATE SET role = excluded.role, active = 1, updated_at = excluded.updated_at
      RETURNING email`)
      .bind(membership.clinicId, email, user.role, now, now, email, user.role, email).first();
    if (!grant) throw new ApiError(409, "Staff status or role changed during membership setup. Reload and retry.");
    await recordStaffAccessEvent(context.env, {
      email,
      action: "clinic_membership_granted",
      source: "admin",
      newRole: user.role,
      newActive: 1,
      actorEmail: membership.email,
    });
    return json({ ok: true, clinicAccess: true }, 201, requestId);
  });
}
