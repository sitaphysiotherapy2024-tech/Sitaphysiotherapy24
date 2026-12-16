import { allRows, json, runPatientApi } from "../_shared/patient-api.js";

import { assertRole } from "../_shared/patient-api.js";
export async function onRequestGet(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin"]);
    const clinicId = membership.clinicId;
    const patientCount = await db.prepare("SELECT COUNT(*) AS total FROM patients WHERE clinic_id = ? AND archived_at IS NULL").bind(clinicId).first();
    const summary = await db.prepare(`SELECT
      COUNT(*) AS total_sessions,
      SUM(CASE WHEN attendance = 'Completed' THEN 1 ELSE 0 END) AS completed_sessions,
      SUM(CASE WHEN attendance = 'Absent' THEN 1 ELSE 0 END) AS absent_sessions,
      SUM(CASE WHEN attendance = 'Cancelled' THEN 1 ELSE 0 END) AS cancelled_sessions,
      SUM(CASE WHEN attendance = 'Completed' AND setting = 'Inclinic' THEN 1 ELSE 0 END) AS clinic_completed,
      SUM(CASE WHEN attendance = 'Completed' AND setting = 'HomeVisit' THEN 1 ELSE 0 END) AS home_completed,
      SUM(CASE WHEN attendance = 'Completed' THEN fee_minor ELSE 0 END) AS charges_minor
      FROM therapy_sessions WHERE clinic_id = ? AND archived_at IS NULL`).bind(clinicId).first();
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1)).toISOString().slice(0, 10);
    const monthlyRows = allRows(await db.prepare(`SELECT substr(session_date, 1, 7) AS month,
      SUM(CASE WHEN attendance = 'Completed' THEN 1 ELSE 0 END) AS completed_sessions,
      SUM(CASE WHEN attendance = 'Completed' THEN fee_minor ELSE 0 END) AS charges_minor
      FROM therapy_sessions WHERE clinic_id = ? AND archived_at IS NULL AND session_date >= ?
      GROUP BY substr(session_date, 1, 7) ORDER BY month`).bind(clinicId, start).all());
    const recentRows = allRows(await db.prepare(`SELECT s.session_id, s.patient_id, p.name AS patient_name, s.session_date, s.setting, s.attendance, s.fee_minor
      FROM therapy_sessions s JOIN patients p ON p.patient_id = s.patient_id AND p.clinic_id = s.clinic_id
      WHERE s.clinic_id = ? AND s.archived_at IS NULL AND p.archived_at IS NULL
      ORDER BY s.session_date DESC, s.created_at DESC, s.session_id DESC LIMIT 6`).bind(clinicId).all());
    const canSeeCharges = membership.role !== "staff";
    const monthly = new Map(monthlyRows.map((row) => [row.month, row]));
    const performance = [];
    for (let index = 5; index >= 0; index--) {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
      const month = date.toISOString().slice(0, 7);
      const row = monthly.get(month);
      performance.push({
        month,
        completedSessions: Number(row?.completed_sessions || 0),
        chargesMinor: canSeeCharges ? Number(row?.charges_minor || 0) : null,
      });
    }
    return json({
      totals: {
        patients: Number(patientCount?.total || 0),
        sessions: Number(summary?.total_sessions || 0),
        completedSessions: Number(summary?.completed_sessions || 0),
        absentSessions: Number(summary?.absent_sessions || 0),
        cancelledSessions: Number(summary?.cancelled_sessions || 0),
        clinicCompleted: Number(summary?.clinic_completed || 0),
        homeCompleted: Number(summary?.home_completed || 0),
        chargesMinor: canSeeCharges ? Number(summary?.charges_minor || 0) : null,
      },
      performance,
      recent: recentRows.map((row) => ({
        sessionId: row.session_id,
        patientId: row.patient_id,
        patientName: row.patient_name,
        sessionDate: row.session_date,
        setting: row.setting,
        attendance: row.attendance,
        chargesMinor: canSeeCharges && row.attendance === "Completed" ? Number(row.fee_minor || 0) : null,
      })),
    }, 200, requestId);
  });
}
