import { ApiError, assertFields, json, readJson } from "../../_shared/patient-api.js";
import { sessionCookie } from "../../_shared/auth.js";
import { sessionId } from "../../_shared/password.js";

export async function onRequestPost(context) {
  try {
    assertFields(await readJson(context),[]);
    const key=await sessionId(context.request,context.env.SESSION_SECRET);
    if (key) await context.env.DB.prepare("DELETE FROM password_sessions WHERE token_hash=?").bind(key).run();
    return Response.json({ok:true},{headers:{"Set-Cookie":sessionCookie("",0),"Cache-Control":"no-store"}});
  } catch (err) {
    return err instanceof ApiError ? json({error:err.message},err.status) : json({error:"Sign-out failed. Please retry."},503);
  }
}
