import { ApiError, allRows, assertFields, assertRole, auditStatement, cleanText, json, newId, readJson, runPatientApi, validateInt, validateTreatments } from "../../../_shared/patient-api.js";
import { requirePatient } from "../../../_shared/patient-records.js";

function patientId(context) { return context.params?.id || new URL(context.request.url).pathname.split("/").filter(Boolean)[2]; }

export async function onRequestGet(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin", "doctor"]);
    const id = patientId(context);
    await requirePatient(db, membership.clinicId, id);
    const plans = allRows(await db.prepare(`SELECT plan_id, plan_group_id, version_number, setting, rate_minor, currency, notes, status, created_by_email, created_at, updated_at
      FROM treatment_plans WHERE clinic_id = ? AND patient_id = ? ORDER BY setting, version_number DESC`)
      .bind(membership.clinicId, id).all());
    const treatments = allRows(await db.prepare(`SELECT pt.plan_id, pt.sort_order, pt.treatment_name FROM plan_treatments pt
      JOIN treatment_plans tp ON tp.plan_id = pt.plan_id WHERE tp.clinic_id = ? AND tp.patient_id = ? ORDER BY pt.plan_id, pt.sort_order`)
      .bind(membership.clinicId, id).all());
    const grouped = new Map();
    for (const row of treatments) {
      const values = grouped.get(row.plan_id) || [];
      values.push(row.treatment_name);
      grouped.set(row.plan_id, values);
    }
    return json({ treatmentPlans: plans.map((plan) => ({
      planId: plan.plan_id,
      planGroupId: plan.plan_group_id,
      version: plan.version_number,
      setting: plan.setting,
      rateMinor: plan.rate_minor,
      currency: plan.currency,
      notes: plan.notes,
      status: plan.status,
      treatments: grouped.get(plan.plan_id) || [],
      createdByEmail: plan.created_by_email,
      createdAt: plan.created_at,
      updatedAt: plan.updated_at,
    })) }, 200, requestId);
  });
}

export async function onRequestPost(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    assertRole(membership, ["admin", "doctor"]);
    const id = patientId(context);
    await requirePatient(db, membership.clinicId, id);
    const input = await readJson(context);
    assertFields(input, ["setting", "rateMinor", "currency", "notes", "treatments"]);
    if (input.setting !== "Inclinic" && input.setting !== "HomeVisit") throw new ApiError(400, "Setting must be Inclinic or HomeVisit.");
    const rateMinor = validateInt(input.rateMinor, "Rate", 0, 1_000_000_000_000);
    const currency = input.currency == null ? "INR" : cleanText(input.currency, "Currency", 3, { required: true }).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new ApiError(400, "Currency must be a three-letter code.");
    const notes = cleanText(input.notes, "Notes", 8000);
    const treatments = validateTreatments(input.treatments, { required: true });

    const history = await db.prepare(`SELECT plan_id, plan_group_id, version_number, status FROM treatment_plans
      WHERE clinic_id = ? AND patient_id = ? AND setting = ? ORDER BY version_number DESC, created_at DESC LIMIT 1`)
      .bind(membership.clinicId, id, input.setting).first();
    const active = history?.status === "active" ? history : null;
    const planGroupId = history?.plan_group_id || newId();
    const version = Number(history?.version_number || 0) + 1;
    const planId = newId();
    const createdAt = new Date().toISOString();
    const statements = [];
    if (active) {
      statements.push(db.prepare(`UPDATE treatment_plans SET status = 'superseded', updated_at = ?
        WHERE clinic_id = ? AND patient_id = ? AND plan_id = ? AND status = 'active'`)
        .bind(createdAt, membership.clinicId, id, active.plan_id));
      statements.push(db.prepare(`INSERT INTO audit_events (event_id, clinic_id, actor_email, action, record_type, record_id, request_id, occurred_at)
        SELECT ?, ?, ?, 'treatment_plan.superseded', 'treatment_plan', ?, ?, ? WHERE changes() > 0`)
        .bind(newId(), membership.clinicId, membership.email, active.plan_id, requestId, createdAt));
    }
    statements.push(db.prepare(`INSERT INTO treatment_plans
      (plan_id, clinic_id, patient_id, plan_group_id, version_number, setting, rate_minor, currency, notes, status, created_by_email, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`)
      .bind(planId, membership.clinicId, id, planGroupId, version, input.setting, rateMinor, currency, notes, membership.email, createdAt, createdAt));
    treatments.forEach((name, index) => statements.push(db.prepare("INSERT INTO plan_treatments (plan_id, sort_order, treatment_name) VALUES (?, ?, ?)").bind(planId, index, name)));
    statements.push(auditStatement(db, { clinicId: membership.clinicId, actorEmail: membership.email, action: "treatment_plan.created", recordType: "treatment_plan", recordId: planId, requestId, occurredAt: createdAt }));
    try {
      await db.batch(statements);
    } catch (cause) {
      if (cause instanceof ApiError) throw cause;
      const concurrentlyActive = await db.prepare("SELECT plan_id FROM treatment_plans WHERE clinic_id = ? AND patient_id = ? AND setting = ? AND status = 'active'")
        .bind(membership.clinicId, id, input.setting).first();
      if (concurrentlyActive && (!active || concurrentlyActive.plan_id !== active.plan_id)) throw new ApiError(409, "The treatment plan changed. Reload and retry.");
      throw cause;
    }
    return json({ treatmentPlan: { planId, planGroupId, version, setting: input.setting, rateMinor, currency, notes, status: "active", treatments, createdAt } }, 201, requestId);
  });
}

