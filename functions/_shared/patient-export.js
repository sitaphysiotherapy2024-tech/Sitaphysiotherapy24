import { sheetRequest } from "./google-sheet.js";
import { sheetReady } from "./config.js";
import { isUuid } from "./patient-api.js";

export const headings=["UUID","Patient ID","Mobile","Name","Age","Gender","Address","Start date","Created","Updated","Archived"];
const safeCell=value=>typeof value==="string" && /^[\s\u0000-\u001f]*[=+@-]/.test(value) ? "'"+value : value??"";
const same=(a,b)=>b.every((v,i)=>(a[i]??"")===v);
const invalid=reason=>{throw new Error(reason);};
const reasons=["HEADER","DUPLICATE","ROW_CHANGED","INVALID_UUID","UNCONFIRMED","LEASE","MOBILE"];
const owns=`EXISTS(SELECT 1 FROM export_lock WHERE owner=? AND until_ms>?)`;

async function indexOfPatient(request,id) {
  const rows=(await request("A:A")).values;
  if (!Array.isArray(rows) || rows[0]?.[0]!=="UUID") invalid("HEADER");
  const found=new Map();
  rows.slice(1).forEach((row,i)=>{
    if (!row[0]) return;
    if (!isUuid(row[0])) invalid("INVALID_UUID");
    const uuid=row[0].toLowerCase();
    if (found.has(uuid)) invalid("DUPLICATE");
    found.set(uuid,i+2);
  });
  return {position:found.get(id.toLowerCase()),end:rows.length+1};
}

// Sheets provides range updates without conditional compare-and-swap. Only this
// D1 database may write to the worksheet. Never sort the live range manually.
async function deliver(env,p,owner) {
  const db=env.DB;
  const sheet={...env,GOOGLE_SHEET_ID:env.PATIENT_SHEET_ID};
  const read=range=>sheetRequest(sheet,"Patients!"+range+"?valueRenderOption=FORMULA");
  const header=(await read("A1:K1")).values?.[0];
  if (!Array.isArray(header) || !same(header,headings)) invalid("HEADER");
  if (!/^\d{10}$/.test(p.phone_normalized || "")) invalid("MOBILE");
  const cells=[p.patient_id,"SIT-"+p.phone_normalized,p.phone,p.name,p.age,p.gender,p.address,
    p.start_date,p.created_at,p.updated_at,p.archived_at].map(safeCell);
  const {position,end}=await indexOfPatient(read,p.patient_id);
  const n=position || p.remote_row || Math.max(end,p.sheet_row+1,p.next_row);
  const range="A"+n+":K"+n;
  const readRow=async ()=>{
    const data=await read(range);
    if (typeof data.range!=="string" || data.range.replaceAll("'","")!=="Patients!"+range ||
      (data.values!==undefined && !Array.isArray(data.values))) invalid("ROW_CHANGED");
    return data.values?.[0] || [];
  };
  const row=await readRow();
  if (position ? row[0]!==p.patient_id : row.some(v=>v!=="" && v!=null)) invalid("ROW_CHANGED");
  if (!position && p.confirmed) invalid("ROW_CHANGED");
  // Reserve before PUT so a timeout can be reconciled against the same target.
  const reserved=await db.prepare(`UPDATE patient_exports SET remote_row=?,issue='UNCONFIRMED'
    WHERE patient_id=? AND revision=? AND ${owns} RETURNING remote_row`)
    .bind(n,p.patient_id,p.revision,owner,Date.now()+6000).first();
  if (!reserved) invalid("LEASE");
  if (!same(row,cells)) {
    await sheetRequest(sheet,"Patients!"+range+"?valueInputOption=RAW",{
      method:"PUT",body:JSON.stringify({values:[cells]})
    });
    if (!same(await readRow(),cells)) invalid("UNCONFIRMED");
  }
  if ((await indexOfPatient(read,p.patient_id)).position!==n) invalid("UNCONFIRMED");
  const saved=await db.prepare(`UPDATE patient_exports SET confirmed=1,pending=0,attempts=0,due=0,issue=NULL
    WHERE patient_id=? AND revision=? AND ${owns} RETURNING sheet_row`)
    .bind(p.patient_id,p.revision,owner,Date.now()).first();
  return saved ? "synced" : "pending";
}

export async function syncPatient(env,clinicId,id) {
  if (!sheetReady(env,clinicId)) return "pending";
  const db=env.DB,owner=crypto.randomUUID(),now=Date.now();
  let job,locked;
  try {
    locked=await db.prepare(`INSERT INTO export_lock VALUES(1,?,?)
      ON CONFLICT(singleton) DO UPDATE SET owner=excluded.owner,until_ms=excluded.until_ms
      WHERE until_ms<=? RETURNING singleton`).bind(owner,now+60000,now).first();
    if (!locked) return "pending";
    job=await db.prepare(`SELECT p.patient_id,p.phone_normalized,p.phone,p.name,p.age,p.gender,p.address,
      p.start_date,p.created_at,p.updated_at,p.archived_at,e.*,
      (SELECT COALESCE(MAX(remote_row),1)+1 FROM patient_exports) AS next_row FROM patients p JOIN patient_exports e USING(patient_id)
      WHERE p.clinic_id=? AND p.patient_id=?`).bind(clinicId,id).first();
    if (!job || !job.pending || job.due>now) return job?.pending===0 ? "synced" : "pending";
    await db.prepare("UPDATE patient_exports SET last_try=? WHERE patient_id=?").bind(now,id).run();
    return await deliver(env,job,owner);
  } catch (err) {
    if (job) {
      const issue=reasons.includes(err.message) ? err.message : "UNCONFIRMED";
      const due=Date.now()+Math.min(3600000,30000*2**Math.min(7,job.attempts));
      await db.prepare(`UPDATE patient_exports SET attempts=attempts+1,due=?,issue=?
        WHERE patient_id=? AND revision=? AND ${owns}`).bind(due,issue,id,job.revision,owner,Date.now()).run().catch(()=>{});
    }
    return "pending";
  } finally {
    if (locked) await db.prepare("DELETE FROM export_lock WHERE owner=?").bind(owner).run().catch(()=>{});
  }
}
