export const modules = ["patientFormView","patientsView","doctorView","visitsView","clinicView","homeView","invoiceView"];
export function grants(role, selected) {
  if (role==="admin") return [...modules,"dashboardView","adminView"];
  if (!["doctor","staff"].includes(role) || !Array.isArray(selected)) return [];
  return modules.filter(id=>selected.includes(id) &&
    (role==="doctor" || !["doctorView","invoiceView"].includes(id)));
}

export function permitted(staff,url,method) {
  const path=url.pathname;
  const read=method==="GET", create=method==="POST", edit=method==="PATCH";
  const has=(...ids)=>ids.some(id=>staff.modules.includes(id));
  if (path==="/api/me") return read;
  if (path==="/api/dashboard") return read && staff.role==="admin";
  if (["/api/staff","/api/patient-sync"].includes(path)) return (read||create) && staff.role==="admin";
  if (path==="/api/patients") return read ? has("patientsView","doctorView","visitsView","invoiceView") : create && has("patientFormView");
  if (/^\/api\/patients\/[^/]+$/.test(path))
    return read ? has("patientsView","patientFormView") : edit && has("patientFormView");
  if (/^\/api\/patients\/[^/]+\/archive$/.test(path)) return create && staff.role==="admin";
  if (/^\/api\/patients\/[^/]+\/invoices$/.test(path)) return (read||create) && has("invoiceView");
  if (/^\/api\/patients\/[^/]+\/(assessments|treatment-plans)$/.test(path)) return (read||create) && has("doctorView");
  if (/^\/api\/patients\/[^/]+\/sessions$/.test(path))
    return read ? has("patientsView","visitsView") : create && has("visitsView");
  if (path==="/api/sessions" && read) {
    const setting=url.searchParams.get("setting");
    return has("visitsView") || (setting==="Inclinic" && has("clinicView")) ||
      (setting==="HomeVisit" && has("homeView"));
  }
  return /^\/api\/sessions\/[^/]+$/.test(path) && edit && has("visitsView");
}
