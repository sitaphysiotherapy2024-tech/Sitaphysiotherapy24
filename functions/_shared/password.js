import { base64url, hmac, constantTimeEqual, sessionCookie } from "./auth.js";
import { ApiError, json, readJson, assertFields, cleanText } from "./patient-api.js";
import { authReady } from "./config.js";
import { mobileDigits } from "./mobile.js";

const encode = value => new TextEncoder().encode(value);
export const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
export const seconds = () => Math.floor(Date.now()/1000);
export const usernameOf = value => typeof value==="string" ? value.trim().toLowerCase() : "";
export const validUsername = value => /^[a-z0-9._-]{3,48}$/.test(value);
const validPassword = value => typeof value==="string" && [...value].length>=15 && [...value].length<=128;
export const emailOf = value => {
  const email = usernameOf(value);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length>254) throw new ApiError(400,"Check the email address.");
  return email;
};
export async function derive(password, salt, pepper) {
  const material = await hmac("password:v1:"+password,pepper);
  const key = await crypto.subtle.importKey("raw",encode(material),"PBKDF2",false,["deriveBits"]);
  return base64url(new Uint8Array(await crypto.subtle.deriveBits({
    name:"PBKDF2",hash:"SHA-256",salt:encode(salt),iterations:600000
  },key,256)));
}
export async function setupDigest(token) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",encode(token))),
    byte=>byte.toString(16).padStart(2,"0")).join("");
}
export const eligible = `FROM staff_members m
 JOIN clinic_staff c ON c.email=m.email AND c.active=1 AND c.role=m.role
 JOIN clinics k ON k.clinic_id=c.clinic_id AND k.archived_at IS NULL
 LEFT JOIN staff_accounts a ON a.email=m.email
 WHERE m.active=1 AND NOT EXISTS (SELECT 1 FROM staff_access_overrides o WHERE o.email=m.email)
 AND 1=(SELECT COUNT(*) FROM clinic_staff x WHERE x.email=m.email AND x.active=1)`;

const available = `${eligible} AND m.role='admin' AND a.email IS NULL
 AND (SELECT count(*) FROM staff_members WHERE active=1 AND role='admin')=1
 AND NOT EXISTS(SELECT 1 FROM staff_accounts JOIN staff_members USING(email) WHERE role='admin')
 AND EXISTS (SELECT 1 FROM owner_setup g WHERE g.email=m.email AND g.clinic_id=c.clinic_id
 AND g.issued_at<=unixepoch() AND g.expires_at>unixepoch() AND g.consumed_at IS NULL)`;
export function setupOpen(db) {
  return db.prepare("SELECT 1 "+available).first();
}
export function sessionId(request,secret) {
  const token = (request.headers.get("Cookie") || "").match(/(?:^|;\s*)__Host-sita_portal_v2=([\w-]{43})(?:;|$)/)?.[1];
  return token ? hmac("portal-session:v2:"+token,secret) : null;
}
export async function currentSession({request,env}) {
  const key = await sessionId(request,env.SESSION_SECRET);
  if (!key) return null;
  const row = await env.DB.prepare(`SELECT m.email,m.full_name,m.role AS primaryRole,c.clinic_id,a.modules,
      a.version,a.staff_login,a.temporary_until,s.login_role AS role
    FROM password_sessions s JOIN staff_accounts a ON s.email=a.email AND a.version=s.version
    JOIN staff_members m ON m.email=a.email AND m.active=1
    JOIN clinic_staff c ON c.email=m.email AND c.active=1 AND c.role=m.role
    JOIN clinics k ON k.clinic_id=c.clinic_id AND k.archived_at IS NULL
    WHERE s.token_hash=? AND s.expires_at>unixepoch() AND a.digest IS NOT NULL
    AND (a.temporary_until IS NULL OR a.temporary_until>unixepoch())
    AND (m.role=s.login_role OR (s.login_role='staff' AND m.role='doctor' AND a.staff_login=1))
    AND NOT EXISTS(SELECT 1 FROM staff_access_overrides o WHERE o.email=m.email)
    AND 1=(SELECT count(*) FROM clinic_staff WHERE email=m.email AND active=1)`).bind(key).first();
  if (row) row.sessionKey=key;
  return row;
}

// Shared D1 counters, including a cross-IP ceiling before expensive KDF work.
async function limit({env,request},username) {
  const now=seconds();
  const ip=request.headers.get("CF-Connecting-IP") || "local";
  const subjects=[["ip:"+ip,30],["user:"+username,8],["global",180]];
  const statements=await Promise.all(subjects.map(async ([id,max])=>{
    const subject=await hmac("portal-limit:v2:"+id,env.SESSION_SECRET);
    return env.DB.prepare(`INSERT INTO password_limits VALUES(?,?,1)
      ON CONFLICT(subject) DO UPDATE SET
      attempts=CASE WHEN until_at<=? THEN 1 ELSE attempts+1 END,
      until_at=CASE WHEN until_at<=? THEN excluded.until_at ELSE until_at END
      WHERE attempts<? OR until_at<=? RETURNING attempts`).bind(subject,now+300,now,now,max,now);
  }));
  const results=await env.DB.batch([...statements,
    env.DB.prepare("DELETE FROM password_limits WHERE subject IN (SELECT subject FROM password_limits WHERE until_at<=? LIMIT 16)").bind(now),
    env.DB.prepare("DELETE FROM password_sessions WHERE token_hash IN (SELECT token_hash FROM password_sessions WHERE expires_at<=? LIMIT 16)").bind(now)]);
  if (results.slice(0,3).some(r=>!r.results?.length)) throw new ApiError(429,"Too many attempts. Try later.");
}
const denied = () => new ApiError(401,"Sign-in failed. Check your credentials and login page.");
const closed = () => new ApiError(409,"Setup unavailable. Check the invitation and account details.");

async function setup(env,input,username) {
  const {DB}=env;
  if (!validPassword(input.password) || input.password!==input.confirmPassword) throw new ApiError(400,"Passwords must match and have 15–128 characters.");
  const name=cleanText(input.fullName,"Full name",100,{required:true});
  const email=emailOf(input.email);
  const mobile=mobileDigits(input.mobile);
  if (!mobile || typeof input.invitation!=="string" || !/^[\w-]{43}$/.test(input.invitation)) throw closed();
  const hash=await setupDigest(input.invitation);
  const salt=random(), digest=await derive(input.password,salt,env.PASSWORD_PEPPER);
  const claim=DB.prepare(`INSERT OR IGNORE INTO staff_accounts(email,username,salt,digest,mobile)
    SELECT m.email,?,?,?,? ${available} AND m.email=? AND (SELECT digest FROM owner_setup WHERE singleton=1)=?
    RETURNING email`).bind(username,salt,digest,mobile,email,hash);
  const result=await DB.batch([claim,
    DB.prepare(`UPDATE owner_setup SET consumed_at=unixepoch() WHERE digest=? AND consumed_at IS NULL
      AND EXISTS(SELECT 1 FROM staff_accounts a WHERE a.email=owner_setup.email AND a.salt=?)`).bind(hash,salt),
    DB.prepare("UPDATE staff_members SET full_name=?,updated_at=CURRENT_TIMESTAMP WHERE email=? AND changes()=1").bind(name,email),
    DB.prepare(`INSERT INTO portal_events(event_id,clinic_id,actor,subject,action)
      SELECT ?,clinic_id,email,email,'owner_registered' FROM owner_setup WHERE changes()=1`).bind(crypto.randomUUID())]);
  if (!result[0].results?.length) throw closed();
  return json({ok:true},201);
}

async function login(env,input,username,role) {
  if (!validPassword(input.password)) throw denied();
  const row=await env.DB.prepare(`SELECT m.email,a.salt,a.digest,a.version,a.temporary_until ${eligible}
    AND a.username=? AND (m.role=? OR (m.role='doctor' AND a.staff_login=1 AND ?='staff'))`)
    .bind(username,role,role).first();
  const digest=await derive(input.password,row?.salt || random(),env.PASSWORD_PEPPER);
  if (!row || !constantTimeEqual(row.digest,digest)) throw denied();
  const token=random(), now=seconds();
  const restricted=row.temporary_until!==null;
  const expires=restricted ? Math.min(row.temporary_until,now+600) : now+28800;
  const key=await hmac("portal-session:v2:"+token,env.SESSION_SECRET);
  const issued=await env.DB.prepare(`INSERT INTO password_sessions(token_hash,email,version,login_role,expires_at)
    SELECT ?,m.email,a.version,?,? ${eligible} AND a.username=? AND a.version=? AND a.digest=?
    AND (m.role=? OR (m.role='doctor' AND a.staff_login=1 AND ?='staff')) AND ?>unixepoch() RETURNING version`)
    .bind(key,role,expires,username,row.version,digest,role,role,expires).first();
  if (!issued) throw denied();
  return Response.json({ok:true,changeRequired:restricted},{headers:{
    "Set-Cookie":sessionCookie(token,expires-now),"Cache-Control":"no-store"
  }});
}

async function change(context,input) {
  const {DB,PASSWORD_PEPPER}=context.env;
  const user=await currentSession(context);
  if (!user || !user.temporary_until) throw denied();
  if (!validPassword(input.password) || input.password!==input.confirmPassword) throw new ApiError(400,"Choose matching passwords of 15–128 characters.");
  const old=await DB.prepare("SELECT salt,digest FROM staff_accounts WHERE email=? AND version=?").bind(user.email,user.version).first();
  if (!old) throw denied();
  if (constantTimeEqual(old.digest,await derive(input.password,old.salt,PASSWORD_PEPPER))) throw new ApiError(400,"Choose a different password.");
  const salt=random();
  const digest=await derive(input.password,salt,PASSWORD_PEPPER);
  const [update]=await DB.batch([
    DB.prepare(`UPDATE staff_accounts SET salt=?,digest=?,temporary_until=NULL,version=version+1
      WHERE email=? AND version=? AND temporary_until>unixepoch()
      AND EXISTS(SELECT 1 FROM password_sessions WHERE token_hash=? AND expires_at>unixepoch()) RETURNING version`)
      .bind(salt,digest,user.email,user.version,user.sessionKey),
    DB.prepare(`INSERT INTO portal_events(event_id,clinic_id,actor,subject,action)
      SELECT ?,?,?,?,'password_changed' WHERE changes()=1`).bind(crypto.randomUUID(),user.clinic_id,user.email,user.email)
  ]);
  if (!update.results?.length) throw denied();
  return Response.json({ok:true},{headers:{"Set-Cookie":sessionCookie("",0),"Cache-Control":"no-store"}});
}

export async function passwordRequest(context,action) {
  try {
    if (!authReady(context.env)) throw new ApiError(503,"Authentication is not configured.");
    const input=await readJson(context);
    if (action==="change") {
      assertFields(input,["password","confirmPassword"]);
      const session=await currentSession(context);
      if (!session?.temporary_until) throw denied();
      await limit(context,"change:"+session.email);
      return await change(context,input);
    }
    assertFields(input,action==="setup" ? ["fullName","email","mobile","username","password","confirmPassword","invitation"] : ["username","password"]);
    const username=usernameOf(input.username);
    if (!validUsername(username)) throw action==="setup" ? closed() : denied();
    await limit(context,username);
    if (action==="setup") return await setup(context.env,input,username);
    if (!["admin","staff","doctor"].includes(action)) throw denied();
    return await login(context.env,input,username,action);
  } catch (err) {
    return err instanceof ApiError ? json({error:err.message},err.status) : json({error:"Authentication unavailable."},503);
  }
}
