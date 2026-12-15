import { assertRole, auditStatement, json, newId, runPatientApi } from "../../../_shared/patient-api.js";
import { assessmentInput, assessmentList, requirePatient } from "../../../_shared/patient-records.js";

function patientId(context) { return context.params?.id || new URL(context.request.url).pathname.split("/").filter(Boolean)[2]; }

export async function onRequestGet(context) {
  return runPatientApi(context, async (args) => assessmentList(context, { ...args, patientId: patientId(context) }));
}

export async function onRequestPost(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin", "doctor"]);
    const id = patientId(context);
    await requirePatient(db, membership.clinicId, id);
    const input = await assessmentInput(context);
    const assessmentId = newId();
    const createdAt = new Date().toISOString();
    await db.batch([
      db.prepare(`INSERT INTO patient_assessments (assessment_id, clinic_id, patient_id, chief_complaint, medical_history, diagnosis, assessment_text, recorded_by_email, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(assessmentId, membership.clinicId, id, input.chiefComplaint, input.medicalHistory, input.diagnosis, input.assessment, membership.email, createdAt),
      auditStatement(db, { clinicId: membership.clinicId, actorEmail: membership.email, action: "assessment.created", recordType: "assessment", recordId: assessmentId, requestId, occurredAt: createdAt }),
    ]);
    return json({ assessment: { assessmentId, ...input, recordedByEmail: membership.email, createdAt } }, 201, requestId);
  });
}

