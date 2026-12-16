const el=id=>document.getElementById(id);
const entry=document.body.dataset.entry;
const form=el("credentials");
let changing=false;
if (entry==="admin") {
  fetch("/api/auth/setup",{cache:"no-store"}).then(res=>res.json()).then(result=>{
    if (result.open===true) el("create").hidden=false;
  }).catch(()=>{});
}
function visible(show) {
  for (const id of ["password","confirmPassword"]) el(id).type=show?"text":"password";
  el("show").textContent=show?"Hide":"Show";
  el("show").setAttribute("aria-label",show?"Hide password":"Show password");
  el("show").setAttribute("aria-pressed",String(show));
}
el("show").onclick=()=>visible(el("password").type==="password");
form.onsubmit=async event=>{
  event.preventDefault();
  const action=changing?"change":form.elements.role?.value || entry;
  const body={password:el("password").value};
  if (!changing) body.username=el("username").value;
  if (entry==="setup") for (const id of ["fullName","mobile","email","invitation"]) body[id]=el(id).value.trim();
  if (changing || entry==="setup") {
    body.confirmPassword=el("confirmPassword").value;
    if (body.password!==body.confirmPassword || [...body.password].length<15 || [...body.password].length>128) {
      el("message").textContent="Passwords must match and have 15–128 characters.";
      return;
    }
  }
  visible(false);
  el("submit").disabled=true;
  el("message").textContent="Please wait…";
  try {
    const res=await fetch("/api/auth/"+action,{method:"POST",headers:{"Content-Type":"application/json"},
      cache:"no-store",body:JSON.stringify(body)});
    const data=await res.json();
    if (!res.ok || !data.ok) {
      el("message").textContent=data.error || "Please try again.";
      if (changing && res.status===401) el("message").textContent="Change expired. Reload and sign in again.";
      return;
    }
    if (data.changeRequired) {
      changing=true;
      el("identity").hidden=true;
      el("username").disabled=true;
      if (el("loginAs")) el("loginAs").hidden=true;
      el("title").textContent="Choose your password";
      el("hint").textContent="Replace your temporary password within 10 minutes. Use 15–128 characters.";
      el("repeat").hidden=false;
      el("confirmPassword").required=true;
      el("password").autocomplete="new-password";
      el("passwordLabel").textContent="New password";
      el("password").value=el("message").textContent="";
      el("password").focus();
      el("submit").textContent="Change password";
    } else {
      form.reset();
      location.replace(entry==="setup"?"/super-admin/login/":changing?location.pathname:"/clinic/");
    }
  } catch { el("message").textContent="Service unavailable. Please try again."; }
  finally { el("submit").disabled=false; }
};
window.addEventListener("pagehide",()=>form.reset());
