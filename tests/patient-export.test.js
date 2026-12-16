import {readFileSync} from "node:fs";
import {headings} from "../functions/_shared/patient-export.js";
import test from "node:test";
import assert from "node:assert/strict";
import { SqliteD1,seedPatientD1 } from "./helpers/patient-d1.js";
import { onRequestPost as create } from "../functions/api/patients.js";
import { onRequestPatch as edit } from "../functions/api/patients/[id].js";
import { onRequestPost as retry } from "../functions/api/patient-sync.js";

test("mobile ID, duplicate prevention, D1-first save and same-row Google Sheets retry",async t=>{
  const DB = new SqliteD1();
  const original = globalThis.fetch;
  t.after(()=>{DB.close();globalThis.fetch=original;});
    DB.sqlite.exec("INSERT INTO staff_members(email,full_name,role) VALUES('admin@example.test','Synthetic','admin')");
  DB.sqlite.exec(readFileSync("scripts/initialize-staging.sql","utf8"));
  const key = await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
  const bytes = await crypto.subtle.exportKey("pkcs8",key.privateKey);
  const env = {DB,GOOGLE_SHEET_ID:"directory",PATIENT_SHEET_ID:"demo-12345678901234567890",PATIENT_SHEET_CLINIC_ID:"6e2effdb-33bd-4a4f-a6ec-64dfeace8061",
    GOOGLE_SERVICE_ACCOUNT_EMAIL:"sita-clinic-staging@sita-clinic-staging.iam.gserviceaccount.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY:"-----BEGIN PRIVATE KEY-----\n"+Buffer.from(bytes).toString("base64")+"\n-----END PRIVATE KEY-----"};
  const rows=[[],headings],writes=[];
  globalThis.fetch=async (url,options)=>{
    if (url.includes("oauth2")) return Response.json({access_token:"mock"});
    const range=decodeURIComponent(url).split("/values/")[1].split("?")[0];
    if(range==="Patients!A:A") return Response.json({values:rows.slice(1).map(r=>r.slice(0,1))});
    const n=Number(range.match(/A(\d+)/)[1]);
    if(options.method==="PUT"){
      writes.push(url);
      rows[n]=JSON.parse(options.body).values[0];
      if(writes.length===1) return Response.json({}, {status:503});
    }
    return Response.json({range,values:[rows[n]||[]]});
  };
  const ctx = (body,id)=>({env,data:{staff:{role:"admin",email:"admin@example.test"}},params:{id},
    request:new Request("https://clinic.test/api/"+(id?"patients/"+id:Object.keys(body).length?"patients":"patient-sync"),{method:id?"PATCH":"POST",body:JSON.stringify(body),
      headers:{"Idempotency-Key":crypto.randomUUID(),"Content-Type":"application/json",Origin:"https://clinic.test"}})});
  assert.equal((await create(ctx({name:"Test"}))).status,400);
  const body = {name:"Test",phone:"98765 43210"};
  const saved = await create(ctx(body));
  assert.equal(saved.status,201);
  const {patient,sheetSync} = await saved.json();
  assert.equal(patient.patientCode,"SIT-9876543210");
  assert.equal(sheetSync,"pending");
  assert.equal((await create(ctx(body))).status,409);
  assert.ok(DB.sqlite.prepare("SELECT due FROM patient_exports").get().due>Date.now());
  DB.sqlite.exec("UPDATE patient_exports SET due=0");
  await Promise.all([retry(ctx({})),retry(ctx({}))]);
  assert.equal(DB.sqlite.prepare("SELECT pending FROM patient_exports").get().pending,0);
  assert.equal(writes.length,1);
  rows.splice(2,0,[crypto.randomUUID()]);
  const change=async input=>(await edit(ctx(input,patient.patientId))).json();
  const moved=await change({phone:"+91 9123456789",address:"=example"});
  assert.equal(moved.patient.patientId,patient.patientId);
  assert.equal(moved.patient.patientCode,"SIT-9123456789");
  assert.equal(moved.sheetSync,"synced");
  assert.match(decodeURIComponent(writes[1]),/Patients!A3:K3\?valueInputOption=RAW$/);
  assert.equal(rows[3][6],"'=example");
  assert.equal(rows[3].length,11);
  rows.push(rows[3]);
  assert.equal((await change({name:"Duplicate"})).sheetSync,"pending");
  assert.equal(DB.sqlite.prepare("SELECT issue FROM patient_exports").get().issue,"DUPLICATE");
  rows.pop();
  rows[3]=[];
  assert.equal((await change({name:"Missing"})).sheetSync,"pending");
  assert.equal(writes.length,2);
  assert.deepEqual(DB.sqlite.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("concurrent patient registrations respect mobile uniqueness and clinic idempotency", async t => {
  const DB = new SqliteD1();
  t.after(()=>DB.close());
  seedPatientD1(DB);
  const save = (phone,key=crypto.randomUUID()) => create({
    env:{DB},data:{staff:{role:"admin",email:"admin@example.test"}},
    request:new Request("https://clinic.test/api/patients",{
      method:"POST",headers:{"Idempotency-Key":key,"Content-Type":"application/json",Origin:"https://clinic.test"},
      body:JSON.stringify({name:"Synthetic",phone})
    })
  });
  const simultaneous = await Promise.all([save("00000-00001"),save("+91 00000 00001")]);
  assert.deepEqual(simultaneous.map(r=>r.status).sort(),[201,409]);
  const key = crypto.randomUUID();
  const replay = await Promise.all([save("0000000002",key),save("0000000002",key)]);
  assert.deepEqual(replay.map(r=>r.status).sort(),[200,201]);
  assert.equal(DB.sqlite.prepare("SELECT count(*) n FROM patients").get().n,2);
  assert.equal(DB.sqlite.prepare("SELECT count(*) n FROM patient_exports WHERE pending=1").get().n,2);
});
