import { syncPatient } from "../../_shared/patient-export.js";
import { ApiError, changed, json, newId, nextIso, runPatientApi } from "../../_shared/patient-api.js";
import { patientInput } from "../patients.js";
import { patientResponse, requirePatient } from "../../_shared/patient-records.js";

function patientId(context) { return context.params?.id || new URL(context.request.url).pathname.split("/").filter(Boolean)[2]; }

export async function onRequestGet(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const row = await requirePatient(db, membership.clinicId, patientId(context));
    return json({ patient: patientResponse(row, membership.role, true) }, 200, requestId);
  });
}

export async function onRequestPatch(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const id = patientId(context);
    const values = await patientInput(context, { role: membership.role });
    const current = await requirePatient(db, membership.clinicId, id);
    const nextUpdatedAt = nextIso(current.updated_at);
    const columns = {
      name: "name", phone: "phone", phoneNormalized: "phone_normalized", age: "age", gender: "gender", address: "address", startDate: "start_date",
    };
    const assignments = [];
    const params = [];
    for (const [key, value] of Object.entries(values)) {
      assignments.push(`${columns[key]} = ?`);
      params.push(value);
    }
    assignments.push("updated_by_email = ?", "updated_at = ?");
    params.push(membership.email, nextUpdatedAt, membership.clinicId, id, current.updated_at);
    const auditId = newId();
    const result = await db.batch([
      db.prepare(`UPDATE patients SET ${assignments.join(", ")} WHERE clinic_id = ? AND patient_id = ? AND archived_at IS NULL AND updated_at = ?`).bind(...params),
      db.prepare(`INSERT INTO audit_events (event_id, clinic_id, actor_email, action, record_type, record_id, request_id, occurred_at)
        SELECT ?, ?, ?, 'patient.updated', 'patient', ?, ?, ? WHERE changes() > 0`)
        .bind(auditId, membership.clinicId, membership.email, id, requestId, nextUpdatedAt),
    ]);
    if (!changed(result?.[0])) throw new ApiError(409, "The patient record changed. Reload it and retry your update.");
    const updated = await requirePatient(db, membership.clinicId, id);
    return json({ patient: patientResponse(updated, membership.role, true), sheetSync: await syncPatient(context.env,membership.clinicId,id) }, 200, requestId);
  });
}

