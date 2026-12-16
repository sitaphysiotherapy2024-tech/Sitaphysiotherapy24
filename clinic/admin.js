import { clinicApi as api } from "./clinic-api.js";

const el=id=>document.getElementById(id);
const modal=el("handoff");
let timer;
export function clearHandoff() {
  clearTimeout(timer);
  el("credential").textContent="";
  if (modal.open) modal.close();
}
modal.onclose=clearHandoff;
window.addEventListener("pagehide",clearHandoff);
function showOnce(result,role) {
  if (!result.temporaryPassword || !el("adminView").classList.contains("active")) return;
  const path=role==="doctor" ? "/doctor/login/" : "/staff-login/";
  el("credential").textContent=[location.origin+path,result.username,result.temporaryPassword].join("\n");
  modal.showModal();
  timer=setTimeout(clearHandoff,120000);
}

export function manageUsers(tabs,switchView,toast) {
  const form=el("staffRegisterForm");
  const message=el("staffMessage");
  const boxes=()=>[...el("permissions").querySelectorAll("input")];
  let editing=null,busy=false;
  function roleOptions() {
    const staff=el("staffRole").value==="staff";
    el("dualOption").hidden=staff;
    if (staff) el("dual").checked=false;
    for (const box of boxes()) {
      box.disabled=staff && ["doctorView","invoiceView"].includes(box.value);
      if (box.disabled) box.checked=false;
    }
  }
  for (const tab of tabs) {
    if (["dashboardView","adminView"].includes(tab.dataset.view)) continue;
    const label=document.createElement("label"), input=document.createElement("input");
    input.type="checkbox";
    input.value=tab.dataset.view;
    label.append(input," "+tab.textContent);
    el("permissions").append(label);
  }
  function choose(person) {
    editing=person?.username ? person : null;
    for (const [id,key] of [["staffEmail","email"],["staffFullName","full_name"],["staffUsername","username"],["staffMobile","mobile"]]) {
      el(id).value=person?.[key] || "";
      el(id).readOnly=!!editing;
    }
    el("staffStatus").disabled=!!editing;
    el("staffStatus").value=person && !person.active ? "disabled" : "active";
    el("staffRole").value=person?.role || "staff";
    el("dual").checked=!!person?.staff_login;
    el("generators").hidden=el("generationHint").hidden=!!editing;
    el("accountTitle").textContent=editing ? "Edit Permissions" : "Add User";
    el("saveAccess").textContent=editing ? "Save permissions" : "Create User";
    for (const box of boxes()) box.checked=!!person?.modules.includes(box.value);
    roleOptions();
    message.textContent="";
  }
  form.onreset=event=>{event.preventDefault();choose(null);};
  el("staffRole").onchange=roleOptions;
  el("overviewBtn").onclick=()=>switchView("dashboardView");
  el("suggest").onclick=async()=>{
    try {
      const result=await api.post("/api/staff",{action:"suggest",fullName:el("staffFullName").value});
      if (!editing) el("staffUsername").value=result.username;
    } catch (e) { message.textContent=e.message; }
  };
  el("generate").onclick=()=>{
    if (el("staffStatus").value!=="active") {
      message.textContent="A password is generated when this account is enabled.";
      return;
    }
    if (form.reportValidity() && confirm("Create the user now and generate their temporary password?")) form.requestSubmit();
  };
  function button(label,action) {
    const btn=document.createElement("button");
    btn.className="btn small";
    btn.textContent=label;
    btn.onclick=action;
    return btn;
  }
  async function save(input,role) {
    if (busy) return;
    busy=true;
    el("saveAccess").disabled=true;
    try {
      const result=await api.post("/api/staff",input,{timeoutMs:30000});
      choose(null);
      showOnce(result,role);
      message.textContent="Account updated.";
      await load();
    } catch (e) { message.textContent=e.message; toast(e.message,true); }
    finally { busy=false; el("saveAccess").disabled=false; }
  }
  form.onsubmit=event=>{
    event.preventDefault();
    const input={email:el("staffEmail").value,role:el("staffRole").value,staffLogin:el("dual").checked,
      modules:boxes().filter(b=>b.checked).map(b=>b.value)};
    if (editing) Object.assign(input,{action:"edit",version:editing.version});
    else Object.assign(input,{action:"create",username:el("staffUsername").value,fullName:el("staffFullName").value,
      mobile:el("staffMobile").value,active:el("staffStatus").value==="active"});
    save(input,input.role);
  };
  async function load() {
    const {staff,events}=await api.get("/api/staff");
    for (const id of ["staffRows","disabledRows","events"]) el(id).replaceChildren();
    const active=staff.filter(x=>x.active).length;
    el("overview").textContent=active+" active · "+(staff.length-active)+" disabled";
    for (const person of staff) {
      const admin=person.role==="admin";
      const row=el(person.active?"staffRows":"disabledRows").insertRow();
      const status=!person.username ? "Unregistered" : !person.active ? "Disabled" :
        !person.temporary_until ? "Set" : person.temporary_until*1000>Date.now() ? "Temporary" : "Expired";
      for (const value of [person.full_name,person.email,admin?"Super Admin":person.staff_login?"Doctor + Staff":person.role,person.username || "—",status])
        row.insertCell().textContent=value;
      const cell=row.insertCell();
      if (admin) continue;
      cell.append(button(person.username?"Edit Permissions":"Create User",()=>{choose(person);form.scrollIntoView();}));
      if (!person.username) continue;
      for (const [action,label] of person.active ? [["reset","Reset Password"],["disable","Disable User"]] : [["enable","Enable User"]]) {
        cell.append(button(label,()=>{
          if (confirm(label+" for "+person.email+"?")) save({action,email:person.email,version:person.version},person.role);
        }));
      }
    }
    for (const e of events) {
      const row=el("events").insertRow();
      for (const field of ["occurred_at","actor","subject","action","detail"]) row.insertCell().textContent=e[field];
    }
  }
  async function sync(retry=false) {
    el("retrySync").disabled=true;
    try {
      const result=retry ? await api.post("/api/patient-sync",{},{timeoutMs:115000}) : await api.get("/api/patient-sync");
      const next=result.nextDue>Date.now() ? " · Next retry "+new Date(result.nextDue).toLocaleString() : "";
      el("syncStatus").textContent=(result.configured?"Bindings present":"Configuration incomplete")+
        " · Pending: "+result.pending+next+(result.issue?" · "+result.issue:"");
    } catch (e) { el("syncStatus").textContent=e.message; }
    finally { el("retrySync").disabled=false; }
  }
  el("retrySync").onclick=()=>sync(true);
  el("checkSync").onclick=()=>sync();
  el("reloadStaff").onclick=()=>load().catch(e=>toast(e.message,true));
  choose(null);
  return ()=>Promise.all([load(),sync()]).catch(e=>toast(e.message,true));
}
