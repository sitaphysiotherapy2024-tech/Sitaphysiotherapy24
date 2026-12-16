import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const migrations = [
  "0001_staff.sql",
  "0002_email_otp_sessions.sql",
  "0003_auth_hardening.sql",
  "0004_patient_records.sql",
  "0005_patient_idempotency.sql",
  "0006_auth_and_staff_security.sql",
  "0007_staff_portal.sql",
  "0008_access_control.sql",
  "0009_retire_legacy_auth.sql",
];

export class SqliteD1 {
  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec("PRAGMA foreign_keys=ON");
    for (const file of migrations) this.sqlite.exec(readFileSync(resolve("migrations", file), "utf8"));
  }

  prepare(sql) {
    const db = this;
    return {
      sql,
      values: [],
      bind(...values) { this.values = values; return this; },
      async first() { return db.sqlite.prepare(sql).get(...this.values) || null; },
      async all() { return { results: db.sqlite.prepare(sql).all(...this.values) }; },
      async run() { const result = db.sqlite.prepare(sql).run(...this.values); return { meta: { changes: Number(result.changes) } }; },
    };
  }

  async batch(statements) {
    this.sqlite.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) {
        const prepared = this.sqlite.prepare(statement.sql);
        if (/\breturning\b/i.test(statement.sql)) results.push({ results: prepared.all(...statement.values) });
        else results.push({ meta: { changes: Number(prepared.run(...statement.values).changes) } });
      }
      this.sqlite.exec("COMMIT");
      return results;
    } catch (cause) {
      this.sqlite.exec("ROLLBACK");
      throw cause;
    }
  }

  close() { this.sqlite.close(); }
}

export function seedPatientD1(db) {
  const addClinic = db.sqlite.prepare("INSERT INTO clinics (clinic_id,name,created_at) VALUES (?,?,?)");
  addClinic.run("clinic-a", "Clinic A", "2026-01-01T00:00:00.000Z");
  addClinic.run("clinic-b", "Clinic B", "2026-01-01T00:00:00.000Z");
  const addStaff = db.sqlite.prepare("INSERT INTO staff_members (email,full_name,role,active) VALUES (?,?,?,1)");
  addStaff.run("admin@example.test", "Administrator", "admin");
  addStaff.run("doctor@example.test", "Doctor", "doctor");
  addStaff.run("staff@example.test", "Staff", "staff");
  const link = db.sqlite.prepare("INSERT INTO clinic_staff (clinic_id,email,role,active,created_at,updated_at) VALUES ('clinic-a',?,?,1,?,?)");
  for (const [email, role] of [["admin@example.test", "admin"], ["doctor@example.test", "doctor"], ["staff@example.test", "staff"]]) {
    link.run(email, role, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
  }
}

export const patientUuid = (number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
