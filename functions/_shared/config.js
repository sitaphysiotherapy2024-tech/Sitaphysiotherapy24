import {parsePkcs8Pem} from "./google-sheet.js";
export function authReady(env) {
  const keys = [env.SESSION_SECRET,env.PASSWORD_PEPPER];
  return !!env.DB && keys.every(v => typeof v==="string" && v.trim().length>=32) && keys[0]!==keys[1];
}
export function sheetReady(env,clinicId) {
  try { if(parsePkcs8Pem(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).length<512) return false; }
  catch { return false; }
  return clinicId==="6e2effdb-33bd-4a4f-a6ec-64dfeace8061" && env.PATIENT_SHEET_CLINIC_ID===clinicId &&
    /^[\w-]{20,120}$/.test(env.PATIENT_SHEET_ID || "") &&
    !!env.GOOGLE_SHEET_ID && env.PATIENT_SHEET_ID!==env.GOOGLE_SHEET_ID &&
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL==="sita-clinic-staging@sita-clinic-staging.iam.gserviceaccount.com";
}
