import { ApiError, allRows, assertFields, cleanText, changed, json, newId, nextIso, readJson, runPatientApi, validateInt, validateTreatments } from "../../_shared/patient-api.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function shape(row, role, treatments = []) {
  const value = { sessionId: row.session_id, patientId: row.patient_id, sessionDate: row.session_date, setting: row.setting, attendance: row.attendance, updatedAt: row.updated_at };
  if (role !== "staff") Object.assign(value, { planId: row.plan_id, durationMinutes: row.duration_minutes, feeMinor: row.fee_minor, painBefore: row.pain_before, painAfter: row.pain_after, patientResponse: row.patient_response, notes: row.notes, treatments, recordedByEmail: row.recorded_by_email, createdAt: row.created_at });
  return value;
}

export async function onRequestPatch(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const sessionId = context.params?.id || new URL(context.request.url).pathname.split("/").filter(Boolean)[2];
    if (!UUID.test(sessionId || "")) throw new ApiError(404, "Session was not found.");
    const input = await readJson(context);
    const allowed = !membership.clinical
      ? ["attendance", "expectedUpdatedAt"]
      : ["attendance", "expectedUpdatedAt", "durationMinutes", "feeMinor", "painBefore", "painAfter", "patientResponse", "notes", "treatments"];
    assertFields(input, allowed);
    if (typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) throw new ApiError(400, "expectedUpdatedAt is required.");
    const setters = [];
    const values = [];
    if (Object.hasOwn(input, "attendance")) {
      if (!["Completed", "Absent", "Cancelled"].includes(input.attendance)) throw new ApiError(400, "Attendance is invalid.");
      setters.push("attendance = ?"); values.push(input.attendance);
    }
    if (membership.clinical) {
      const fields = [
        ["durationMinutes", "duration_minutes", (value) => validateInt(value, "Duration", 1, 1440, { nullable: true })],
        ["feeMinor", "fee_minor", (value) => validateInt(value, "Fee", 0, 1_000_000_000_000)],
        ["painBefore", "pain_before", (value) => validateInt(value, "Pain before", 0, 10, { nullable: true })],
        ["painAfter", "pain_after", (value) => validateInt(value, "Pain after", 0, 10, { nullable: true })],
        ["patientResponse", "patient_response", (value) => cleanText(value, "Patient response", 4000)],
        ["notes", "notes", (value) => cleanText(value, "Notes", 8000)],
      ];
      for (const [key, column, validate] of fields) if (Object.hasOwn(input, key)) { setters.push(`${column} = ?`); values.push(validate(input[key])); }
    }
    if (input.attendance === "Completed" && !Object.hasOwn(input, "feeMinor")) {
      setters.push("fee_minor = COALESCE((SELECT rate_minor FROM treatment_plans WHERE plan_id = therapy_sessions.plan_id), fee_minor)");
    }
    if (!setters.length && !Object.hasOwn(input, "treatments")) throw new ApiError(400, "Provide at least one session field to update.");
    if (!Object.hasOwn(input, "attendance") && !membership.clinical) throw new ApiError(400, "Staff may update attendance only.");
    const treatments = !membership.clinical ? null : (Object.hasOwn(input, "treatments") ? validateTreatments(input.treatments) : null);
    const fields = "session_id, clinic_id, patient_id, session_date, setting, attendance, updated_at" + (membership.clinical ? ", plan_id, duration_minutes, fee_minor, pain_before, pain_after, patient_response, notes, recorded_by_email, created_at" : "");
    const livePatient = "EXISTS (SELECT 1 FROM patients p WHERE p.patient_id=therapy_sessions.patient_id AND p.clinic_id=therapy_sessions.clinic_id AND p.archived_at IS NULL)";
    const current = await db.prepare(`SELECT ${fields}
      FROM therapy_sessions WHERE clinic_id = ? AND session_id = ? AND archived_at IS NULL AND ${livePatient}`)
      .bind(membership.clinicId, sessionId).first();
    const owned = current;
    if (!owned) throw new ApiError(404, "Session was not found.");
    if (owned.updated_at !== input.expectedUpdatedAt) throw new ApiError(409, "The session changed. Reload it and retry your update.");
    const updatedAt = nextIso(owned.updated_at);
    setters.push("updated_at = ?"); values.push(updatedAt, membership.clinicId, sessionId, input.expectedUpdatedAt);
    const auditId = newId();
    const auditAction = !membership.clinical ? "session.attendance_updated" : "session.corrected";
    const statements = [
      db.prepare(`UPDATE therapy_sessions SET ${setters.join(", ")} WHERE clinic_id = ? AND session_id = ? AND updated_at = ? AND archived_at IS NULL AND ${livePatient}`).bind(...values),
      db.prepare(`INSERT INTO audit_events (event_id, clinic_id, actor_email, action, record_type, record_id, request_id, occurred_at)
        SELECT ?, ?, ?, ?, 'therapy_session', ?, ?, ? WHERE changes() > 0`)
        .bind(auditId, membership.clinicId, membership.email, auditAction, sessionId, requestId, updatedAt),
    ];
    if (treatments) {
      statements.push(db.prepare(`DELETE FROM session_treatments WHERE session_id = ? AND EXISTS (SELECT 1 FROM audit_events WHERE event_id = ?)`).bind(sessionId, auditId));
      treatments.forEach((name, index) => statements.push(db.prepare(`INSERT INTO session_treatments (session_id, sort_order, treatment_name)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM audit_events WHERE event_id = ?)`)
        .bind(sessionId, index, name, auditId)));
    }
    const results = await db.batch(statements);
    if (!changed(results?.[0])) throw new ApiError(409, "The session changed. Reload it and retry your update.");
    const updated = await db.prepare(`SELECT ${fields} FROM therapy_sessions WHERE clinic_id = ? AND session_id = ?`)
      .bind(membership.clinicId, sessionId).first();
    let names = [];
    if (membership.clinical) names = allRows(await db.prepare("SELECT treatment_name FROM session_treatments WHERE session_id = ? ORDER BY sort_order").bind(sessionId).all()).map((row) => row.treatment_name);
    return json({ session: shape(updated, membership.clinical ? membership.role : "staff", names) }, 200, requestId);
  });
}

