import { runPatientApi, assertRole, readJson, assertFields, json } from "../_shared/patient-api.js";
import { syncPatient } from "../_shared/patient-export.js";
import { sheetReady } from "../_shared/config.js";

function status(context,retry) {
  return runPatientApi(context,async ({db,membership,requestId})=>{
    assertRole(membership,["admin"]);
    const id=membership.clinicId;
    const source=" FROM patient_exports e JOIN patients p USING(patient_id) WHERE p.clinic_id=? AND e.pending=1";
    if (retry) {
      assertFields(await readJson(context),[]);
      const {results}=await db.prepare("SELECT e.patient_id"+source+" AND e.due<=? ORDER BY e.last_try,e.sheet_row LIMIT 3")
        .bind(id,Date.now()).all();
      for (const job of results) await syncPatient(context.env,id,job.patient_id);
      await db.prepare("INSERT INTO portal_events(event_id,clinic_id,actor,subject,action) VALUES(?,?,?,'queue','sync_retry')")
        .bind(crypto.randomUUID(),id,membership.email).run();
    }
    const stats=await db.prepare("SELECT COUNT(*) pending,MIN(due) nextDue,MAX(issue) issue"+source).bind(id).first();
    return json({...stats,configured:sheetReady(context.env,id)},200,requestId);
  });
}
export const onRequestGet=context=>status(context,false);
export const onRequestPost=context=>status(context,true);
