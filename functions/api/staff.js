import { jsonError } from "../_shared/auth.js";
import { listSheetUsers, upsertSheetUser } from "../_shared/google-sheet.js";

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

export async function onRequestGet(context) {
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  try {
    const staff = await listSheetUsers(context.env).then((users) => users.map(sheetStaff));
    return Response.json({ staff }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("Could not read the staff register from Google Sheets.", 503);
  }
}

export async function onRequestPost(context) {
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
    const users = await listSheetUsers(context.env);
    const existing = users.find((user) => user.email === email);
    if (existing?.role === "admin") return jsonError("Administrator accounts cannot be changed from this form.", 409);
    const user = await upsertSheetUser(context.env, { email, fullName, mobile, role, status: "Active" });
    const today = new Date().toISOString().slice(0, 10);
    await context.env.DB.prepare(
      "INSERT INTO staff_members (email, full_name, role, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(email) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, active = 1, updated_at = excluded.updated_at",
    ).bind(user.email, user.fullName, user.role, today, today).run();
    return Response.json({ ok: true, email, fullName, role }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("Could not update the Google Sheet staff register.", 503);
  }
}

export async function onRequestDelete(context) {
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  const email = String(new URL(context.request.url).searchParams.get("email") || "").trim().toLowerCase();
  if (!email) return jsonError("A staff email is required.", 400);
  if (email === context.data.staff.email.toLowerCase()) return jsonError("You cannot deactivate your own administrator account.", 409);
  try {
    const users = await listSheetUsers(context.env);
    const user = users.find((entry) => entry.email === email);
    if (!user) return jsonError("Staff account was not found.", 404);
    if (user.role === "admin") return jsonError("Administrator accounts cannot be deactivated from this form.", 409);
    await context.env.DB.prepare("UPDATE staff_members SET active = 0, updated_at = CURRENT_TIMESTAMP WHERE email = ? COLLATE NOCASE").bind(email).run();
    await upsertSheetUser(context.env, { email, fullName: user.fullName, mobile: user.mobile, role: user.role, status: "Inactive" });
    return Response.json({ ok: true, email }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return jsonError("Could not deactivate this staff account.", 503);
  }
}
