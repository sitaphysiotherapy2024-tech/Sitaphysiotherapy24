import { ApiError, assertFields, auditStatement, cleanText, json, readJson, runPatientApi } from "../../../_shared/patient-api.js";

function invoice(context,issue) {
  return runPatientApi(context,async ({db,membership,requestId})=>{
    const {clinicId,email,billing}=membership;
    if (!billing) throw new ApiError(403,"Invoice access required.");
    const id=context.params.id;
    const patient=await db.prepare(`SELECT patient_id AS patientId, name, 'SIT-'||phone_normalized AS patientCode
      FROM patients WHERE clinic_id=? AND patient_id=? AND archived_at IS NULL`).bind(clinicId,id).first();
    if (!patient) throw new ApiError(404,"Patient was not found.");
    if (!issue) {
      const savedId=new URL(context.request.url).searchParams.get("invoiceId");
      if (savedId) {
        const saved=await db.prepare("SELECT snapshot FROM invoices WHERE clinic_id=? AND patient_id=? AND invoice_id=?").bind(clinicId,id,savedId).first();
        if (!saved) throw new ApiError(404,"Invoice was not found.");
        return json(JSON.parse(saved.snapshot),200,requestId);
      }
    }
    const sessions=(await db.prepare(`SELECT session_date AS sessionDate,setting,attendance,fee_minor AS feeMinor
      FROM therapy_sessions WHERE clinic_id=? AND patient_id=? AND archived_at IS NULL AND attendance='Completed'
      ORDER BY session_date,session_id`).bind(clinicId,id).all()).results;
    const totalMinor=sessions.reduce((sum,row)=>sum+row.feeMinor,0);
    if (!Number.isSafeInteger(totalMinor)) throw new ApiError(409,"Check charge amounts.");
    const result={patient,sessions,totalMinor};
    if (!issue) {
      const history=(await db.prepare("SELECT invoice_id AS invoiceId,issued_at AS issuedAt FROM invoices WHERE clinic_id=? AND patient_id=? ORDER BY issued_at DESC").bind(clinicId,id).all()).results;
      return json({...result,history},200,requestId);
    }
    const input=await readJson(context);
    assertFields(input,["clinicName"]);
    const clinicName=cleanText(input.clinicName,"Clinic name",160,{required:true});
    const invoiceId=crypto.randomUUID(),issuedAt=new Date().toISOString();
    const snapshot={...result,clinicName,invoiceId,issuedAt};
    await db.batch([
      db.prepare("INSERT INTO invoices VALUES(?,?,?,?,?,?,?)").bind(invoiceId,clinicId,id,email,issuedAt,totalMinor,JSON.stringify(snapshot)),
      auditStatement(db,{clinicId,actorEmail:email,action:"invoice.issued",recordType:"invoice",recordId:invoiceId,requestId,occurredAt:issuedAt})
    ]);
    return json(snapshot,201,requestId);
  });
}
export const onRequestGet=context=>invoice(context,false);
export const onRequestPost=context=>invoice(context,true);
