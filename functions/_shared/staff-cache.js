function isoDate() {
  return new Date().toISOString().slice(0, 10);
}

export async function syncStaffCache(env, email, user, now = Math.floor(Date.now() / 1000)) {
  const normalized = email.trim().toLowerCase();
  const existing = await env.DB.prepare(
    "SELECT role, active FROM staff_members WHERE email = ? COLLATE NOCASE",
  ).bind(normalized).first();

  if (!user) {
    if (existing) {
      await env.DB.prepare(
        "UPDATE staff_members SET active = 0, updated_at = ?, last_synced_at = ?, sync_lease_until = 0 WHERE email = ? COLLATE NOCASE",
      ).bind(isoDate(), now, normalized).run();
      await env.DB.prepare("DELETE FROM staff_sessions WHERE email = ? COLLATE NOCASE").bind(normalized).run();
    }
    return { roleChanged: false, active: false };
  }

  const roleChanged = Boolean(existing && existing.role !== user.role);
  const date = isoDate();
  await env.DB.prepare(
    "INSERT INTO staff_members (email, full_name, role, active, created_at, updated_at, last_synced_at, sync_lease_until) VALUES (?, ?, ?, 1, ?, ?, ?, 0) ON CONFLICT(email) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, active = 1, updated_at = excluded.updated_at, last_synced_at = excluded.last_synced_at, sync_lease_until = 0",
  ).bind(user.email, user.fullName, user.role, user.createdDate || date, date, now).run();

  if (roleChanged) {
    await env.DB.prepare("DELETE FROM staff_sessions WHERE email = ? COLLATE NOCASE").bind(normalized).run();
  }
  return { roleChanged, active: true };
}

export async function claimStaffSync(env, email, now) {
  const result = await env.DB.prepare(
    "UPDATE staff_members SET sync_lease_until = ? WHERE email = ? COLLATE NOCASE AND active = 1 AND last_synced_at <= ? AND sync_lease_until <= ?",
  ).bind(now + 30, email, now - 300, now).run();
  return result.meta?.changes === 1;
}

export async function deferStaffSync(env, email, retryAfter) {
  await env.DB.prepare(
    "UPDATE staff_members SET sync_lease_until = ? WHERE email = ? COLLATE NOCASE",
  ).bind(retryAfter, email).run();
}
