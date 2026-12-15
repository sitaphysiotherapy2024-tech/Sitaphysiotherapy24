export class FakeD1 {
  constructor() {
    this.challenges = new Map();
    this.sessions = new Map();
    this.staff = new Map();
    this.requestLimits = new Map();
    this.queryCount = 0;
  }

  prepare(sql) {
    const db = this;
    return {
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() { db.queryCount++; return db.execute(sql, this.values, "first"); },
      async run() { db.queryCount++; return db.execute(sql, this.values, "run"); },
    };
  }

  execute(sql, p, mode) {
    const q = sql.replace(/\s+/g, " ").trim().toLowerCase();
    if (q.startsWith("insert into otp_request_limits")) {
      const [email, now] = p;
      const old = this.requestLimits.get(email);
      if (old != null && old > now - 60) return undefined;
      this.requestLimits.set(email, now);
      return { email };
    }
    if (q.startsWith("delete from otp_request_limits")) {
      let changes = 0;
      for (const [email, last] of this.requestLimits) if (last < p[0]) { this.requestLimits.delete(email); changes++; }
      return { meta: { changes } };
    }
    if (q.startsWith("select role, active from staff_members")) {
      const row = this.staff.get(String(p[0]).toLowerCase());
      return row ? { role: row.role, active: row.active } : null;
    }
    if (q.startsWith("insert into staff_members")) {
      const [email, fullName, role, createdAt, updatedAt, syncedAt] = p;
      const key = String(email).toLowerCase();
      const previous = this.staff.get(key);
      this.staff.set(key, { email, full_name: fullName, role, active: 1, created_at: previous?.created_at || createdAt, updated_at: updatedAt, last_synced_at: syncedAt, sync_lease_until: 0 });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("update staff_members set active = 0")) {
      const row = this.staff.get(String(p[2]).toLowerCase());
      if (row) Object.assign(row, { active: 0, updated_at: p[0], last_synced_at: p[1], sync_lease_until: 0 });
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
