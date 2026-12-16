// HTTP integration checks against the native Wrangler Pages dev server.
// Uses only synthetic identities and an isolated local D1 database.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const base="http://127.0.0.1:8788";
const invitation=JSON.parse(await readFile(".wrangler/local/invitation.json","utf8")).invitation;
const password="Synthetic-Owner-Password-Only";
const run=Date.now().toString(36);
async function request(path,{method="GET",body,cookie}={}) {
  return fetch(base+path,{redirect:"manual",method,headers:{
    ...(body?{"Content-Type":"application/json",Origin:base}:{}),
    ...(cookie?{Cookie:cookie}:{})
  },body:body?JSON.stringify(body):undefined});
}
async function expectPage(path,entry) {
  const response=await request(path);
  assert.equal(response.status,200,path);
  const html=await response.text();
  assert.match(html,new RegExp('data-entry="'+entry+'"'));
  assert.match(html,/\/staff-login\/login\.js/);
  assert.doesNotMatch(html,/email OTP|send OTP|resend OTP|verify OTP/i);
  return html;
}
const home=await request("/");
assert.equal(home.status,200);
const homeHtml=await home.text();
assert.match(homeHtml,/id="publicSite"/);
assert.doesNotMatch(homeHtml,/staff-login|super-admin|doctor\/login|href=["']\/clinic\//i);
const adminHtml=await expectPage("/super-admin/login/","admin");
assert.match(adminHtml,/Super Admin login/i);
assert.doesNotMatch(adminHtml,/Doctor login|Staff login|Create (?:Doctor|Staff)/i);
const doctorHtml=await expectPage("/doctor/login/","doctor");
assert.match(doctorHtml,/value="doctor"/);
assert.match(doctorHtml,/value="staff"/);
assert.doesNotMatch(doctorHtml,/super-admin|register/i);
const staffHtml=await expectPage("/staff-login/","staff");
assert.doesNotMatch(staffHtml,/doctor|super-admin|register/i);

assert.equal((await request("/clinic/")).status,302);
assert.equal((await request("/api/auth/setup")).status,200);
const setup=await request("/api/auth/setup");
const setupOpen=(await setup.json()).open;
for(const role of ["doctor","staff"]) {
  const denied=await request("/api/auth/"+role,{method:"POST",body:{username:"owner",password}});
  assert.equal(denied.status,401);
}
let ownerName="synthetic.owner";
if(setupOpen) {
  const registration=await request("/api/auth/setup",{method:"POST",body:{
    fullName:"Synthetic Owner",email:"owner@example.test",mobile:"9000000001",
    username:ownerName,password,confirmPassword:password,invitation
  }});
  assert.equal(registration.status,201,await registration.clone().text());
  assert.equal((await request("/super-admin/setup/")).status,404);
}
const adminLogin=await request("/api/auth/admin",{method:"POST",body:{username:ownerName,password}});
assert.equal(adminLogin.status,200);
const adminCookie=adminLogin.headers.get("set-cookie").split(";")[0];
assert.match(adminLogin.headers.get("set-cookie"),/HttpOnly; Secure; SameSite=Strict/);
assert.equal((await (await request("/api/me",{cookie:adminCookie})).json()).role,"admin");
assert.equal((await request("/api/dashboard",{cookie:adminCookie})).status,200);

const created={};
for(const role of ["doctor","staff"]) {
  const user={action:"create",email:role+"."+run+"@example.test",fullName:"Synthetic "+role,
    mobile:role==="doctor"?"9000000002":"9000000003",username:"synthetic."+role+"."+run,
    active:true,role,modules:["patientsView"]};
  const response=await request("/api/staff",{method:"POST",cookie:adminCookie,body:user});
  assert.equal(response.status,201,await response.clone().text());
  created[role]=await response.json();
  assert.ok(created[role].temporaryPassword);
  assert.equal((await request("/api/auth/admin",{method:"POST",body:{username:user.username,password:created[role].temporaryPassword}})).status,401);
  const wrongRole=role==="doctor"?"staff":"doctor";
  assert.equal((await request("/api/auth/"+wrongRole,{method:"POST",body:{username:user.username,password:created[role].temporaryPassword}})).status,401);
  const selected=role==="doctor"?"doctor":"staff";
  const first=await request("/api/auth/"+selected,{method:"POST",body:{username:user.username,password:created[role].temporaryPassword}});
  assert.equal(first.status,200);
  assert.equal((await first.json()).changeRequired,true);
  const firstCookie=first.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("/api/me",{cookie:firstCookie})).status,401);
  const nextPassword="Synthetic-"+role+"-Replacement-Password";
  assert.equal((await request("/api/auth/change",{method:"POST",cookie:firstCookie,body:{
    password:nextPassword,confirmPassword:nextPassword
  }})).status,200);
  const login=await request("/api/auth/"+selected,{method:"POST",body:{username:user.username,password:nextPassword}});
  assert.equal(login.status,200);
  const session=login.headers.get("set-cookie").split(";")[0];
  const me=await request("/api/me",{cookie:session});
  assert.equal(me.status,200);
  assert.equal((await me.json()).role,role);
  assert.equal((await request("/api/dashboard",{cookie:session})).status,403);
  assert.equal((await request("/api/staff",{cookie:session})).status,403);
  assert.equal((await request("/clinic/clinic.js",{cookie:session})).status,200);
  if(role==="doctor") {
    assert.equal((await request("/api/auth/staff",{method:"POST",body:{username:user.username,password:nextPassword}})).status,401);
  }
  assert.equal((await request("/api/auth/logout",{method:"POST",cookie:session,body:{}})).status,200);
  assert.equal((await request("/api/me",{cookie:session})).status,401);
  const updated=await request("/api/staff",{method:"POST",cookie:adminCookie,body:{
    action:"edit",email:user.email,version:2,role,modules:["homeView"]
  }});
  assert.equal(updated.status,200);
  assert.equal((await request("/api/me",{cookie:session})).status,401);
  console.log("PASS synthetic "+role+" role, forced password change, scope, revocation, logout");
}
assert.equal((await request("/api/staff",{method:"GET",cookie:adminCookie})).status,200);
assert.equal((await request("/api/auth/login",{method:"POST",body:{username:"synthetic.owner",password}})).status,404);
assert.equal((await request("/api/auth/register",{method:"POST",body:{}})).status,404);
assert.equal((await request("/api/auth/request",{method:"POST",body:{}})).status,404);
assert.equal((await request("/api/auth/verify",{method:"POST",body:{}})).status,404);
assert.equal((await request("/api/auth/admin",{method:"POST",body:{username:"synthetic.owner",password:"incorrect-password-value"}})).status,401);
assert.equal((await request("/api/auth/logout",{method:"POST",cookie:adminCookie,body:{}})).status,200);
assert.equal((await request("/api/me",{cookie:adminCookie})).status,401);
assert.deepEqual((await (await request("/api/auth/setup")).json()).open,false);
console.log("PASS patient homepage, role pages, owner setup/login, admin APIs and retired OTP routes");
