import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SqliteD1 } from "./helpers/patient-d1.js";
import { onRequest } from "../functions/_middleware.js";
import { random } from "../functions/_shared/password.js";
import { onRequestPost as auth } from "../functions/api/auth/[action].js";
import { onRequestPost as logout } from "../functions/api/auth/logout.js";
import { onRequestPost as manage, onRequestGet as users } from "../functions/api/staff.js";
import { onRequestGet as me } from "../functions/api/me.js";
import { onRequestGet as list } from "../functions/api/sessions.js";
import { onRequestPost as savePatient } from "../functions/api/patients.js";
import { onRequestPost as saveSession } from "../functions/api/patients/[id]/sessions.js";
import { onRequestGet as preview, onRequestPost as issue } from "../functions/api/patients/[id]/invoices.js";
import { ownerSQL } from "../scripts/owner-access.js";

const origin="https://clinic.test";
const getCookie=response=>{
  assert.equal(response.status,200);
  const value=response.headers.get("Set-Cookie");
  assert.ok(value.startsWith("__Host-sita_portal_v2=") && value.includes("HttpOnly; Secure; SameSite=Strict"));
  return value.split(";")[0];
};
const owner={username:"owner",password:"a long synthetic password"};
const provision={action:"create",email:"new@example.test",fullName:"Synthetic",mobile:"9123456789",
  username:"new.user",active:true,role:"doctor",modules:["visitsView","invoiceView","patientsView"]};

async function fixture(t,enroll=true) {
  const DB=new SqliteD1();
  const db=DB.sqlite;
  t.after(()=>DB.close());
  const env={DB,SESSION_SECRET:random(),PASSWORD_PEPPER:random()};
  db.exec("INSERT INTO staff_members(email,full_name,role) VALUES('owner@example.test','Owner','admin')");
  const init=readFileSync("scripts/initialize-staging.sql","utf8");
  db.exec(init);
  db.exec(init);
  assert.equal(db.prepare("SELECT count(*) n FROM clinic_staff").get().n,1);
  const invitation=random();
  db.exec(await ownerSQL("issue",invitation));
  const setup={...owner,confirmPassword:owner.password,invitation,fullName:"Test Owner",email:"owner@example.test",mobile:"+91 98765 43210"};
  function call(path,body,cookie="",handler,options={}) {
    const [resource,action]=path.split("/");
    const request=new Request(origin+"/api/"+path,{
      method:options.method || (body?"POST":"GET"),
      headers:{Origin:origin,"Content-Type":"application/json",cookie,...options.headers},
      body:body?JSON.stringify(body):undefined
    });
    const ctx={env,request,params:{action,id:action},data:{}};
    const fn=handler || (resource==="auth" ? (action==="logout"?logout:auth) :
      resource==="me"?me:resource==="staff"?(body?manage:users):()=>Response.json({}));
    ctx.next=()=>fn(ctx);
    return onRequest(ctx);
  }
  let admin="";
  if (enroll) {
    const res=await call("auth/setup",setup);
    assert.equal(res.status,201);
    assert.deepEqual(await res.json(),{ok:true});
    admin=getCookie(await call("auth/admin",owner));
  }
  return {db,env,setup,call,admin};
}

test("first owner registration requires eligible membership, matching identity and an unused 30-minute grant",async t=>{
  const {call,db,setup}=await fixture(t,false);
  const grant=db.prepare("SELECT * FROM owner_setup").get();
  assert.equal(grant.expires_at-grant.issued_at,1800);
  assert.ok(grant.digest!==setup.invitation);
  for (const change of [{email:"other@example.test"},{invitation:random()},{confirmPassword:"different"}])
    assert.ok([400,409].includes((await call("auth/setup",{...setup,...change})).status));
  db.exec("UPDATE owner_setup SET issued_at=unixepoch()-1801");
  assert.equal((await call("auth/setup",setup)).status,409);
  const invitation=random();
  db.exec(await ownerSQL("issue",invitation));
  const attempts=await Promise.all(["owner","other"].map(username=>call("auth/setup",{...setup,username,invitation})));
  assert.deepEqual(attempts.map(r=>r.status).sort(),[201,409]);
  assert.equal((await call("auth/setup",{...setup,invitation})).status,409);
  assert.equal(db.prepare("SELECT count(*) n FROM staff_accounts").get().n,1);
  assert.equal(db.prepare("SELECT count(*) n FROM staff_members").get().n,1);
  assert.ok(db.prepare("SELECT consumed_at FROM owner_setup").get().consumed_at);
  assert.equal(db.prepare("SELECT count(*) n FROM portal_events WHERE action='owner_registered'").get().n,1);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("authentication has strict origin, validation, privacy, session expiry and legacy isolation",async t=>{
  const {call,db,env,admin}=await fixture(t);
  for (const path of ["auth/login","auth/register","auth/request","auth/verify"]) assert.equal((await call(path,{})).status,404);
  assert.equal((await call("auth/admin")).status,405);
  for (const path of ["auth/admin","auth/setup","auth/logout","auth/change"]) {
    for (const value of ["null","https://other.example",""])
      assert.equal((await call(path,{},admin,null,{headers:{Origin:value}})).status,403);
  }
  for (const password of ["x".repeat(14),"x".repeat(129)]) assert.equal((await call("auth/admin",{...owner,password})).status,401);
  assert.equal((await call("auth/admin",{...owner,role:"admin"})).status,400);
  const missing=await call("auth/admin",{...owner,username:"unknown"});
  const wrong=await call("auth/admin",{...owner,password:"a different test password"});
  assert.equal(missing.status,401);
  assert.equal(await missing.text(),await wrong.text());
  const res=await call("auth/admin",{...owner,username:" OWNER "});
  assert.ok(res.headers.get("Set-Cookie").includes("Max-Age=28800"));
  assert.deepEqual(await res.json(),{ok:true,changeRequired:false});
  const profile=await call("me",null,admin);
  assert.deepEqual(Object.keys(await profile.json()).sort(),["email","fullName","modules","role"]);
  assert.equal(profile.headers.get("Cache-Control"),"no-store");
  assert.equal((await call("me",null,admin.replace("__Host-sita_portal_v2","sita_staff_session"))).status,401);
  const redirect=await onRequest({env,request:new Request(origin+"/clinic/")});
  assert.equal(redirect.status,302);
  assert.equal(redirect.headers.get("Cache-Control"),"no-store");
  for (const sql of ["UPDATE clinics SET archived_at='closed'","INSERT INTO staff_access_overrides VALUES('owner@example.test',1,'owner@example.test','now')"]) {
    db.exec("SAVEPOINT check_access");
    db.exec(sql);
    assert.equal((await call("me",null,admin)).status,401);
    db.exec("ROLLBACK TO check_access; RELEASE check_access");
  }
  assert.equal((await call("auth/logout",{},admin)).status,200);
  assert.equal((await call("me",null,admin)).status,401);
  db.exec("UPDATE password_sessions SET expires_at=0");
  assert.equal((await call("me",null,getCookie(res))).status,401);
});

test("user, IP and distributed D1 counters bound the cost of password operations",async t=>{
  const {call,db}=await fixture(t,false);
  const attempt=(username,ip)=>call("auth/staff",{username,password:"short"},"",null,{headers:{"CF-Connecting-IP":ip}});
  for (let i=0;i<9;i++) assert.equal((await attempt("user","test"+i)).status,i===8?429:401);
  for (let i=0;i<31;i++) assert.equal((await attempt("u00"+i,"shared")).status,i===30?429:401);
  for (let i=0;i<141;i++) assert.equal((await attempt("more"+i,"ip"+i)).status,i===140?429:401);
  db.exec("UPDATE password_limits SET until_at=0");
  assert.equal((await attempt("user","shared")).status,401);
});

test("admin cannot be created, disabled or demoted through staff management",async t=>{
  const {admin,call,db}=await fixture(t);
  assert.equal((await call("staff",{...provision,role:"admin"},admin)).status,400);
  assert.equal((await call("staff",{action:"disable",email:"owner@example.test",version:1},admin)).status,409);
  assert.throws(()=>db.exec("UPDATE staff_members SET active=0"),/last administrator/);
  assert.throws(()=>db.exec("UPDATE clinic_staff SET active=0"),/protected administrator/);
  assert.equal((await call("staff",{...provision,role:"staff",modules:["doctorView"]},admin)).status,400);
  assert.equal((await call("staff",{...provision,modules:["dashboardView"]},admin)).status,400);
  assert.equal((await call("staff",{...provision,username:"OWNER"},admin)).status,409);
  assert.equal(db.prepare("SELECT count(*) n FROM staff_members").get().n,1);
});

test("Doctor creation, first change, reset, disable and re-enable invalidate prior credentials",async t=>{
  const {admin,call,db}=await fixture(t);
  const create=await call("staff",provision,admin);
  assert.equal(create.status,201);
  const {username,temporaryPassword}=await create.json();
  assert.ok(/^[\w-]{43}$/.test(temporaryPassword));
  const temp={username,password:temporaryPassword};
  const stored=db.prepare("SELECT salt,digest,temporary_until FROM staff_accounts WHERE username=?").get(username);
  assert.ok(stored.salt.length===43 && stored.digest.length===43 && stored.digest!==temporaryPassword);
  assert.ok(stored.temporary_until>Date.now()/1000);
  assert.ok(!(await (await call("staff",null,admin)).text()).includes(temporaryPassword));
  for (const role of ["admin","staff"]) assert.equal((await call("auth/"+role,temp)).status,401);
  const response=await call("auth/doctor",temp);
  const limited=getCookie(response);
  assert.equal((await response.json()).changeRequired,true);
  for(const path of ["me","patients","dashboard","staff"]) assert.equal((await call(path,null,limited)).status,401);
  assert.equal((await call("auth/change",{password:temporaryPassword,confirmPassword:temporaryPassword},limited)).status,400);
  const change={password:owner.password,confirmPassword:owner.password};
  assert.equal((await call("auth/change",change,limited)).status,200);
  assert.equal((await call("auth/change",change,limited)).status,401);
  assert.equal((await call("auth/doctor",temp)).status,401);
  const login={username,password:owner.password};
  const doctor=getCookie(await call("auth/doctor",login));
  for(const path of ["staff","dashboard","patient-sync"]) assert.equal((await call(path,null,doctor)).status,403);
  assert.equal((await call("staff",provision,doctor)).status,403);
  const act=(action,version)=>call("staff",{action,email:provision.email,version},admin);
  const reset=await (await act("reset",2)).json();
  assert.ok(reset.temporaryPassword && reset.temporaryPassword!==temporaryPassword);
  assert.equal((await call("me",null,doctor)).status,401);
  assert.equal((await act("reset",2)).status,409);
  assert.equal((await call("auth/doctor",login)).status,401);
  const pending=getCookie(await call("auth/doctor",{username,password:reset.temporaryPassword}));
  assert.equal((await act("disable",3)).status,200);
  assert.equal((await call("auth/change",change,pending)).status,401);
  assert.equal((await act("reset",4)).status,409);
  assert.equal((await call("auth/doctor",{username,password:reset.temporaryPassword})).status,401);
  const fresh=await (await act("enable",4)).json();
  assert.ok(fresh.temporaryPassword && fresh.temporaryPassword!==reset.temporaryPassword);
  assert.deepEqual(db.prepare("SELECT action FROM portal_events ORDER BY rowid").all().map(e=>e.action).slice(-5),
    ["create","password_changed","reset","disable","enable"]);
});

test("owner-controlled recovery uses an expiring temporary credential and compare-and-swap version",async t=>{
  const {env,db,call,admin}=await fixture(t);
  const password=random();
  const sql=await ownerSQL("recover",password,env.PASSWORD_PEPPER,1);
  assert.ok(!sql.includes(password) && !sql.includes(env.PASSWORD_PEPPER));
  db.exec(sql);
  db.exec(sql);
  assert.equal(db.prepare("SELECT version FROM staff_accounts").get().version,2);
  assert.equal((await call("me",null,admin)).status,401);
  assert.equal((await call("auth/admin",owner)).status,401);
  const restricted=getCookie(await call("auth/admin",{...owner,password}));
  assert.equal((await call("dashboard",null,restricted)).status,401);
  db.exec("UPDATE staff_accounts SET temporary_until=1");
  assert.equal((await call("auth/admin",{...owner,password})).status,401);
});

test("Staff and secondary Staff sessions filter clinical fields and permission edits invalidate sessions",async t=>{
  const {call,admin,db}=await fixture(t);
  const created=await call("patients",{name:"Synthetic",phone:"+91 91234 56789"},admin,savePatient,{headers:{"Idempotency-Key":crypto.randomUUID()}});
  const {patient}=await created.json();
  const path="patients/"+patient.patientId;
  const visit={sessionDate:"2026-01-01",setting:"Inclinic",attendance:"Completed",feeMinor:1250,notes:"restricted text"};
  assert.equal((await call(path+"/sessions",visit,admin,saveSession)).status,201);
  for(const role of ["staff","doctor"]) {
    const modules=role==="doctor"?[...provision.modules,"doctorView"]:["visitsView"];
    const input={...provision,role,email:role+"@example.test",username:"",staffLogin:role==="doctor",modules};
    const {username,temporaryPassword}=await (await call("staff",input,admin)).json();
    assert.match(username,/^synthetic\.[a-f0-9]{8}$/);
    const pending=getCookie(await call("auth/staff",{username,password:temporaryPassword}));
    const password=random();
    assert.equal((await call("auth/change",{password,confirmPassword:password},pending)).status,200);
    const staff=getCookie(await call("auth/staff",{username,password}));
    const info=await (await call("me",null,staff)).json();
    assert.equal(info.role,"staff");
    assert.ok(!info.modules.includes("doctorView") && !info.modules.includes("invoiceView"));
    for(const target of [path+"/assessments",path+"/invoices","dashboard","staff","patient-sync"])
      assert.equal((await call(target,null,staff)).status,403);
    assert.equal((await call(path+"/sessions",visit,staff,saveSession)).status,400);
    const result=await (await call("sessions?clinical=1",null,staff,list)).json();
    assert.equal(result.sessions.length,1);
    assert.ok(!("notes" in result.sessions[0]) && !("feeMinor" in result.sessions[0]));
    if(role==="doctor") {
      const doctor=getCookie(await call("auth/doctor",{username,password}));
      const invoice=await call(path+"/invoices",{clinicName:"Test"},doctor,issue);
      assert.equal(invoice.status,201);
      assert.equal((await invoice.json()).totalMinor,1250);
      const billing=await call(path+"/invoices",null,doctor,preview);
      assert.doesNotMatch(await billing.text(),/restricted text|notes|treatments/);
    }
    const change={action:"edit",email:input.email,role,version:2,modules:["homeView"]};
    assert.equal((await call("staff",change,admin)).status,200);
    assert.equal((await call("me",null,staff)).status,401);
  }
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
});

test("role ceilings, direct requests and separate entry pages",async()=>{
  const {grants,permitted,modules}=await import("../functions/_shared/modules.js");
  const all=grants("admin",[]);
  assert.equal(all.length,9);
  assert.deepEqual(grants("doctor",all),modules);
  assert.equal(grants("staff",all).length,5);
  const allows=(module,path,method="GET")=>permitted({role:"doctor",modules:[module]},new URL(origin+"/api/"+path),method);
  for(const [module,path,method] of [["clinicView","sessions?setting=Inclinic"],["homeView","sessions?setting=HomeVisit"],["invoiceView","patients/p/invoices"],["doctorView","patients/p/assessments"],["patientFormView","patients","POST"],["patientsView","patients/p"],["visitsView","sessions"]]){
    assert.ok(allows(module,path,method));
    assert.ok(!allows("dashboardView",path,method));
    assert.ok(!allows(module,"patients/p/archive","POST"));
  }
  const html=path=>readFileSync(path+"index.html","utf8");
  assert.doesNotMatch(html(""),/staff-login|super-admin|doctor\/login/);
  for(const page of ["doctor/login/","staff-login/"]) assert.doesNotMatch(html(page),/super-admin|register/i);
  assert.doesNotMatch(html("staff-login/"),/doctor/i);
});

test("runtime binding checks separate authentication from patient synchronization",async t=>{
  const {call,env}=await fixture(t,false);
  assert.equal((await (await call("auth/setup")).json()).open,true);
  env.PASSWORD_PEPPER=env.SESSION_SECRET;
  assert.equal((await call("auth/admin",owner)).status,503);
  assert.equal((await (await call("auth/setup")).json()).open,false);
  const {sheetReady}=await import("../functions/_shared/config.js");
  const id="6e2effdb-33bd-4a4f-a6ec-64dfeace8061";
  const bindings={PATIENT_SHEET_ID:random(),GOOGLE_SHEET_ID:random(),PATIENT_SHEET_CLINIC_ID:id,
    GOOGLE_SERVICE_ACCOUNT_EMAIL:"sita-clinic-staging@sita-clinic-staging.iam.gserviceaccount.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY:"-----BEGIN PRIVATE KEY-----\n"+Buffer.alloc(600).toString("base64")+"\n-----END PRIVATE KEY-----"};
  assert.ok(sheetReady(bindings,id));
  assert.ok(!sheetReady({...bindings,GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY:"-----BEGIN PRIVATE KEY-----"},id));
  assert.ok(!sheetReady({...bindings,PATIENT_SHEET_ID:bindings.GOOGLE_SHEET_ID},id));
  assert.ok(!sheetReady({...bindings,GOOGLE_SERVICE_ACCOUNT_EMAIL:"wrong@example.test"},id));
  assert.ok(!sheetReady(bindings,random()));
});

test("single-module and empty grants restrict every protected route through actual middleware",async t=>{
  const {call,db,admin}=await fixture(t);
  const created=await (await call("staff",provision,admin)).json();
  const temp=getCookie(await call("auth/doctor",{username:created.username,password:created.temporaryPassword}));
  const password=random();
  assert.equal((await call("auth/change",{password,confirmPassword:password},temp)).status,200);
  const cookie=getCookie(await call("auth/doctor",{username:created.username,password}));
  const grants={
    patientFormView:["POST patients","GET patients/id","PATCH patients/id"],
    patientsView:["GET patients","GET patients/id","GET patients/id/sessions"],
    doctorView:["GET patients","GET patients/id/assessments","POST patients/id/assessments","GET patients/id/treatment-plans","POST patients/id/treatment-plans"],
    visitsView:["GET patients","GET sessions","GET sessions?setting=Inclinic","GET sessions?setting=HomeVisit","PATCH sessions/id","GET patients/id/sessions","POST patients/id/sessions"],
    clinicView:["GET sessions?setting=Inclinic"],
    homeView:["GET sessions?setting=HomeVisit"],
    invoiceView:["GET patients","GET patients/id/invoices","POST patients/id/invoices"],
    none:[]
  };
  const matrix=new Set([...Object.values(grants).flat(),"POST staff","GET staff","GET dashboard","GET patient-sync","POST patient-sync","POST patients/id/archive","DELETE patients/id"]);
  for(const [module,allowed] of Object.entries(grants)){
    db.prepare("UPDATE staff_accounts SET modules=? WHERE username=?").run(JSON.stringify(module==="none"?[]:[module]),created.username);
    for(const op of matrix){
      const [method,path]=op.split(" ");
      const r=await call(path,null,cookie,()=>Response.json({}),{method});
      assert.equal(r.status,allowed.includes(op)?200:403,module+" "+op);
    }
  }
});

test("invalid usernames, disabled identities and unknown users give the same sign-in error",async t=>{
  const {call,admin}=await fixture(t);
  await call("staff",{...provision,active:false},admin);
  const messages=new Set();
  for(const username of ["a","x".repeat(49),"user name","unknown",provision.username]){
    const r=await call("auth/doctor",{username,password:random()});
    assert.equal(r.status,401);
    messages.add(await r.text());
  }
  assert.equal(messages.size,1);
});
