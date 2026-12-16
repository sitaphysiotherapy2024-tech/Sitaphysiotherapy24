import { passwordRequest } from "../../_shared/password.js";

export function onRequestPost(context) {
  return passwordRequest(context, context.params.action);
}
