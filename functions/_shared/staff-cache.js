import { newId } from "./patient-api.js";
import { logAuthDiagnostic, requestCorrelationId } from "./diagnostics.js";

function isoDate() {
  return new Date().toISOString().slice(0, 10);
}

const VALID_ROLES = new Set(["admin", "doctor", "staff"]);

function auditInsert(db, { email, action, source, oldRole = null, newRole = null, oldActive = null, newActive = null, actorEmail = null, occurredAt }) {
  return db.prepare(`INSERT INTO staff_access_audit_events
    (event_id, email, action, source, old_role, new_role, old_active, new_active, actor_email, occurred_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId(), email, action, source, oldRole, newRole, oldActive, newActive, actorEmail, occurredAt);
}

export async function recordStaffAccessEvent(env, event) {
  await auditInsert(env.DB, { ...event, occurredAt: event.occurredAt || new Date().toISOString() }).run();
}

async function syncStaffCacheInternal(env, email, user, now = Math.floor(Date.now() / 1000), options = {}) {
  const normalized = email.trim().toLowerCase();
  const db = env.DB;
  const source = options.source === "admin" ? "admin" : "google_sheets";
  const actorEmail = options.actorEmail || null;
  const existing = await db.prepare(
    "SELECT role, active FROM staff_members WHERE email = ? COLLATE NOCASE",
  ).bind(normalized).first();
  const override = await db.prepare(
    "SELECT forced_inactive FROM staff_access_overrides WHERE email = ? COLLATE NOCASE",
  ).bind(normalized).first();
  const approved = user && String(user.status || "active").toLowerCase() === "active" && VALID_ROLES.has(user.role);
  const date = isoDate();

  // A local administrator deactivation remains authoritative until an
  // administrator explicitly reactivates the Sheet row through this app.
  if (!approved || override?.forced_inactive === 1) {
    if (!existing) return { roleChanged: false, active: false, blocked: Boolean(override) };
    const changed = existing.active !== 0;
    const statements = [];
    if (changed) statements.push(auditInsert(db, {
      email: normalized,
      action: source === "google_sheets" ? "sync_deactivated" : "deactivated",
      source,
      oldRole: existing.role,
      newRole: existing.role,
      oldActive: existing.active,
      newActive: 0,
      actorEmail,
      occurredAt: new Date(now * 1000).toISOString(),
    }));
    statements.push(db.prepare(`UPDATE staff_members SET active = 0, updated_at = ?, last_synced_at = ?, sync_lease_until = 0
      WHERE email = ? COLLATE NOCASE`).bind(date, now, normalized));
    statements.push(db.prepare(`UPDATE clinic_staff SET active = 0, updated_at = ?
      WHERE email = ? COLLATE NOCASE AND active <> 0`).bind(date, normalized));
    statements.push(db.prepare("DELETE FROM staff_sessions WHERE email = ? COLLATE NOCASE").bind(normalized));
    await db.batch(statements);
    return { roleChanged: false, active: false, blocked: Boolean(override) };
  }

  const roleChanged = Boolean(existing && existing.role !== user.role);
  const reactivated = Boolean(existing && existing.active !== 1);
  const statements = [];
  if (roleChanged || reactivated) statements.push(auditInsert(db, {
    email: normalized,
    action: roleChanged ? "role_changed" : "reactivated",
    source,
    oldRole: existing.role,
    newRole: user.role,
    oldActive: existing.active,
    newActive: 1,
    actorEmail,
    occurredAt: new Date(now * 1000).toISOString(),
  }));
  const created = user.createdDate || date;
  statements.push(db.prepare(`INSERT INTO staff_members
    (email, full_name, role, active, created_at, updated_at, last_synced_at, sync_lease_until)
    VALUES (?, ?, ?, 1, ?, ?, ?, 0)
    ON CONFLICT(email) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, active = 1,
      updated_at = excluded.updated_at, last_synced_at = excluded.last_synced_at, sync_lease_until = 0`)
    .bind(normalized, user.fullName, user.role, created, date, now));
  if (!existing) statements.push(auditInsert(db, {
    email: normalized,
    action: "registered",
    source,
    newRole: user.role,
    newActive: 1,
    actorEmail,
    occurredAt: new Date(now * 1000).toISOString(),
  }));
  // A role/status transition never silently restores clinic access. Keep the
  // membership role synchronized but inactive until an admin explicitly grants it.
  if (roleChanged || reactivated) {
    statements.push(db.prepare(`UPDATE clinic_staff SET role = ?, active = 0, updated_at = ?
      WHERE email = ? COLLATE NOCASE`).bind(user.role, date, normalized));
    statements.push(db.prepare("DELETE FROM staff_sessions WHERE email = ? COLLATE NOCASE").bind(normalized));
  }
  await db.batch(statements);
  return { roleChanged, active: true, blocked: false };
}

export async function syncStaffCache(env, email, user, now = Math.floor(Date.now() / 1000), options = {}) {
  const requestId = requestCorrelationId(null, options.requestId);
  try {
    const result = await syncStaffCacheInternal(env, email, user, now, options);
    logAuthDiagnostic("STAFF_CACHE_SYNC_SUCCESS", requestId);
    return result;
  } catch {
    logAuthDiagnostic("STAFF_CACHE_SYNC_FAILED", requestId);
    throw new Error("Staff cache synchronization failed");
  }
}

export async function deactivateStaffCache(env, user, actorEmail, now = Math.floor(Date.now() / 1000), action = "deactivation_requested") {
  const email = user.email.trim().toLowerCase();
  const existing = await env.DB.prepare("SELECT role, active FROM staff_members WHERE email = ? COLLATE NOCASE").bind(email).first();
  const date = isoDate();
  const occurredAt = new Date(now * 1000).toISOString();
  const statements = [
    env.DB.prepare(`INSERT INTO staff_access_overrides (email, forced_inactive, actor_email, occurred_at)
      VALUES (?, 1, ?, ?) ON CONFLICT(email) DO UPDATE SET forced_inactive = 1, actor_email = excluded.actor_email, occurred_at = excluded.occurred_at`)
      .bind(email, actorEmail, occurredAt),
    auditInsert(env.DB, {
      email,
      action,
      source: "admin",
      oldRole: existing?.role ?? null,
      newRole: user.role,
      oldActive: existing?.active ?? 0,
      newActive: 0,
      actorEmail,
      occurredAt,
    }),
    env.DB.prepare(`INSERT INTO staff_members
      (email, full_name, role, active, created_at, updated_at, last_synced_at, sync_lease_until)
      VALUES (?, ?, ?, 0, ?, ?, ?, 0)
      ON CONFLICT(email) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, active = 0,
        updated_at = excluded.updated_at, last_synced_at = excluded.last_synced_at, sync_lease_until = 0`)
      .bind(email, user.fullName, user.role, user.createdDate || date, date, now),
    env.DB.prepare("UPDATE clinic_staff SET role = ?, active = 0, updated_at = ? WHERE email = ? COLLATE NOCASE")
      .bind(user.role, date, email),
    env.DB.prepare("DELETE FROM staff_sessions WHERE email = ? COLLATE NOCASE").bind(email),
  ];
  await env.DB.batch(statements);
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
