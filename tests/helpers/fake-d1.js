export class FakeD1 {
  constructor() {
    this.challenges = new Map();
    this.sessions = new Map();
    this.staff = new Map();
    this.requestLimits = new Map();
    this.authRequestLimits = new Map();
    this.emailRequestLimits = new Map();
    this.overrides = new Map();
    this.memberships = new Map();
    this.staffAudit = [];
    this.queryCount = 0;
  }

  prepare(sql) {
    const db = this;
    return {
      values: [],
      sql,
      bind(...values) { this.values = values; return this; },
      async first() { db.queryCount++; return db.execute(sql, this.values, "first"); },
      async all() { db.queryCount++; const value = db.execute(sql, this.values, "all"); return { results: Array.isArray(value) ? value : value ? [value] : [] }; },
      async run() { db.queryCount++; return db.execute(sql, this.values, "run"); },
    };
  }

  async batch(statements) {
    const results = [];
    for (const statement of statements) {
      this.queryCount++;
      const returning = /\breturning\b/i.test(statement.sql);
      const value = this.execute(statement.sql, statement.values, returning ? "all" : "run");
      results.push(returning ? { results: Array.isArray(value) ? value : value ? [value] : [] } : (value || { meta: { changes: 0 } }));
    }
    return results;
  }

  execute(sql, p, mode) {
    const q = sql.replace(/\s+/g, " ").trim().toLowerCase();
    if (q.startsWith("insert into auth_request_limits")) {
      const [scope, subjectHash, windowStart, limit] = p;
      const key = `${scope}:${subjectHash}`;
      const old = this.authRequestLimits.get(key);
      if (old && old.windowStart === windowStart && old.count >= limit) return null;
      if (old && old.windowStart > windowStart) return null;
      const count = !old || old.windowStart < windowStart ? 1 : old.count + 1;
      this.authRequestLimits.set(key, { windowStart, count });
      return { subject_hash: subjectHash };
    }
    if (q.startsWith("insert into otp_email_request_limits")) {
      const [emailHash, now] = p;
      const old = this.emailRequestLimits.get(emailHash);
      if (old != null && old > now - 60) return null;
      this.emailRequestLimits.set(emailHash, now);
      return { email_hash: emailHash };
    }
    if (q.startsWith("delete from otp_email_request_limits")) {
      let changes = 0;
      for (const [hash, last] of this.emailRequestLimits) if (last < p[0]) { this.emailRequestLimits.delete(hash); changes++; }
      return { meta: { changes } };
    }
    if (q.startsWith("delete from auth_request_limits")) {
      let changes = 0;
      for (const [key, row] of this.authRequestLimits) if (row.windowStart < p[0]) { this.authRequestLimits.delete(key); changes++; }
      return { meta: { changes } };
    }
    if (q.startsWith("select forced_inactive from staff_access_overrides")) {
      const row = this.overrides.get(String(p[0]).toLowerCase());
      return row ? { forced_inactive: row.forced_inactive } : null;
    }
    if (q.startsWith("insert into staff_access_overrides")) {
      const [email, actor, occurredAt] = p;
      this.overrides.set(String(email).toLowerCase(), { forced_inactive: 1, actor_email: actor, occurred_at: occurredAt });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("delete from staff_access_overrides")) {
      return { meta: { changes: this.overrides.delete(String(p[0]).toLowerCase()) ? 1 : 0 } };
    }
    if (q.startsWith("insert into staff_access_audit_events")) {
      const [eventId, email, action, source, oldRole, newRole, oldActive, newActive, actorEmail, occurredAt] = p;
      this.staffAudit.push({ event_id: eventId, email, action, source, old_role: oldRole, new_role: newRole, old_active: oldActive, new_active: newActive, actor_email: actorEmail, occurred_at: occurredAt });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("select role, active from staff_members")) {
      const row = this.staff.get(String(p[0]).toLowerCase());
      return row ? { role: row.role, active: row.active } : null;
    }
    if (q.startsWith("select cs.clinic_id, cs.email, cs.role from clinic_staff")) {
      const row = this.memberships.get(String(p[0]).toLowerCase());
      const staff = this.staff.get(String(p[0]).toLowerCase());
      return row && staff?.active === 1 && row.active === 1 && row.role === staff.role
        ? [{ clinic_id: row.clinic_id, email: row.email, role: row.role }] : [];
    }
    if (q.startsWith("select cs.email, cs.role, cs.active, sm.role as cache_role")) {
      const clinicId = String(p[0]);
      const rows = [];
      for (const [email, membership] of this.memberships) if (membership.clinic_id === clinicId) {
        const staff = this.staff.get(email);
        rows.push({ email, role: membership.role, active: membership.active, cache_role: staff?.role || null, cache_active: staff?.active ?? null, blocked: this.overrides.has(email) ? 1 : 0 });
      }
      return rows;
    }
    if (q.startsWith("insert into staff_members")) {
      const [email, fullName, role, createdAt, updatedAt, syncedAt] = p;
      const key = String(email).toLowerCase();
      const previous = this.staff.get(key);
      const active = q.includes("values (?, ?, ?, 0,") ? 0 : 1;
      this.staff.set(key, { email, full_name: fullName, role, active, created_at: previous?.created_at || createdAt, updated_at: updatedAt, last_synced_at: syncedAt, sync_lease_until: 0 });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("update staff_members set active = 0")) {
      const row = this.staff.get(String(p[2]).toLowerCase());
      if (row) Object.assign(row, { active: 0, updated_at: p[0], last_synced_at: p[1], sync_lease_until: 0 });
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (q.startsWith("update clinic_staff set")) {
      const [roleOrDate, maybeDate, email] = p;
      const key = String(email ?? p[1]).toLowerCase();
      const row = this.memberships.get(key);
      if (row) { row.role = q.includes("set role =") ? roleOrDate : row.role; row.active = 0; row.updated_at = maybeDate || roleOrDate; }
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (q.startsWith("update staff_members set sync_lease_until = ? where email" ) && q.includes("and active = 1")) {
      const [lease, email, staleBefore, now] = p;
      const row = this.staff.get(String(email).toLowerCase());
      if (row && row.active === 1 && row.last_synced_at <= staleBefore && row.sync_lease_until <= now) {
        row.sync_lease_until = lease;
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith("update staff_members set sync_lease_until = ? where email")) {
      const row = this.staff.get(String(p[1]).toLowerCase());
      if (row) row.sync_lease_until = p[0];
      return { meta: { changes: row ? 1 : 0 } };
    }
    if (q.startsWith("delete from staff_sessions where email")) {
      let changes = 0;
      for (const [hash, session] of this.sessions) if (session.email.toLowerCase() === String(p[0]).toLowerCase()) { this.sessions.delete(hash); changes++; }
      return { meta: { changes } };
    }
    if (q.startsWith("insert into otp_challenges")) {
      const [email, codeHash, expiresAt, lastSentAt, createdAt] = p;
      this.challenges.set(String(email).toLowerCase(), { email, code_hash: codeHash, expires_at: expiresAt, attempts: 0, last_sent_at: lastSentAt, created_at: createdAt, status: "pending", consumed_at: null });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("select code_hash, expires_at, attempts, status from otp_challenges")) {
      return this.challenges.get(String(p[0]).toLowerCase()) || null;
    }
    if (q.startsWith("update otp_challenges set status = 'failed_delivery'")) {
      const row = this.challenges.get(String(p[0]).toLowerCase());
      if (row && row.status === "pending" && row.code_hash === p[1]) row.status = "failed_delivery";
      return { meta: { changes: row?.status === "failed_delivery" ? 1 : 0 } };
    }
    if (q.startsWith("update otp_challenges set status = 'expired'")) {
      const row = this.challenges.get(String(p[0]).toLowerCase());
      if (row && row.status === "pending") row.status = "expired";
      return { meta: { changes: row?.status === "expired" ? 1 : 0 } };
    }
    if (q.startsWith("update otp_challenges set attempts = attempts + 1")) {
      const [email, now] = p;
      const row = this.challenges.get(String(email).toLowerCase());
      if (row && row.status === "pending" && row.expires_at > now && row.attempts < 5) {
        row.attempts++;
        if (row.attempts >= 5) row.status = "expired";
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith("update otp_challenges set status = 'consumed'")) {
      const [consumedAt, email, codeHash, now] = p;
      const row = this.challenges.get(String(email).toLowerCase());
      if (row && row.code_hash === codeHash && row.status === "pending" && row.expires_at > now && row.attempts < 5) {
        Object.assign(row, { status: "consumed", consumed_at: consumedAt });
        return { meta: { changes: 1 } };
      }
      return { meta: { changes: 0 } };
    }
    if (q.startsWith("insert into staff_sessions")) {
      const [tokenHash, email, expiresAt] = p;
      if (p.length > 3) {
        const staff = this.staff.get(String(p[3]).toLowerCase());
        if (!staff || staff.active !== 1 || staff.role !== p[4] || this.overrides.has(String(p[5]).toLowerCase())) return null;
      }
      if (this.sessions.has(tokenHash)) throw new Error("duplicate token hash");
      this.sessions.set(tokenHash, { token_hash: tokenHash, email, expires_at: expiresAt });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("select m.email, m.full_name, m.role, s.expires_at")) {
      const [tokenHash, now] = p;
      const session = this.sessions.get(tokenHash);
      const staff = session && this.staff.get(session.email.toLowerCase());
      if (!session || !staff || session.expires_at <= now) return null;
      return { email: session.email, full_name: staff.full_name, role: staff.role, expires_at: session.expires_at, active: staff.active, last_synced_at: staff.last_synced_at, sync_lease_until: staff.sync_lease_until };
    }
    throw new Error(`FakeD1 does not recognize query: ${sql}`);
  }
}
