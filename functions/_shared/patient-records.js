import { ApiError, allRows, assertFields, assertRole, cleanText, isUuid, pageParams, readJson } from "./patient-api.js";

export const PATIENT_COLUMNS = `patient_id, clinic_id, legacy_patient_id, name, phone, phone_normalized, age, gender, address, start_date, archived_at, created_by_email, updated_by_email, created_at, updated_at`;

export async function requirePatient(db, clinicId, patientId, { includeArchived = false } = {}) {
  if (!isUuid(patientId)) throw new ApiError(404, "Patient was not found.");
  const row = await db.prepare(`SELECT ${PATIENT_COLUMNS} FROM patients WHERE clinic_id = ? AND patient_id = ?${includeArchived ? "" : " AND archived_at IS NULL"}`)
    .bind(clinicId, patientId).first();
  if (!row) throw new ApiError(404, "Patient was not found.");
  return row;
}

export function patientResponse(row, role, detail = false) {
  const patient = {
    patientId: row.patient_id,
    patientCode: row.phone_normalized ? "SIT-" + row.phone_normalized : row.patient_id,
    name: row.name,
    phone: row.phone,
    age: row.age,
    gender: row.gender,
    startDate: row.start_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (role !== "staff") patient.address = row.address;
  if (detail) patient.legacyPatientId = row.legacy_patient_id;
  return patient;
}

export async function assessmentList(context, { db, membership, requestId, patientId }) {
  assertRole(membership, ["admin", "doctor"]);
  await requirePatient(db, membership.clinicId, patientId);
  const { page, pageSize, offset } = pageParams(new URL(context.request.url));
  const count = await db.prepare("SELECT COUNT(*) AS total FROM patient_assessments WHERE clinic_id = ? AND patient_id = ?")
    .bind(membership.clinicId, patientId).first();
  const rows = allRows(await db.prepare(`SELECT assessment_id, chief_complaint, medical_history, diagnosis, assessment_text, recorded_by_email, created_at
    FROM patient_assessments WHERE clinic_id = ? AND patient_id = ? ORDER BY created_at DESC, assessment_id LIMIT ? OFFSET ?`)
    .bind(membership.clinicId, patientId, pageSize, offset).all());
  return Response.json({ assessments: rows.map((row) => ({
    assessmentId: row.assessment_id,
    chiefComplaint: row.chief_complaint,
    medicalHistory: row.medical_history,
    diagnosis: row.diagnosis,
    assessment: row.assessment_text,
    recordedByEmail: row.recorded_by_email,
    createdAt: row.created_at,
  })), page, pageSize, total: Number(count?.total || 0) }, { headers: { "Cache-Control": "no-store", "X-Request-ID": requestId } });
}

export async function assessmentInput(context) {
  const input = await readJson(context);
  assertFields(input, ["chiefComplaint", "medicalHistory", "diagnosis", "assessment"]);
  const values = {
    chiefComplaint: cleanText(input.chiefComplaint, "Chief complaint", 4000),
    medicalHistory: cleanText(input.medicalHistory, "Medical history", 12000),
    diagnosis: cleanText(input.diagnosis, "Diagnosis", 4000),
    assessment: cleanText(input.assessment, "Assessment", 12000),
  };
  if (Object.values(values).every((value) => value == null)) throw new ApiError(400, "Provide at least one assessment field.");
  return values;
}
