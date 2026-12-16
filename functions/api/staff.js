import { ApiError, assertFields, assertRole, cleanText, json, readJson, runPatientApi } from "../_shared/patient-api.js";
import { derive, random, emailOf, seconds, usernameOf, validUsername } from "../_shared/password.js";
import { grants } from "../_shared/modules.js";
import { mobileDigits } from "../_shared/mobile.js";

const conflict = () => new ApiError(409,"Account changed or username/email unavailable. Reload and retry.");
const roles = ["doctor","staff"];

export function onRequestGet(context) {
  return runPatientApi(context,async ({db,membership,requestId})=>{
    assertRole(membership,["admin"]);
    const {results}=await db.prepare(`SELECT m.full_name,m.email,m.role,c.active AND m.active AS active,
        a.username,a.mobile,a.modules,a.staff_login,a.temporary_until,a.version
      FROM clinic_staff c JOIN staff_members m USING(email) LEFT JOIN staff_accounts a USING(email)
      WHERE c.clinic_id=? ORDER BY m.full_name`).bind(membership.clinicId).all();
    const events=await db.prepare(`SELECT actor,subject,action,detail,occurred_at FROM portal_events
      WHERE clinic_id=? ORDER BY rowid DESC LIMIT 100`).bind(membership.clinicId).all();
    return json({staff:results.map(r=>({...r,modules:grants(r.role,JSON.parse(r.modules || "[]"))})),events:events.results},200,requestId);
  });
}

async function suggest(db,name) {
  const prefix=name.toLowerCase().replace(/[^a-z0-9]+/g,".").replace(/^\.|\.$/g,"").slice(0,28) || "user";
  for (let i=0;i<4;i++) {
    const candidate=prefix+"."+crypto.randomUUID().slice(0,8);
    if (!await db.prepare("SELECT 1 FROM staff_accounts WHERE username=?").bind(candidate).first()) return candidate;
  }
  throw conflict();
}

export function onRequestPost(context) {
  return runPatientApi(context,async ({db,membership,requestId})=>{
    assertRole(membership,["admin"]);
    const input=await readJson(context);
    const {action}=input;
    if (action==="suggest") {
      assertFields(input,["action","fullName"]);
      return json({username:await suggest(db,cleanText(input.fullName,"Name",100,{required:true}))},200,requestId);
    }
    if (!["create","reset","enable","disable","edit"].includes(action))
      throw new ApiError(400,"Select an account action.");
    const creating=action==="create";
    const editing=creating || action==="edit";
    assertFields(input,["action","email",...(creating ? ["fullName","mobile","username","active"] : ["version"]),
      ...(editing ? ["role","modules","staffLogin"] : [])]);
    const email=emailOf(input.email);
    const clinic=membership.clinicId;
    const current=await db.prepare(`SELECT m.role,m.active,c.active AS linked,a.username,a.modules,a.staff_login,a.version,
        EXISTS(SELECT 1 FROM clinic_staff x WHERE x.email=m.email AND x.clinic_id<>?) AS elsewhere
      FROM staff_members m LEFT JOIN staff_accounts a USING(email)
      LEFT JOIN clinic_staff c ON c.email=m.email AND c.clinic_id=? WHERE m.email=?`).bind(clinic,clinic,email).first();
    if (current?.role==="admin" || current?.elsewhere || email===membership.email.toLowerCase()) throw conflict();
    if (creating) {
      if (current?.username || typeof input.active!=="boolean") throw conflict();
    } else if (!current?.username || current.linked==null || !Number.isInteger(input.version) || input.version!==current.version) throw conflict();
    const wasActive=Boolean(current?.active && current?.linked);
    if ((action==="reset" || action==="disable") && !wasActive || action==="enable" && wasActive) throw conflict();
    const active=creating ? input.active : action==="enable" || (wasActive && action!=="disable");
    const role=editing ? input.role : current.role;
    const modules=editing ? input.modules : JSON.parse(current.modules);
    const dual=editing ? input.staffLogin ?? false : Boolean(current.staff_login);
    const selected=grants(role,modules);
    if (!roles.includes(role) || typeof dual!=="boolean" || (dual && role!=="doctor") ||
        !Array.isArray(modules) || selected.length!==modules.length ||
        (active && !selected.length) || (dual && !grants("staff",selected).length))
      throw new ApiError(400,"Check role and module assignments.");
    const mobile=creating && mobileDigits(input.mobile);
    const name=creating && cleanText(input.fullName,"Name",100,{required:true});
    const username=creating ? usernameOf(input.username) || await suggest(db,name) : current.username;
    if (!validUsername(username) || (creating && !mobile)) throw new ApiError(400,"Check username and mobile.");
    const issue=active && ["create","enable","reset"].includes(action);
    const temporaryPassword=issue ? random() : null;
    const salt=issue ? random() : null;
    const digest=issue ? await derive(temporaryPassword,salt,context.env.PASSWORD_PEPPER) : null;
    const expires=issue ? seconds()+86400 : null;
    const assigned=JSON.stringify(selected);
    const activeFlag=Number(active);
    const commands=[];
    // Uniqueness and the version check run in the same atomic batch as all writes.
    // A failed conditional insert into the non-null event column aborts the batch.
    commands.push(db.prepare(`INSERT INTO portal_events(event_id,clinic_id,actor,subject,action,detail)
      VALUES(?,?,?,?,CASE WHEN
        COALESCE((SELECT version FROM staff_accounts WHERE email=?),0)=?
        AND NOT EXISTS(SELECT 1 FROM staff_members WHERE email=? AND role='admin')
        AND NOT EXISTS(SELECT 1 FROM clinic_staff WHERE email=? AND clinic_id<>?)
        AND EXISTS(SELECT 1 FROM password_sessions WHERE token_hash=? AND login_role='admin' AND expires_at>unixepoch())
        THEN ? END,?)`).bind(crypto.randomUUID(),clinic,membership.email,email,email,current?.version || 0,email,email,clinic,
        context.data.staff.sessionKey,action,JSON.stringify({role,modules:selected,staffLogin:dual,active})));
    if (creating) {
      commands.push(db.prepare(`INSERT INTO staff_members(email,full_name,role,active) VALUES(?,?,?,?)
        ON CONFLICT(email) DO UPDATE SET full_name=excluded.full_name,role=excluded.role,active=excluded.active,updated_at=CURRENT_TIMESTAMP`)
        .bind(email,name,role,activeFlag));
      commands.push(db.prepare(`INSERT INTO staff_accounts(email,username,mobile,modules,staff_login,salt,digest,temporary_until)
        VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(email) DO UPDATE SET username=excluded.username,mobile=excluded.mobile,
        modules=excluded.modules,staff_login=excluded.staff_login,salt=excluded.salt,digest=excluded.digest,
        temporary_until=excluded.temporary_until,version=staff_accounts.version+1`)
        .bind(email,username,mobile,assigned,Number(dual),salt,digest,expires));
    } else {
      commands.push(db.prepare("UPDATE staff_members SET role=?,active=?,updated_at=CURRENT_TIMESTAMP WHERE email=?")
        .bind(role,activeFlag,email));
      const keep=action==="edit" && active;
      commands.push(db.prepare(`UPDATE staff_accounts SET modules=?,staff_login=?,version=version+1
        ${keep ? "" : ",salt=?,digest=?,temporary_until=?"} WHERE email=?`)
        .bind(assigned,Number(dual),...(keep ? [] : [salt,digest,expires]),email));
    }
    commands.push(db.prepare(`INSERT INTO clinic_staff(clinic_id,email,role,active,created_at,updated_at)
      VALUES(?,?,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)
      ON CONFLICT(clinic_id,email) DO UPDATE SET role=excluded.role,active=excluded.active,updated_at=CURRENT_TIMESTAMP`)
      .bind(clinic,email,role,activeFlag));
    if (issue) commands.push(db.prepare("DELETE FROM staff_access_overrides WHERE email=?").bind(email));
    try { await db.batch(commands); }
    catch (err) {
      if (/UNIQUE|portal_events.action|constraint/i.test(String(err.message))) throw conflict();
      throw err;
    }
    return json({ok:true,username,...(issue ? {temporaryPassword,expires} : {})},creating?201:200,requestId);
  });
}
