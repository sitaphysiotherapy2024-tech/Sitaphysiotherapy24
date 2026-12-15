import { jsonError } from "../_shared/auth.js";
import { listSheetUsers, upsertSheetUser } from "../_shared/google-sheet.js";
import { syncStaffCache } from "../_shared/staff-cache.js";

function isAdmin(context) {
  return context.data.staff?.role === "admin";
}

function sheetStaff(user) {
  return {
    email: user.email,
    full_name: user.fullName,
    role: user.role,
    active: user.status === "active" ? 1 : 0,
    created_at: user.createdDate,
  };
}

export async function onRequestGet(context, dependencies = {}) {
  const getUsers = dependencies.listSheetUsers || listSheetUsers;
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  try {
    const staff = await getUsers(context.env).then((users) => users.map(sheetStaff));
    return Response.json({ staff }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("Could not read the staff register from Google Sheets.", 503);
  }
}

export async function onRequestPost(context, dependencies = {}) {
  const getUsers = dependencies.listSheetUsers || listSheetUsers;
  const saveUser = dependencies.upsertSheetUser || upsertSheetUser;
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  let input;
  try { input = await context.request.json(); } catch { return jsonError("Provide a valid JSON request.", 400); }

  const email = String(input.email || "").trim().toLowerCase();
  const fullName = String(input.fullName || "").trim();
  const role = String(input.role || "").toLowerCase();
  const mobile = String(input.mobile || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return jsonError("Enter a valid staff email address.", 400);
  if (!fullName || fullName.length > 100) return jsonError("Enter a name up to 100 characters.", 400);
  if (mobile.length > 20) return jsonError("Enter a valid mobile number.", 400);
  if (role !== "doctor" && role !== "staff") return jsonError("Choose Doctor or Clinic staff.", 400);

  try {
    const users = await getUsers(context.env);
    const existing = users.find((user) => user.email === email);
    if (existing?.role === "admin") return jsonError("Administrator accounts cannot be changed from this form.", 409);
    const user = await saveUser(context.env, { email, fullName, mobile, role, status: "Active" });
    await syncStaffCache(context.env, user.email, user, Math.floor(Date.now() / 1000));
    return Response.json({ ok: true, email, fullName, role }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("Could not update the Google Sheet staff register.", 503);
  }
}

export async function onRequestDelete(context, dependencies = {}) {
  const getUsers = dependencies.listSheetUsers || listSheetUsers;
  const saveUser = dependencies.upsertSheetUser || upsertSheetUser;
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  const email = String(new URL(context.request.url).searchParams.get("email") || "").trim().toLowerCase();
  if (!email) return jsonError("A staff email is required.", 400);
  if (email === context.data.staff.email.toLowerCase()) return jsonError("You cannot deactivate your own administrator account.", 409);
  try {
    const users = await getUsers(context.env);
    const user = users.find((entry) => entry.email === email);
    if (!user) return jsonError("Staff account was not found.", 404);
    if (user.role === "admin") return jsonError("Administrator accounts cannot be deactivated from this form.", 409);
    await syncStaffCache(context.env, email, null, Math.floor(Date.now() / 1000));
    await saveUser(context.env, { email, fullName: user.fullName, mobile: user.mobile, role: user.role, status: "Inactive" });
    return Response.json({ ok: true, email }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("Could not deactivate this staff account.", 503);
  }
}
