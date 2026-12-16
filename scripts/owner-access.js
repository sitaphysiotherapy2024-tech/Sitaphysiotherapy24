// Offline only. Takes hidden input and writes a restricted, digest-only SQL file.
// There is no network or D1 client in this script.
import { mkdir,writeFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { derive,random,setupDigest } from "../functions/_shared/password.js";

const clinic="6e2effdb-33bd-4a4f-a6ec-64dfeace8061";
const owner=`FROM staff_members m JOIN clinic_staff c USING(email)
 JOIN clinics k ON k.clinic_id=c.clinic_id
 WHERE m.role='admin' AND m.active=1 AND c.active=1 AND c.role='admin'
 AND k.archived_at IS NULL AND k.clinic_id='${clinic}'
 AND (SELECT count(*) FROM staff_members WHERE active=1 AND role='admin')=1
 AND (SELECT count(*) FROM clinic_staff WHERE email=m.email AND active=1)=1
 AND NOT EXISTS(SELECT 1 FROM staff_access_overrides WHERE email=m.email)`;

export async function ownerSQL(action,secret,pepper,version) {
  if (!/^[\w-]{43}$/.test(secret)) throw new Error("Use 43 random URL-safe characters.");
  if (action==="issue") {
    const hash=await setupDigest(secret);
    return `INSERT INTO owner_setup(singleton,email,clinic_id,digest)
 SELECT 1,m.email,c.clinic_id,'${hash}' ${owner}
 AND unixepoch() BETWEEN ${Math.floor(Date.now()/1000)-30} AND ${Math.floor(Date.now()/1000)+300}
 AND NOT EXISTS(SELECT 1 FROM staff_accounts WHERE email=m.email)
 ON CONFLICT(singleton) DO UPDATE SET digest=excluded.digest,issued_at=unixepoch()
 WHERE owner_setup.expires_at<=unixepoch() AND owner_setup.consumed_at IS NULL AND owner_setup.email=excluded.email
 AND owner_setup.clinic_id=excluded.clinic_id AND owner_setup.digest<>excluded.digest;
INSERT INTO portal_events(event_id,clinic_id,actor,subject,action)
 SELECT '${crypto.randomUUID()}',clinic_id,'owner-operator',email,'setup_issued'
 FROM owner_setup WHERE changes()=1;`;
  }
  if (action!=="recover" || !Number.isSafeInteger(version) || version<1 || !pepper || pepper.length<32)
    throw new Error("Check action, current version and password pepper.");
  const salt=random(),digest=await derive(secret,salt,pepper);
  return `UPDATE staff_accounts SET salt='${salt}',digest='${digest}',temporary_until=unixepoch()+1800,version=version+1
 WHERE email IN (SELECT m.email ${owner}) AND version=${version} AND username IS NOT NULL;
INSERT INTO portal_events(event_id,clinic_id,actor,subject,action)
 SELECT '${crypto.randomUUID()}',c.clinic_id,'owner-operator',m.email,'owner_recovery' ${owner} AND changes()=1;`;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw new Error("Use a private interactive terminal.");
  const action=process.argv[2];
  if (!["issue","recover"].includes(action)) throw new Error("Specify issue or recover.");
  const reader=createInterface({input:process.stdin,terminal:true,historySize:0,
    output:new Writable({write(_chunk,_encoding,done){done();}})});
  const hidden=prompt=>{process.stdout.write(prompt);return reader.question("");};
  try {
    const secret=await hidden("New private 43-character random value (hidden): ");
    const pepper=action==="recover" ? await hidden("\nCurrent password pepper (hidden): ") : null;
    const sql=await ownerSQL(action,secret,pepper,Number(process.argv[3]));
    await mkdir("secrets",{recursive:true,mode:0o700});
    await writeFile("secrets/"+action+".sql",sql+"\n",{mode:0o600,flag:"wx"});
    console.log("\nPrepared secrets/"+action+".sql for separate approval. No database was contacted.");
  } finally {reader.close();}
}
