import { ApiError, allRows, json, pageParams, runPatientApi } from "../_shared/patient-api.js";

export async function onRequestGet(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const url = new URL(context.request.url);
    const { page, pageSize, offset } = pageParams(url);
    const searchRaw = url.searchParams.get("search")?.trim() || "";
    const setting = url.searchParams.get("setting") || "";
    if (searchRaw.length > 100) throw new ApiError(400, "Search text is too long.");
    if (setting && !["Inclinic", "HomeVisit"].includes(setting)) throw new ApiError(400, "Setting is invalid.");
    const search = searchRaw.replace(/[\\%_]/g, "\\$&");
    const clauses = ["s.clinic_id = ?", "s.archived_at IS NULL", "p.archived_at IS NULL"];
    const binds = [membership.clinicId];
    if (setting) { clauses.push("s.setting = ?"); binds.push(setting); }
    if (searchRaw) {
      clauses.push("(p.name LIKE ? ESCAPE '\\' COLLATE NOCASE OR s.patient_id = ? OR 'SIT-' || p.phone_normalized = ?)");
      binds.push(`%${search}%`, searchRaw,searchRaw);
    }
    const where = clauses.join(" AND ");
    const count = await db.prepare(`SELECT COUNT(*) AS total FROM therapy_sessions s JOIN patients p ON p.clinic_id = s.clinic_id AND p.patient_id = s.patient_id WHERE ${where}`)
      .bind(...binds).first();
    const canSeeClinical = membership.clinical && membership.modules.includes("visitsView") && url.searchParams.get("clinical")==="1";
    const fields = canSeeClinical
      ? `s.session_id, s.patient_id, p.name AS patient_name, p.phone_normalized, p.start_date, s.plan_id, s.session_date, s.setting, s.attendance, s.duration_minutes, s.fee_minor, s.pain_before, s.pain_after, s.patient_response, s.notes, s.recorded_by_email, s.created_at, s.updated_at`
      : `s.session_id, s.patient_id, p.name AS patient_name, p.phone_normalized, p.start_date, s.session_date, s.setting, s.attendance, s.updated_at`;
    const rows = allRows(await db.prepare(`SELECT ${fields} FROM therapy_sessions s
      JOIN patients p ON p.clinic_id = s.clinic_id AND p.patient_id = s.patient_id WHERE ${where}
      ORDER BY s.session_date DESC, s.created_at DESC, s.session_id DESC LIMIT ? OFFSET ?`)
      .bind(...binds, pageSize, offset).all());
    let treatmentMap = new Map();
    if (canSeeClinical && rows.length) {
      const placeholders = rows.map(() => "?").join(",");
      const treatmentRows = allRows(await db.prepare(`SELECT session_id, sort_order, treatment_name FROM session_treatments
        WHERE session_id IN (${placeholders}) ORDER BY session_id, sort_order`).bind(...rows.map((row) => row.session_id)).all());
      for (const row of treatmentRows) {
        const list = treatmentMap.get(row.session_id) || [];
        list.push(row.treatment_name);
        treatmentMap.set(row.session_id, list);
      }
    }
    return json({
      sessions: rows.map((row) => ({
        sessionId: row.session_id,
        patientId: row.patient_id,
        patientCode: row.phone_normalized ? "SIT-" + row.phone_normalized : row.patient_id,
        patientName: row.patient_name,
        patientStartDate: row.start_date,
        sessionDate: row.session_date,
        setting: row.setting,
        attendance: row.attendance,
        updatedAt: row.updated_at,
        ...(canSeeClinical ? {
          planId: row.plan_id,
          durationMinutes: row.duration_minutes,
          feeMinor: row.fee_minor,
          painBefore: row.pain_before,
          painAfter: row.pain_after,
          patientResponse: row.patient_response,
          notes: row.notes,
          treatments: treatmentMap.get(row.session_id) || [],
          recordedByEmail: row.recorded_by_email,
          createdAt: row.created_at,
        } : {}),
      })),
      page, pageSize, total: Number(count?.total || 0),
    }, 200, requestId);
  });
}
