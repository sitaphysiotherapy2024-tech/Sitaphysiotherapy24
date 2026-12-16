import { mobileDigits } from "../_shared/mobile.js";
import { syncPatient } from "../_shared/patient-export.js";
import { ApiError, allRows, assertFields, auditStatement, cleanText, json, newId, pageParams, readJson, runPatientApi, validateDate, validateInt } from "../_shared/patient-api.js";

const SEARCH_COLUMNS = `patient_id, name, phone, phone_normalized, age, gender, address, start_date, created_at, updated_at`;

function shapePatient(row, role, detail = false) {
  const value = {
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
  if (role !== "staff") value.address = row.address;
  if (detail) value.legacyPatientId = row.legacy_patient_id;
  return value;
}


export async function patientInput(context, { requireName = false, role = "admin" } = {}) {
  const input = await readJson(context);
  const allowed = role === "staff" && !requireName ? ["name", "phone", "age", "gender", "startDate"] : ["name", "phone", "age", "gender", "address", "startDate"];
  assertFields(input, allowed);
  const values = {};
  if (Object.hasOwn(input, "name") || requireName) values.name = cleanText(input.name, "Name", 120, { required: true });
  if (Object.hasOwn(input, "phone")) {
    values.phone = cleanText(input.phone, "Phone", 32);
    if (values.phone && !/^[+()\d\s.-]+$/.test(values.phone)) throw new ApiError(400, "Phone is invalid.");
    values.phoneNormalized = mobileDigits(values.phone);
    if (!/^\d{10}$/.test(values.phoneNormalized || "")) throw new ApiError(400,"Enter a 10-digit Indian mobile, optionally with +91.");
  }
  if (Object.hasOwn(input, "age")) values.age = validateInt(input.age, "Age", 0, 130, { nullable: true });
  if (Object.hasOwn(input, "gender")) values.gender = cleanText(input.gender, "Gender", 40);
  if (Object.hasOwn(input, "address")) values.address = cleanText(input.address, "Address", 500);
  if (Object.hasOwn(input, "startDate")) values.startDate = validateDate(input.startDate, "Start date");
  if (requireName && !values.phoneNormalized) throw new ApiError(400,"Mobile number is required.");
  if (!Object.keys(values).length) throw new ApiError(400, "Provide at least one patient field.");
  return values;
}

export async function onRequestGet(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const url = new URL(context.request.url);
    const { page, pageSize, offset } = pageParams(url);
    const rawSearch = url.searchParams.get("search")?.trim() || "";
    const setting = url.searchParams.get("setting") || "";
    if (rawSearch.length > 100) throw new ApiError(400, "Search text is too long.");
    if (setting && !["Inclinic", "HomeVisit"].includes(setting)) throw new ApiError(400, "Setting is invalid.");
    const search = rawSearch.replace(/[\\%_]/g, "\\$&");
    const phoneSearch = mobileDigits(rawSearch) || rawSearch.replace(/\D/g, "");
    const clauses = ["clinic_id = ?", "archived_at IS NULL"];
    const binds = [membership.clinicId];
    if (search) {
      clauses.push("(name LIKE ? ESCAPE '\\' COLLATE NOCASE OR patient_id = ? OR (? <> '' AND phone_normalized LIKE ? ESCAPE '\\'))");
      binds.push(`%${search}%`, rawSearch, phoneSearch, `%${phoneSearch}%`);
    }
    if (setting) {
      clauses.push(`(EXISTS (SELECT 1 FROM treatment_plans tp WHERE tp.clinic_id = patients.clinic_id AND tp.patient_id = patients.patient_id AND tp.setting = ? AND tp.status = 'active')
        OR EXISTS (SELECT 1 FROM therapy_sessions ts WHERE ts.clinic_id = patients.clinic_id AND ts.patient_id = patients.patient_id AND ts.setting = ? AND ts.archived_at IS NULL))`);
      binds.push(setting, setting);
    }
    const where = clauses.join(" AND ");
    const countRow = await db.prepare(`SELECT COUNT(*) AS total FROM patients WHERE ${where}`)
      .bind(...binds).first();
    const directory = membership.modules.includes("patientsView");
    const summaryFields = !directory || !membership.billing ? "" : `,
      (SELECT COUNT(*) FROM therapy_sessions ts WHERE ts.clinic_id = patients.clinic_id AND ts.patient_id = patients.patient_id AND ts.archived_at IS NULL) AS total_sessions,
      (SELECT COUNT(*) FROM therapy_sessions ts WHERE ts.clinic_id = patients.clinic_id AND ts.patient_id = patients.patient_id AND ts.archived_at IS NULL AND ts.attendance = 'Completed') AS completed_sessions,
      (SELECT COUNT(*) FROM therapy_sessions ts WHERE ts.clinic_id = patients.clinic_id AND ts.patient_id = patients.patient_id AND ts.archived_at IS NULL AND ts.attendance = 'Absent') AS absent_sessions,
      (SELECT SUM(fee_minor) FROM therapy_sessions ts WHERE ts.clinic_id = patients.clinic_id AND ts.patient_id = patients.patient_id AND ts.archived_at IS NULL AND ts.attendance = 'Completed') AS charges_minor,
      (SELECT MAX(session_date) FROM therapy_sessions ts WHERE ts.clinic_id = patients.clinic_id AND ts.patient_id = patients.patient_id AND ts.archived_at IS NULL) AS last_session_date`;
    const rows = allRows(await db.prepare(`SELECT ${directory ? (membership.role==="staff" ? SEARCH_COLUMNS.replace(", address","") : SEARCH_COLUMNS) : "patient_id, name, phone_normalized, start_date"},
      EXISTS (SELECT 1 FROM treatment_plans tp WHERE tp.clinic_id = patients.clinic_id AND tp.patient_id = patients.patient_id AND tp.setting = 'Inclinic' AND tp.status = 'active') AS has_inclinic_plan,
      EXISTS (SELECT 1 FROM treatment_plans tp WHERE tp.clinic_id = patients.clinic_id AND tp.patient_id = patients.patient_id AND tp.setting = 'HomeVisit' AND tp.status = 'active') AS has_homevisit_plan${summaryFields}
      FROM patients WHERE ${where} ORDER BY updated_at DESC, patient_id LIMIT ? OFFSET ?`)
      .bind(...binds, pageSize, offset).all());
    return json({ patients: rows.map((row) => ({
      ...directory ? shapePatient(row,membership.role) : {patientId:row.patient_id,patientCode:"SIT-"+row.phone_normalized,name:row.name,startDate:row.start_date},
      activeSettings: [row.has_inclinic_plan ? "Inclinic" : null, row.has_homevisit_plan ? "HomeVisit" : null].filter(Boolean),
      ...(!summaryFields ? {} : {
        sessionSummary: {
          total: Number(row.total_sessions || 0),
          completed: Number(row.completed_sessions || 0),
          absent: Number(row.absent_sessions || 0),
          chargesMinor: Number(row.charges_minor || 0),
          lastSessionDate: row.last_session_date,
        },
      }),
    })), page, pageSize, total: Number(countRow?.total || 0) }, 200, requestId);
  });
}

export async function onRequestPost(context) {
  return runPatientApi(context, async ({ db, membership, requestId }) => {
    const input = await patientInput(context, { requireName: true, role: membership.role });
    const idempotencyKey = context.request.headers.get("Idempotency-Key");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey || "")) {
      throw new ApiError(400, "A UUID Idempotency-Key header is required.");
    }
    const createdAt = new Date().toISOString();
    const patientId = newId();
    const values = {
      name: input.name,
      phone: input.phone ?? null,
      phoneNormalized: input.phoneNormalized ?? null,
      age: input.age ?? null,
      gender: input.gender ?? null,
      address: input.address ?? null,
      startDate: input.startDate ?? null,
    };
    const findExisting = async () => {
      const event = await db.prepare(`SELECT record_id FROM audit_events WHERE clinic_id = ? AND action = 'patient.created' AND request_id = ?`)
        .bind(membership.clinicId, idempotencyKey).first();
      if (!event) return null;
      return db.prepare(`SELECT ${SEARCH_COLUMNS} FROM patients WHERE clinic_id = ? AND patient_id = ?`)
        .bind(membership.clinicId, event.record_id).first();
    };
    const samePayload = (row) => row && row.name === values.name && row.phone === values.phone && row.phone_normalized === values.phoneNormalized
      && row.age === values.age && row.gender === values.gender && row.address === values.address && row.start_date === values.startDate;

    const existing = await findExisting();
    if (existing) {
      if (!samePayload(existing)) throw new ApiError(409, "This Idempotency-Key was already used for a different request.");
      return json({ patient: shapePatient(existing, membership.role, true), sheetSync: await syncPatient(context.env,membership.clinicId,existing.patient_id), duplicate: true }, 200, requestId);
    }

    const statements = [
      db.prepare(`INSERT INTO patients (patient_id, clinic_id, name, phone, phone_normalized, age, gender, address, start_date, created_by_email, updated_by_email, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(patientId, membership.clinicId, values.name, values.phone, values.phoneNormalized, values.age, values.gender, values.address, values.startDate, membership.email, membership.email, createdAt, createdAt),
      auditStatement(db, { clinicId: membership.clinicId, actorEmail: membership.email, action: "patient.created", recordType: "patient", recordId: patientId, requestId: idempotencyKey, occurredAt: createdAt }),
    ];
    try {
      await db.batch(statements);
      const row = await db.prepare(`SELECT ${SEARCH_COLUMNS} FROM patients WHERE clinic_id = ? AND patient_id = ?`).bind(membership.clinicId, patientId).first();
      return json({ patient: shapePatient(row, membership.role, true), sheetSync: await syncPatient(context.env,membership.clinicId,row.patient_id), duplicate: false }, 201, requestId);
    } catch (cause) {
      const replay = await findExisting();
      if (replay) {
        if (samePayload(replay)) return json({ patient: shapePatient(replay, membership.role, true), sheetSync: await syncPatient(context.env,membership.clinicId,replay.patient_id), duplicate: true }, 200, requestId);
        throw new ApiError(409, "This Idempotency-Key was already used for a different request.");
      }
      throw cause;
    }
  });
}

