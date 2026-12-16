import { syncPatient } from "../../../_shared/patient-export.js";
import { ApiError, assertFields, assertRole, changed, json, newId, nextIso, readJson, runPatientApi } from "../../../_shared/patient-api.js";
import { requirePatient } from "../../../_shared/patient-records.js";

export async function onRequestPost(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin"]);
    const input = await readJson(context);
    assertFields(input, []);
    const patientId = context.params?.id || new URL(context.request.url).pathname.split("/").filter(Boolean)[2];
    const current = await requirePatient(db, membership.clinicId, patientId);
    const archivedAt = new Date().toISOString();
    const updatedAt = nextIso(current.updated_at);
    const result = await db.batch([
      db.prepare(`UPDATE patients SET archived_at = ?, updated_by_email = ?, updated_at = ?
        WHERE clinic_id = ? AND patient_id = ? AND archived_at IS NULL AND updated_at = ?`)
        .bind(archivedAt, membership.email, updatedAt, membership.clinicId, patientId, current.updated_at),
      db.prepare(`INSERT INTO audit_events (event_id, clinic_id, actor_email, action, record_type, record_id, request_id, occurred_at)
        SELECT ?, ?, ?, 'patient.archived', 'patient', ?, ?, ? WHERE changes() > 0`)
        .bind(newId(), membership.clinicId, membership.email, patientId, requestId, archivedAt),
    ]);
    if (!changed(result?.[0])) throw new ApiError(409, "The patient record changed. Reload and retry.");
    return json({ ok: true, patientId, archivedAt, sheetSync: await syncPatient(context.env,membership.clinicId,patientId) }, 200, requestId);
  });
}

