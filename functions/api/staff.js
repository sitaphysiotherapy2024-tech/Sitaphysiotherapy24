function jsonError(message, status) {
  return Response.json({ error: message }, { status });
}

function isAdmin(context) {
  return context.data.staff && context.data.staff.role === "admin";
}

export async function onRequestGet(context) {
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  const result = await context.env.DB.prepare(
    "SELECT email, full_name, role, active, created_at FROM staff_members ORDER BY full_name COLLATE NOCASE",
  ).all();
  return Response.json({ staff: result.results || [] });
}

export async function onRequestPost(context) {
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  let input;
  try {
    input = await context.request.json();
  } catch {
    return jsonError("Provide a valid JSON request.", 400);
  }

  const email = String(input.email || "").trim().toLowerCase();
  const fullName = String(input.fullName || "").trim();
  const role = String(input.role || "");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return jsonError("Enter a valid staff email address.", 400);
  }
  if (!fullName || fullName.length > 100) {
    return jsonError("Enter a name up to 100 characters.", 400);
  }
  if (role !== "doctor" && role !== "staff") {
    return jsonError("Choose Doctor or Clinic staff.", 400);
  }

  const existing = await context.env.DB.prepare(
    "SELECT role FROM staff_members WHERE email = ? COLLATE NOCASE",
  )
    .bind(email)
    .first();
  if (existing && existing.role === "admin") {
    return jsonError("Administrator accounts cannot be changed from this form.", 409);
  }

  await context.env.DB.prepare(
    "INSERT INTO staff_members (email, full_name, role, active) VALUES (?, ?, ?, 1) " +
      "ON CONFLICT(email) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, active = 1, updated_at = CURRENT_TIMESTAMP",
  )
    .bind(email, fullName, role)
    .run();
  return Response.json({ ok: true, email, fullName, role }, { status: 201 });
}

export async function onRequestDelete(context) {
  if (!isAdmin(context)) return jsonError("Administrator access is required.", 403);
  const email = String(new URL(context.request.url).searchParams.get("email") || "")
    .trim()
    .toLowerCase();
  if (!email) return jsonError("A staff email is required.", 400);
  if (email === context.data.staff.email.toLowerCase()) {
    return jsonError("You cannot deactivate your own administrator account.", 409);
  }
  const existing = await context.env.DB.prepare(
    "SELECT role FROM staff_members WHERE email = ? COLLATE NOCASE",
  )
    .bind(email)
    .first();
  if (existing && existing.role === "admin") {
    return jsonError("Administrator accounts cannot be deactivated from this form.", 409);
  }
  await context.env.DB.prepare(
    "UPDATE staff_members SET active = 0, updated_at = CURRENT_TIMESTAMP WHERE email = ? COLLATE NOCASE",
  )
    .bind(email)
    .run();
  return Response.json({ ok: true, email });
}
