import { ApiError, allRows, assertFields, assertRole, auditStatement, cleanText, json, newId, pageParams, readJson, runPatientApi, validateDate, validateInt, validateTreatments } from "../../../_shared/patient-api.js";
import { requirePatient } from "../../../_shared/patient-records.js";

const ATTENDANCE = ["Completed", "Absent", "Cancelled"];
const SETTINGS = ["Inclinic", "HomeVisit"];
function patientId(context) { return context.params?.id || new URL(context.request.url).pathname.split("/").filter(Boolean)[2]; }

function sessionShape(row, role, treatments = []) {
  const session = {
    sessionId: row.session_id,
    patientId: row.patient_id,
    sessionDate: row.session_date,
    setting: row.setting,
    attendance: row.attendance,
    updatedAt: row.updated_at,
  };
  if (role !== "staff") Object.assign(session, {
    planId: row.plan_id,
    durationMinutes: row.duration_minutes,
    feeMinor: row.fee_minor,
    painBefore: row.pain_before,
    painAfter: row.pain_after,
    patientResponse: row.patient_response,
    notes: row.notes,
    treatments,
    recordedByEmail: row.recorded_by_email,
    createdAt: row.created_at,
  });
  return session;
}

async function loadTreatments(db, sessions) {
  if (!sessions.length) return new Map();
  const placeholders = sessions.map(() => "?").join(",");
  const rows = allRows(await db.prepare(`SELECT session_id, sort_order, treatment_name FROM session_treatments WHERE session_id IN (${placeholders}) ORDER BY session_id, sort_order`)
    .bind(...sessions.map((row) => row.session_id)).all());
  const values = new Map();
  for (const row of rows) {
    const list = values.get(row.session_id) || [];
    list.push(row.treatment_name);
    values.set(row.session_id, list);
  }
  return values;
}

function validateSessionInput(input, role, { patch = false } = {}) {
  const staffFields = patch ? ["attendance", "expectedUpdatedAt"] : ["sessionDate", "setting", "attendance"];
  const clinicalFields = patch
    ? ["attendance", "expectedUpdatedAt", "durationMinutes", "feeMinor", "painBefore", "painAfter", "patientResponse", "notes", "treatments"]
    : ["sessionDate", "setting", "attendance", "planId", "durationMinutes", "feeMinor", "painBefore", "painAfter", "patientResponse", "notes", "treatments"];
  assertFields(input, role === "staff" ? staffFields : clinicalFields);
  const result = {};
  if (!patch || Object.hasOwn(input, "sessionDate")) result.sessionDate = validateDate(input.sessionDate, "Session date", { required: !patch });
  if (!patch || Object.hasOwn(input, "setting")) {
    if (!SETTINGS.includes(input.setting)) throw new ApiError(400, "Setting must be Inclinic or HomeVisit.");
    result.setting = input.setting;
  }
  if (!patch || Object.hasOwn(input, "attendance")) {
    if (!ATTENDANCE.includes(input.attendance)) throw new ApiError(400, "Attendance is invalid.");
    result.attendance = input.attendance;
  }
  if (patch) {
    if (typeof input.expectedUpdatedAt !== "string" || !Number.isFinite(Date.parse(input.expectedUpdatedAt))) throw new ApiError(400, "expectedUpdatedAt is required.");
    result.expectedUpdatedAt = input.expectedUpdatedAt;
  }
  if (role !== "staff") {
    if (!patch || Object.hasOwn(input, "durationMinutes")) result.durationMinutes = validateInt(input.durationMinutes, "Duration", 1, 1440, { nullable: true });
    if (!patch || Object.hasOwn(input, "feeMinor")) result.feeMinor = input.feeMinor == null && !Object.hasOwn(input, "feeMinor") ? undefined : validateInt(input.feeMinor, "Fee", 0, 1_000_000_000_000);
    for (const key of ["painBefore", "painAfter"]) if (!patch || Object.hasOwn(input, key)) result[key] = validateInt(input[key], key, 0, 10, { nullable: true });
    if (!patch || Object.hasOwn(input, "patientResponse")) result.patientResponse = cleanText(input.patientResponse, "Patient response", 4000);
    if (!patch || Object.hasOwn(input, "notes")) result.notes = cleanText(input.notes, "Notes", 8000);
    if (Object.hasOwn(input, "treatments")) result.treatments = validateTreatments(input.treatments);
    else if (!patch) result.treatments = [];
    if (!patch) result.planId = input.planId ?? null;
  }
  return result;
}

export async function onRequestGet(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const id = patientId(context);
    await requirePatient(db, membership.clinicId, id);
    const { page, pageSize, offset } = pageParams(new URL(context.request.url));
    const count = await db.prepare("SELECT COUNT(*) AS total FROM therapy_sessions WHERE clinic_id = ? AND patient_id = ? AND archived_at IS NULL")
      .bind(membership.clinicId, id).first();
    const summary = await db.prepare(`SELECT
      SUM(CASE WHEN attendance='Completed' AND setting='Inclinic' THEN 1 ELSE 0 END) AS clinic_completed,
      SUM(CASE WHEN attendance='Completed' AND setting='HomeVisit' THEN 1 ELSE 0 END) AS home_completed,
      SUM(CASE WHEN attendance='Absent' THEN 1 ELSE 0 END) AS absent,
      SUM(CASE WHEN attendance='Cancelled' THEN 1 ELSE 0 END) AS cancelled,
      ${membership.billing ? "SUM(CASE WHEN attendance='Completed' THEN fee_minor ELSE 0 END)" : "NULL"} AS charges_minor
      FROM therapy_sessions WHERE clinic_id = ? AND patient_id = ? AND archived_at IS NULL`)
      .bind(membership.clinicId, id).first();
    const extra = membership.clinical ? ", plan_id, duration_minutes, fee_minor, pain_before, pain_after, patient_response, notes, recorded_by_email, created_at" : "";
    const rows = allRows(await db.prepare(`SELECT session_id, patient_id, session_date, setting, attendance, updated_at${extra}
      FROM therapy_sessions WHERE clinic_id = ? AND patient_id = ? AND archived_at IS NULL ORDER BY session_date DESC, created_at DESC, session_id DESC LIMIT ? OFFSET ?`)
      .bind(membership.clinicId, id, pageSize, offset).all());
    const treatments = !membership.clinical ? new Map() : await loadTreatments(db, rows);
    return json({
      sessions: rows.map((row) => sessionShape(row, membership.clinical ? membership.role : "staff", treatments.get(row.session_id) || [])),
      summary: {
        clinicCompleted: Number(summary?.clinic_completed || 0),
        homeCompleted: Number(summary?.home_completed || 0),
        absent: Number(summary?.absent || 0),
        cancelled: Number(summary?.cancelled || 0),
        chargesMinor: !membership.billing ? null : Number(summary?.charges_minor || 0),
      },
      page, pageSize, total: Number(count?.total || 0),
    }, 200, requestId);
  });
}

export async function onRequestPost(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const id = patientId(context);
    await requirePatient(db, membership.clinicId, id);
    const input = validateSessionInput(await readJson(context), membership.clinical ? membership.role : "staff");
    let planId = !membership.clinical ? null : input.planId ?? null;
    let feeMinor = !membership.clinical ? 0 : input.feeMinor ?? 0;
    if (!membership.clinical || (planId == null && input.feeMinor == null)) {
      const activePlan = await db.prepare(`SELECT plan_id, rate_minor FROM treatment_plans
        WHERE clinic_id = ? AND patient_id = ? AND setting = ? AND status = 'active'`)
        .bind(membership.clinicId, id, input.setting).first();
      if (activePlan) {
        planId = activePlan.plan_id;
        feeMinor = input.attendance === "Completed" ? Number(activePlan.rate_minor) : 0;
      }
    } else if (planId != null) {
      const plan = await db.prepare("SELECT plan_id, setting FROM treatment_plans WHERE clinic_id = ? AND patient_id = ? AND plan_id = ?")
        .bind(membership.clinicId, id, planId).first();
      if (!plan) throw new ApiError(400, "The treatment plan does not belong to this patient and clinic.");
      if (plan.setting !== input.setting) throw new ApiError(400, "The session setting must match the selected treatment plan.");
    }
    const sessionId = newId();
    const createdAt = new Date().toISOString();
    const statements = [db.prepare(`INSERT INTO therapy_sessions
      (session_id, clinic_id, patient_id, plan_id, session_date, setting, attendance, duration_minutes, fee_minor, pain_before, pain_after, patient_response, notes, recorded_by_email, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(sessionId, membership.clinicId, id, planId, input.sessionDate, input.setting, input.attendance,
        input.durationMinutes ?? null, feeMinor, input.painBefore ?? null, input.painAfter ?? null,
        input.patientResponse ?? null, input.notes ?? null, membership.email, createdAt, createdAt)];
    (input.treatments || []).forEach((name, index) => statements.push(db.prepare("INSERT INTO session_treatments (session_id, sort_order, treatment_name) VALUES (?, ?, ?)").bind(sessionId, index, name)));
    statements.push(auditStatement(db, { clinicId: membership.clinicId, actorEmail: membership.email, action: "session.created", recordType: "therapy_session", recordId: sessionId, requestId, occurredAt: createdAt }));
    await db.batch(statements);
    return json({ session: {
      sessionId, patientId: id, sessionDate: input.sessionDate, setting: input.setting, attendance: input.attendance,
      ...(!membership.clinical ? {} : { planId, durationMinutes: input.durationMinutes ?? null, feeMinor, painBefore: input.painBefore ?? null, painAfter: input.painAfter ?? null, patientResponse: input.patientResponse ?? null, notes: input.notes ?? null, treatments: input.treatments || [], recordedByEmail: membership.email, createdAt }),
      updatedAt: createdAt,
    } }, 201, requestId);
  });
}

