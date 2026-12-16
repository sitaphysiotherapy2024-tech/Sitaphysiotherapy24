export async function onRequestGet(context) {
  const staff = context.data.staff;
  if (!staff) return Response.json({ error: "Not authorized" }, { status: 403 });
  return Response.json({ email: staff.email, fullName: staff.full_name, role: staff.role, modules: staff.modules }, {
    headers: { "Cache-Control": "no-store" },
  });
}
