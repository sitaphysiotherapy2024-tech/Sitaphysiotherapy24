import { clinicApi, ClinicApiError, minorToRupees, rupeesToMinor } from "./clinic-api.js";

(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const PAGE_SIZE = 25;
  const planCache = new Map();
  const state = {
    role: null,
    patients: [],
    patientTotal: 0,
    patientPage: 1,
    sessions: [],
    sessionTotal: 0,
    sessionPage: 1,
    dashboard: null,
    selectedPatient: null,
    detailSessions: [],
    detailSummary: null,
    detailTotal: 0,
    detailPage: 1,
    invoice: null,
    activeDoctorPlan: null,
    doctorPlans: [],
    latestAssessment: null,
    assessments: [],
    assessmentTotal: 0,
    assessmentPage: 1,
    invoiceController: null,
    createKey: null,
    patientSearchTimer: 0,
    patientSearchController: null,
    sessionSearchTimer: 0,
    sessionSearchController: null,
  };

  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
  const money = (rupees) => "₹" + Number(rupees || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const moneyMinor = (paise) => money(minorToRupees(paise));
  const today = () => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const dateLabel = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-IN") : "—";
  const statusLabel = (status) => status === "Completed" ? "Present" : status === "Cancelled" ? "Cancelled" : "Absent";
  const noRecords = (message, colspan = 8) => `<tr><td colspan="${colspan}" class="empty">${esc(message)}</td></tr>`;

  function toast(message, isError = false) {
    const element = $("toast");
    element.textContent = message;
    element.classList.toggle("error", isError);
    element.classList.remove("hidden");
    setTimeout(() => element.classList.add("hidden"), 3200);
  }

  function clearPrivateState() {
    clinicApi.abortAll();
    planCache.clear();
    state.patients = [];
    state.sessions = [];
    state.detailSessions = [];
    state.patientTotal = state.sessionTotal = state.detailTotal = 0;
    state.dashboard = state.selectedPatient = state.detailSummary = state.invoice = null;
    state.doctorPlans = [];
    state.attendancePlan = null;
    state.activeDoctorPlan = state.latestAssessment = null;
    state.assessments = [];
    state.assessmentTotal = 0;
    state.invoiceController?.abort();
    state.createKey = null;
    for (const id of ["patientRows", "visitRows", "clinicRows", "homeRows", "detailAttendance", "adminPatientRows", "staffRows", "doctorPlanHistory", "doctorAssessmentHistory", "invoiceContent", "recentActivity", "performanceChart", "completionSummary", "stats", "detailStats"]) {
      const element = $(id);
      if (element) element.replaceChildren();
    }
    for (const id of ["pName", "pPhone", "pAge", "pGender", "pStart", "pAddress", "pId", "editId", "doctorPrice", "doctorNotes", "doctorOtherTreatment", "doctorComplaint", "doctorHistory", "doctorDiagnosis", "doctorAssessment", "vDate", "vFee", "vComment", "vTreatments", "detailName", "detailMeta", "staffMessage"]) {
      const element = $(id);
      if (element) { if ("value" in element) element.value = ""; else element.textContent = ""; }
    }
    document.querySelectorAll('[name="doctorTreatment"]').forEach((checkbox) => { checkbox.checked = false; });
    for (const id of ["doctorPatient", "vPatient", "invoicePatient"]) if ($(id)) $(id).replaceChildren(new Option("Choose patient", ""));
  }

  clinicApi.setUnauthorizedHandler(() => {
    clearPrivateState();
    location.replace("/staff-login/");
  });

  async function logout() {
    clearPrivateState();
    await clinicApi.logout();
    location.replace("/staff-login/");
  }
  $("staffLogoutBtn").addEventListener("click", logout);

  function switchView(id) {
    document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === id));
    document.querySelectorAll(".tab").forEach((tab) => tab.classList.toggle("active", tab.dataset.view === id));
    if (id === "dashboardView") loadDashboard();
    if (id === "patientsView") loadPatients({ page: state.patientPage });
    if (["visitsView", "clinicView", "homeView"].includes(id)) loadSessions({ page: state.sessionPage });
    if (id === "invoiceView") renderInvoice();
  }

  document.querySelectorAll(".tab").forEach((button) => button.addEventListener("click", () => {
    if (button.classList.contains("hidden")) return;
    if (button.dataset.view === "patientFormView" && !$("editId").value) resetPatientForm();
    switchView(button.dataset.view);
  }));

  const treatmentCatalog = [
    { category: "Electrotherapy (Electro Modalities)", items: [["TENS Therapy", "Pain relief"], ["IFT (Interferential Therapy)", "Pain management"], ["Ultrasound Therapy", "Soft tissue treatment"], ["SWD (Short Wave Diathermy)", "Deep heating"], ["MWD (Microwave Diathermy)", "Heat therapy"], ["EMS (Electrical Muscle Stimulation)", "Muscle stimulation"], ["NMES", "Neuromuscular stimulation"], ["FES", "Functional electrical stimulation"], ["Russian Stimulation", "Muscle strengthening"], ["Laser Therapy", "Pain and tissue management"], ["Shockwave Therapy", "Extracorporeal shockwave therapy"], ["Infrared Therapy", "Superficial heat"], ["Hot Pack", "Superficial heat"], ["Cold Pack", "Cryotherapy"], ["Cryotherapy", "Cold therapy"]] },
    { category: "Manual Therapy", items: [["Joint Mobilization"], ["Joint Manipulation"], ["Soft Tissue Mobilization"], ["Deep Tissue Massage"], ["Myofascial Release"], ["Trigger Point Release"], ["Muscle Energy Technique (MET)"], ["Manual Traction"], ["Cervical Mobilization"], ["Lumbar Mobilization"], ["Lymphatic Drainage"], ["Scar Tissue Mobilization"], ["Spinal Mobilization"], ["Passive Range of Motion (PROM)"], ["Passive Stretching"]] },
    { category: "Exercise Therapy", items: [["Active Range of Motion (AROM)"], ["Passive Range of Motion (PROM)"], ["Strengthening Exercises"], ["Resistance Band Exercises"], ["Stretching Exercises"], ["Isometric Exercises"], ["Isotonic Exercises"], ["Core Strengthening"], ["Balance Training"], ["Coordination Exercises"], ["Gait Training"], ["Posture Correction"], ["Functional Training"], ["Breathing Exercises"], ["Proprioception Training"], ["Sports Rehabilitation"], ["Flexibility Exercises"], ["Pelvic Floor Exercises"]] },
    { category: "Advanced Rehabilitation Techniques", items: [["Kinesiology Taping"], ["Rigid Taping"], ["Dry Needling"], ["Cupping Therapy"], ["Instrument-Assisted Soft Tissue Mobilization (IASTM)"], ["Neurodynamic Mobilization"], ["Vestibular Rehabilitation"], ["Neurological Rehabilitation"], ["Sports Rehabilitation"], ["Post-Surgical Rehabilitation"], ["Cardiac Rehabilitation"], ["Pulmonary Rehabilitation"], ["Hydrotherapy"], ["Postoperative Rehabilitation"], ["Cardiopulmonary Rehabilitation"], ["Ergonomic Training"], ["Assistive Device Training"], ["Patient Education"]] },
    { category: "Traction Therapy", items: [["Cervical Traction"], ["Lumbar Traction"], ["Mechanical Traction"], ["Manual Traction"]] },
    { category: "Special Treatment Categories", items: [["Posture Assessment and Correction"], ["Ergonomic Training"], ["Pain Management"], ["Fracture Rehabilitation"], ["Stroke Rehabilitation"], ["Arthritis Rehabilitation"], ["Frozen Shoulder Rehabilitation"], ["Sciatica Management"], ["Sports Injury Rehabilitation"], ["Post-Knee Replacement Rehabilitation"], ["Post-Hip Replacement Rehabilitation"]] },
  ];

  function patientOptions(select, previous) {
    const old = previous ?? select.value;
    const available = [...state.patients];
    if (state.selectedPatient && !available.some((patient) => patient.patientId === state.selectedPatient.patientId)) available.unshift(state.selectedPatient);
    select.innerHTML = '<option value="">Choose patient</option>' + available.map((patient) =>
      `<option value="${esc(patient.patientId)}">${esc(patient.name)} · ${esc(patient.patientId)}</option>`).join("");
    if (available.some((patient) => patient.patientId === old)) select.value = old;
  }

  function refreshPatientSelects() {
    for (const id of ["doctorPatient", "vPatient", "invoicePatient"]) if ($(id)) patientOptions($(id));
  }

  function renderPatientPagination() {
    const pages = Math.max(1, Math.ceil(state.patientTotal / PAGE_SIZE));
    $("patientsPageInfo").textContent = `Page ${state.patientPage} of ${pages} · ${state.patientTotal} patients`;
    $("patientsPrevious").disabled = state.patientPage <= 1;
    $("patientsNext").disabled = state.patientPage >= pages;
  }

  async function loadPatients({ page = state.patientPage, search = $("patientSearch").value.trim(), setting = $("patientModeFilter").value, signal } = {}) {
    if (!state.role) return;
    state.patientSearchController?.abort();
    const controller = signal ? null : new AbortController();
    if (controller) state.patientSearchController = controller;
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (search) query.set("search", search);
      if (setting) query.set("setting", setting);
      const result = await clinicApi.get(`/api/patients?${query}`, { signal: signal || controller?.signal });
      state.patients = result.patients;
      state.patientTotal = result.total;
      state.patientPage = result.page;
      renderPatients();
      refreshPatientSelects();
      if (state.role === "admin") renderAdminPatients();
    } catch (error) {
      if (error.name !== "AbortError") toast(error.message || "Could not load patients.", true);
    }
  }

  function renderPatients() {
    const staff = state.role === "staff";
    const rows = state.patients.map((patient) => {
      const summary = patient.sessionSummary || {};
      const modes = patient.activeSettings || [];
      const actions = `<button class="btn small" data-detail="${esc(patient.patientId)}">History</button> <button class="btn small" data-edit="${esc(patient.patientId)}">Edit</button>${staff ? "" : ` <button class="btn small" data-invoice="${esc(patient.patientId)}">Statement</button>`}${state.role === "admin" ? ` <button class="btn small danger" data-archive="${esc(patient.patientId)}">Archive</button>` : ""}`;
      return `<tr><td><strong>${esc(patient.name)}</strong></td><td>${esc(patient.patientId)}</td><td>${esc(patient.age ?? "—")} / ${esc(patient.gender || "—")}</td><td>${esc(patient.phone || "—")}</td><td>${esc(patient.startDate || "—")}</td><td>${modes.map((mode) => `<span class="pill">${mode === "HomeVisit" ? "Home visit" : "In clinic"}</span>`).join(" ") || "—"}</td><td>${esc(summary.lastSessionDate || patient.startDate || "—")}</td><td>${staff ? "—" : `${Number(summary.completed || 0)} completed<br>${Number(summary.absent || 0)} absent`}</td><td>${staff ? "—" : moneyMinor(summary.chargesMinor)}</td><td>${actions}</td></tr>`;
    });
    $("patientRows").innerHTML = rows.length ? rows.join("") : noRecords(state.patientTotal ? "No patients match this search." : "No patients yet. Select Add patient to begin.", 10);
    renderPatientPagination();
    $("patientRows").querySelectorAll("[data-detail]").forEach((button) => button.onclick = () => openPatientDetail(button.dataset.detail));
    $("patientRows").querySelectorAll("[data-edit]").forEach((button) => button.onclick = () => editPatient(button.dataset.edit));
    $("patientRows").querySelectorAll("[data-invoice]").forEach((button) => button.onclick = () => selectInvoicePatient(button.dataset.invoice));
    $("patientRows").querySelectorAll("[data-archive]").forEach((button) => button.onclick = () => archive(button.dataset.archive));
  }

  async function loadDashboard() {
    if (!state.role) return;
    try {
      const result = await clinicApi.get("/api/dashboard");
      state.dashboard = result;
      const totals = result.totals;
      const charges = state.role === "staff" ? "" : `<div class="stat"><b>${moneyMinor(totals.chargesMinor)}</b><span>Completed visit charges · not payments</span></div>`;
      $("stats").innerHTML = `<div class="stat"><b>${totals.patients}</b><span>Active patients</span></div><div class="stat"><b>${totals.completedSessions}</b><span>Completed sessions</span></div>${charges}<div class="stat"><b>${totals.absentSessions}</b><span>Absences</span></div>`;
      const performance = result.performance;
      const max = Math.max(1, ...performance.map((row) => row.completedSessions));
      $("performanceChart").innerHTML = `<div style="display:flex;align-items:end;gap:12px;height:190px;min-width:360px;padding:10px">${performance.map((row) => `<div style="flex:1;text-align:center"><div class="fine">${row.completedSessions}${row.chargesMinor == null ? "" : ` · ${moneyMinor(row.chargesMinor)}`}</div><div style="height:${Math.max(5, row.completedSessions / max * 130)}px;background:var(--teal);border-radius:7px 7px 2px 2px;margin:6px 10px"></div><strong>${esc(new Date(`${row.month}-01T12:00:00`).toLocaleDateString("en-IN", { month: "short" }))}</strong></div>`).join("")}</div>`;
      $("recentActivity").innerHTML = result.recent.length ? result.recent.map((item) => `<p style="border-bottom:1px solid var(--line);padding:6px 0;margin:0"><strong>${esc(item.patientName)}</strong> · ${esc(dateLabel(item.sessionDate))}<br><span class="fine">${item.setting === "HomeVisit" ? "Home visit" : "In clinic"} · ${statusLabel(item.attendance)}${item.chargesMinor == null ? "" : ` · ${moneyMinor(item.chargesMinor)} visit charge`}</span></p>`).join("") : '<p class="muted">No session activity yet.</p>';
      $("completionSummary").innerHTML = `<p><strong>${totals.clinicCompleted}</strong> completed in clinic sessions</p><p><strong>${totals.homeCompleted}</strong> completed home visits</p><p><strong>${totals.absentSessions}</strong> absences recorded</p><p><strong>${totals.cancelledSessions}</strong> cancelled sessions</p>${totals.chargesMinor == null ? "" : `<p><strong>${moneyMinor(totals.chargesMinor)}</strong> in completed visit charges, not payments</p>`}`;
    } catch (error) { toast(error.message || "Could not load the dashboard.", true); }
  }

  function renderVisits() {
    const staff = state.role === "staff";
    $("visitRows").innerHTML = state.sessions.length ? state.sessions.map((session) => `<tr><td>${esc(dateLabel(session.sessionDate))}</td><td>${esc(session.patientName)}</td><td><button class="btn small" data-detail-session="${esc(session.patientId)}">${esc(session.patientId)}</button></td><td>${session.setting === "HomeVisit" ? "Home visit" : "In clinic"}</td><td>${statusLabel(session.attendance)}</td><td>${staff ? "—" : esc((session.treatments || []).join(", ") || "—")}</td><td>${staff ? "—" : moneyMinor(session.feeMinor)}</td><td>${staff ? "—" : esc(session.notes || "—")}</td><td>${session.attendance === "Cancelled" ? "—" : `<button class="btn small" data-attendance-session="${esc(session.sessionId)}" data-next-status="${session.attendance === "Completed" ? "Absent" : "Completed"}">Mark ${session.attendance === "Completed" ? "absent" : "present"}</button> <button class="btn small danger" data-cancel-session="${esc(session.sessionId)}">Cancel</button>`}${staff ? "" : ` <button class="btn small" data-edit-session="${esc(session.sessionId)}">Edit note</button>`}</td></tr>`).join("") : noRecords("No sessions match these filters.", 9);
    const pages = Math.max(1, Math.ceil(state.sessionTotal / PAGE_SIZE));
    $("visitsPageInfo").textContent = `Page ${state.sessionPage} of ${pages} · ${state.sessionTotal} sessions`;
    $("visitsPrevious").disabled = state.sessionPage <= 1;
    $("visitsNext").disabled = state.sessionPage >= pages;
    const currentCharges = state.sessions.reduce((total, session) => total + (session.attendance === "Completed" ? Number(session.feeMinor || 0) : 0), 0);
    $("visitTotals").textContent = staff ? `Showing ${state.sessions.length} sessions on this page.` : `This page: ${state.sessions.length} sessions · ${moneyMinor(currentCharges)} completed visit charges (not payments).`;
    $("visitRows").querySelectorAll("[data-detail-session]").forEach((button) => button.onclick = () => openPatientDetail(button.dataset.detailSession));
    $("visitRows").querySelectorAll("[data-attendance-session]").forEach((button) => button.onclick = () => changeAttendance(button.dataset.attendanceSession, button.dataset.nextStatus));
    $("visitRows").querySelectorAll("[data-cancel-session]").forEach((button) => button.onclick = () => changeAttendance(button.dataset.cancelSession, "Cancelled"));
    $("visitRows").querySelectorAll("[data-edit-session]").forEach((button) => button.onclick = () => editSessionNote(button.dataset.editSession));
    renderSettingTrackers();
  }

  async function loadSessions({ page = state.sessionPage, search = $("visitSearch").value.trim(), setting = $("modeFilter").value, signal } = {}) {
    if (!state.role) return;
    state.sessionSearchController?.abort();
    const controller = signal ? null : new AbortController();
    if (controller) state.sessionSearchController = controller;
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (search) query.set("search", search);
      if (setting) query.set("setting", setting);
      const result = await clinicApi.get(`/api/sessions?${query}`, { signal: signal || controller?.signal });
      state.sessions = result.sessions;
      state.sessionTotal = result.total;
      state.sessionPage = result.page;
      renderVisits();
    } catch (error) { if (error.name !== "AbortError") toast(error.message || "Could not load sessions.", true); }
  }

  function renderSettingTrackers() {
    for (const [setting, id] of [["Inclinic", "clinicRows"], ["HomeVisit", "homeRows"]]) {
      const sessions = state.sessions.filter((session) => session.setting === setting);
      $(id).innerHTML = sessions.length ? sessions.map((session) => `<tr><td>${esc(dateLabel(session.sessionDate))}</td><td>${esc(session.patientName)}<br><span class="fine">From ${esc(session.patientStartDate || "—")}</span></td><td>${esc(session.patientId)}</td><td><span class="pill">${statusLabel(session.attendance)}</span></td><td>${state.role === "staff" ? "—" : session.attendance === "Completed" ? moneyMinor(session.feeMinor) : money(0)}</td></tr>`).join("") : noRecords("No sessions on this page.", 5);
    }
  }

  function pagePatientList(page) { loadPatients({ page }); }
  $("patientsPrevious").onclick = () => pagePatientList(Math.max(1, state.patientPage - 1));
  $("patientsNext").onclick = () => pagePatientList(state.patientPage + 1);
  $("patientSearch").addEventListener("input", () => {
    clearTimeout(state.patientSearchTimer);
    state.patientSearchTimer = setTimeout(() => loadPatients({ page: 1 }), 250);
  });
  $("patientModeFilter").addEventListener("change", () => loadPatients({ page: 1 }));
  $("visitsPrevious").onclick = () => loadSessions({ page: Math.max(1, state.sessionPage - 1) });
  $("visitsNext").onclick = () => loadSessions({ page: state.sessionPage + 1 });
  $("visitSearch").addEventListener("input", () => {
    clearTimeout(state.sessionSearchTimer);
    state.sessionSearchTimer = setTimeout(() => loadSessions({ page: 1 }), 250);
  });
  $("modeFilter").onchange = () => loadSessions({ page: 1 });
  $("clearVisitFilters").onclick = () => { $("visitSearch").value = ""; $("modeFilter").value = ""; loadSessions({ page: 1 }); };

  let selectedPatientId = "";
  async function openPatientDetail(id, page = 1) {
    selectedPatientId = id;
    state.detailPage = page;
    switchView("patientDetailView");
    try {
      const [patientResult, sessions] = await Promise.all([
        clinicApi.get(`/api/patients/${encodeURIComponent(id)}`),
        clinicApi.get(`/api/patients/${encodeURIComponent(id)}/sessions?page=${page}&pageSize=${PAGE_SIZE}`),
      ]);
      state.selectedPatient = patientResult.patient;
      state.detailSessions = sessions.sessions;
      state.detailSummary = sessions.summary || null;
      state.detailTotal = sessions.total;
      renderPatientDetail();
    } catch (error) { toast(error.message || "Could not load this patient's history.", true); }
  }

  function renderPatientDetail() {
    const patient = state.selectedPatient;
    if (!patient) return;
    $("detailName").textContent = patient.name;
    $("detailMeta").textContent = `ID ${patient.patientId} · Registered ${patient.startDate || "—"}`;
    const summary = state.detailSummary || {};
    $("detailStats").innerHTML = `<div class="stat"><b>${summary.clinicCompleted ?? "—"}</b><span>Clinic sessions completed</span></div><div class="stat"><b>${summary.homeCompleted ?? "—"}</b><span>Home visits completed</span></div><div class="stat"><b>${summary.absent ?? "—"}</b><span>Absent sessions</span></div>${state.role === "staff" ? "" : `<div class="stat"><b>${moneyMinor(summary.chargesMinor)}</b><span>Visit charges · not payments</span></div>`}`;
    const staff = state.role === "staff";
    $("detailAttendance").innerHTML = state.detailSessions.length ? state.detailSessions.map((session) => `<tr><td>${esc(dateLabel(session.sessionDate))}</td><td>${esc(new Date(`${session.sessionDate}T12:00:00`).toLocaleDateString("en-IN", { weekday: "long" }))}</td><td>${session.setting === "HomeVisit" ? "Home visit" : "In clinic"}</td><td>${statusLabel(session.attendance)}</td><td>${staff ? "—" : moneyMinor(session.feeMinor)}</td><td>${staff ? "—" : esc(session.notes || "—")}</td></tr>`).join("") : noRecords("No session history is available.", 6);
    const pages = Math.max(1, Math.ceil(state.detailTotal / PAGE_SIZE));
    $("detailPageInfo").textContent = `Page ${state.detailPage} of ${pages} · ${state.detailTotal} sessions`;
    $("detailPrevious").disabled = state.detailPage <= 1;
    $("detailNext").disabled = state.detailPage >= pages;
  }
  $("detailPrevious").onclick = () => openPatientDetail(selectedPatientId, Math.max(1, state.detailPage - 1));
  $("detailNext").onclick = () => openPatientDetail(selectedPatientId, state.detailPage + 1);
  $("detailAddAttendance").onclick = () => {
    switchView("visitsView");
    const patient = state.selectedPatient;
    patientOptions($("vPatient"), selectedPatientId);
    $("vDate").value = today();
    $("vSetting").value = patient?.activeSettings?.[0] || "";
    loadAttendancePlan();
  };
  $("detailInvoice").onclick = () => selectInvoicePatient(selectedPatientId);

  async function editPatient(id) {
    try {
      const { patient } = await clinicApi.get(`/api/patients/${encodeURIComponent(id)}`);
      $("patientForm").reset();
      $("editId").value = patient.patientId;
      $("pId").value = patient.patientId;
      $("pPhone").value = patient.phone || "";
      $("pPhone").disabled = true;
      $("pName").value = patient.name || "";
      $("pAge").value = patient.age ?? "";
      $("pGender").value = patient.gender || "";
      $("pStart").value = patient.startDate || "";
      $("pAddress").value = patient.address || "";
      $("pId").disabled = true;
      switchView("patientFormView");
    } catch (error) { toast(error.message || "Could not load patient details.", true); }
  }

  function resetPatientForm() {
    $("patientForm").reset();
    $("editId").value = "";
    $("pId").value = "";
    $("pId").disabled = true;
    $("pPhone").disabled = false;
    $("pStart").value = today();
    state.createKey = null;
  }

  $("patientForm").onsubmit = async (event) => {
    event.preventDefault();
    const form = $("patientForm");
    const submit = form.querySelector('[type="submit"]');
    const existing = $("editId").value;
    const phone = $("pPhone").value.trim();
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) { toast("Enter a valid mobile number with 10 to 15 digits.", true); return; }
    const body = {
      name: $("pName").value.trim(),
      phone,
      age: $("pAge").value === "" ? null : Number($("pAge").value),
      gender: $("pGender").value || null,
      startDate: $("pStart").value || null,
    };
    if (state.role !== "staff") body.address = $("pAddress").value.trim() || null;
    submit.disabled = true;
    try {
      let patient;
      if (existing) patient = (await clinicApi.patch(`/api/patients/${encodeURIComponent(existing)}`, body)).patient;
      else {
        state.createKey ||= crypto.randomUUID();
        patient = (await clinicApi.post("/api/patients", body, { idempotencyKey: state.createKey })).patient;
      }
      state.createKey = null;
      resetPatientForm();
      await Promise.all([loadPatients({ page: 1 }), loadDashboard()]);
      switchView("patientsView");
      toast(existing ? "Patient details updated." : `Patient saved. ID: ${patient.patientId}`);
    } catch (error) { toast(error.message || "Could not save patient. Your form entries remain available.", true); }
    finally { submit.disabled = false; }
  };
  $("newPatientBtn").onclick = () => { resetPatientForm(); switchView("patientFormView"); };
  $("cancelPatient").onclick = () => { resetPatientForm(); switchView("patientsView"); };

  async function archive(id) {
    const patient = state.patients.find((row) => row.patientId === id);
    if (!patient || !confirm(`Archive ${patient.name} (${patient.patientId})? Clinical and attendance history will be retained.`)) return;
    try {
      await clinicApi.post(`/api/patients/${encodeURIComponent(id)}/archive`, {});
      await Promise.all([loadPatients({ page: state.patientPage }), loadDashboard()]);
      toast("Patient archived. History remains in the clinic database.");
    } catch (error) { toast(error.message || "Could not archive patient.", true); }
  }

  async function getPlans(patientId, force = false, signal = undefined) {
    if (!force && planCache.has(patientId)) return planCache.get(patientId);
    const result = await clinicApi.get(`/api/patients/${encodeURIComponent(patientId)}/treatment-plans`, { signal });
    planCache.set(patientId, result.treatmentPlans);
    return result.treatmentPlans;
  }

  function renderPlanHistory() {
    $("doctorPlanHistory").innerHTML = state.doctorPlans.length
      ? `<strong>Plan history</strong><ul>${state.doctorPlans.map((plan) => `<li>${esc(plan.setting)} · version ${plan.version} · ${esc(plan.status)} · ${moneyMinor(plan.rateMinor)}</li>`).join("")}</ul>`
      : "No treatment plan has been recorded for this patient.";
  }

  function setPlanForm(mode) {
    const plan = state.doctorPlans.find((entry) => entry.setting === mode && entry.status === "active") || null;
    state.activeDoctorPlan = plan;
    $("doctorPrice").value = plan ? String(minorToRupees(plan.rateMinor)) : "";
    $("doctorNotes").value = plan?.notes || "";
    const selected = plan?.treatments || [];
    document.querySelectorAll('[name="doctorTreatment"]').forEach((checkbox) => {
      checkbox.checked = checkbox.value === "__OTHER__" ? selected.some((item) => item.startsWith("Other:")) : selected.includes(checkbox.value);
    });
    $("doctorOtherTreatment").value = selected.filter((item) => ![...document.querySelectorAll('[name="doctorTreatment"]')].some((checkbox) => checkbox.value === item)).join(", ");
  }

  async function loadDoctorPlan({ resetClinical = false } = {}) {
    const patientId = $("doctorPatient").value;
    if (!patientId) {
      state.doctorPlans = [];
      state.latestAssessment = null;
      state.assessments = [];
      state.assessmentTotal = 0;
      state.activeDoctorPlan = null;
      renderPlanHistory();
      renderAssessmentHistory();
      return;
    }
    try {
      const [plans, assessments] = await Promise.all([
        getPlans(patientId, true),
        clinicApi.get(`/api/patients/${encodeURIComponent(patientId)}/assessments?page=1&pageSize=10`),
      ]);
      state.doctorPlans = plans;
      state.assessments = assessments.assessments;
      state.assessmentPage = 1;
      state.assessmentTotal = assessments.total;
      state.latestAssessment = state.assessments[0] || null;
      renderPlanHistory();
      renderAssessmentHistory();
      const preferred = $("doctorMode").value || plans.find((plan) => plan.status === "active")?.setting || "Inclinic";
      $("doctorMode").value = preferred;
      setPlanForm(preferred);
      if (resetClinical) {
        const latest = state.latestAssessment || {};
        $("doctorComplaint").value = latest.chiefComplaint || "";
        $("doctorHistory").value = latest.medicalHistory || "";
        $("doctorDiagnosis").value = latest.diagnosis || "";
        $("doctorAssessment").value = latest.assessment || "";
      }
    } catch (error) { toast(error.message || "Clinical details are unavailable.", true); }
  }

  function renderAssessmentHistory() {
    const container = $("doctorAssessmentHistory");
    container.innerHTML = state.assessments.length
      ? `<strong>Assessment history (${state.assessmentTotal})</strong>${state.assessments.map((item) => `<div class="invbox" style="margin-top:8px"><strong>${esc(dateLabel(item.createdAt?.slice(0, 10)))}</strong><br>Complaint: ${esc(item.chiefComplaint || "—")}<br>Medical history: ${esc(item.medicalHistory || "—")}<br>Diagnosis: ${esc(item.diagnosis || "—")}<br>Assessment: ${esc(item.assessment || "—")}</div>`).join("")}`
      : "No assessment history has been recorded.";
    $("olderAssessmentBtn").classList.toggle("hidden", state.assessments.length >= state.assessmentTotal);
  }
  $("olderAssessmentBtn").onclick = async () => {
    const patientId = $("doctorPatient").value;
    if (!patientId || state.assessments.length >= state.assessmentTotal) return;
    try {
      const nextPage = state.assessmentPage + 1;
      const result = await clinicApi.get(`/api/patients/${encodeURIComponent(patientId)}/assessments?page=${nextPage}&pageSize=10`);
      state.assessments.push(...result.assessments);
      state.assessmentPage = nextPage;
      renderAssessmentHistory();
    } catch (error) { toast(error.message || "Could not load older assessments.", true); }
  };

  function renderTreatmentOptions() {
    $("doctorTreatmentOptions").innerHTML = treatmentCatalog.map((group, index) =>
      `<details class="treatment-group" ${index === 0 ? "open" : ""}><summary>${esc(group.category)}</summary><div class="checks">${group.items.map(([label]) => {
        const value = `${group.category} — ${label}`;
        return `<label class="check treatment-option"><input type="checkbox" name="doctorTreatment" value="${esc(value)}"><span>${esc(label)}</span></label>`;
      }).join("")}</div></details>`).join("");
  }
  renderTreatmentOptions();
  $("doctorPatient").onchange = () => loadDoctorPlan({ resetClinical: true });
  $("doctorMode").onchange = () => setPlanForm($("doctorMode").value);

  function checkedTreatments() {
    const selected = [...document.querySelectorAll('[name="doctorTreatment"]:checked')].map((checkbox) => checkbox.value).filter((value) => value !== "__OTHER__");
    const additional = $("doctorOtherTreatment").value.split(",").map((name) => name.trim()).filter(Boolean).map((name) => `Other: ${name}`);
    return [...selected, ...additional];
  }

  $("doctorForm").onsubmit = async (event) => {
    event.preventDefault();
    const button = $("doctorForm").querySelector('[type="submit"]');
    const patientId = $("doctorPatient").value;
    const setting = $("doctorMode").value;
    const rate = $("doctorPrice").value;
    if (!patientId || !setting || rate === "") { toast("Choose a patient, setting, and rate.", true); return; }
    let rateMinor;
    try { rateMinor = rupeesToMinor(rate); } catch (error) { toast(error.message, true); return; }
    const treatments = checkedTreatments();
    const otherSelected = document.querySelector('[name="doctorTreatment"][value="__OTHER__"]')?.checked;
    if (otherSelected && !$("doctorOtherTreatment").value.trim()) { toast("Enter the other treatment type.", true); return; }
    const notes = $("doctorNotes").value.trim();
    const previous = state.doctorPlans.find((plan) => plan.setting === setting && plan.status === "active");
    const baselineTreatments = [...(previous?.treatments || [])].sort();
    const nextTreatments = [...treatments].sort();
    const planChanged = !previous || previous.rateMinor !== rateMinor || previous.notes !== notes || JSON.stringify(baselineTreatments) !== JSON.stringify(nextTreatments);
    const assessment = {
      chiefComplaint: $("doctorComplaint").value.trim(),
      medicalHistory: $("doctorHistory").value.trim(),
      diagnosis: $("doctorDiagnosis").value.trim(),
      assessment: $("doctorAssessment").value.trim(),
    };
    const hasAssessment = Object.values(assessment).some(Boolean);
    const latest = state.latestAssessment || {};
    const assessmentChanged = hasAssessment && (
      assessment.chiefComplaint !== (latest.chiefComplaint || "") || assessment.medicalHistory !== (latest.medicalHistory || "") ||
      assessment.diagnosis !== (latest.diagnosis || "") || assessment.assessment !== (latest.assessment || "")
    );
    button.disabled = true;
    try {
      if (planChanged) {
        await clinicApi.post(`/api/patients/${encodeURIComponent(patientId)}/treatment-plans`, { setting, rateMinor, currency: "INR", notes: notes || null, treatments });
        planCache.delete(patientId);
        state.doctorPlans = await getPlans(patientId, true);
        renderPlanHistory();
      }
      if (assessmentChanged) {
        const savedAssessment = await clinicApi.post(`/api/patients/${encodeURIComponent(patientId)}/assessments`, assessment);
        state.latestAssessment = savedAssessment.assessment;
        state.assessments.unshift(savedAssessment.assessment);
        state.assessmentTotal += 1;
        renderAssessmentHistory();
      }
      await loadDoctorPlan();
      await Promise.all([loadPatients({ page: state.patientPage }), loadDashboard()]);
      toast(planChanged || assessmentChanged ? "Doctor details saved as new clinical history." : "No changes to save.");
    } catch (error) { toast(error.message || "Could not save doctor details. Your entries remain available.", true); }
    finally { button.disabled = false; }
  };

  async function loadAttendancePlan() {
    if (!state.role || state.role === "staff") { $("vFee").value = ""; return null; }
    const patientId = $("vPatient").value;
    const setting = $("vSetting").value;
    if (!patientId || !setting) { $("vFee").value = ""; return null; }
    try {
      const plans = await getPlans(patientId);
      const plan = plans.find((entry) => entry.setting === setting && entry.status === "active") || null;
      state.attendancePlan = plan;
      $("vFee").value = plan ? String(minorToRupees(plan.rateMinor)) : "0.00";
      return plan;
    } catch (error) { toast(error.message || "Could not load the active rate.", true); return null; }
  }

  $("vPatient").onchange = async () => {
    const patient = state.patients.find((entry) => entry.patientId === $("vPatient").value);
    $("vDate").min = patient?.startDate || "";
    $("vDate").max = today();
    if (patient?.activeSettings?.length && !patient.activeSettings.includes($("vSetting").value)) $("vSetting").value = patient.activeSettings[0];
    await loadAttendancePlan();
  };
  $("vSetting").onchange = loadAttendancePlan;
  $("visitForm").onsubmit = async (event) => {
    event.preventDefault();
    const patientId = $("vPatient").value;
    const patient = state.patients.find((entry) => entry.patientId === patientId);
    const sessionDate = $("vDate").value;
    const setting = $("vSetting").value;
    const attendance = $("vStatus").value;
    if (!patientId || !patient) { toast("Choose a patient on this page. Use patient search to find them.", true); return; }
    if (!sessionDate || !setting || !attendance) { toast("Choose a date, setting, and attendance.", true); return; }
    if (sessionDate < (patient.startDate || "")) { toast("Session date cannot be before registration.", true); return; }
    if (sessionDate > today()) { toast("Future dates cannot be recorded.", true); return; }
    const body = { sessionDate, setting, attendance };
    if (state.role !== "staff") {
      const rawRate = $("vFee").value || "0";
      try { body.feeMinor = attendance === "Completed" ? rupeesToMinor(rawRate) : 0; }
      catch (error) { toast(error.message, true); return; }
      const plan = state.attendancePlan;
      if (plan?.setting === setting) body.planId = plan.planId;
      body.notes = $("vComment").value.trim() || null;
      body.treatments = $("vTreatments").value.split(",").map((entry) => entry.trim()).filter(Boolean);
    }
    const button = $("visitForm").querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await clinicApi.post(`/api/patients/${encodeURIComponent(patientId)}/sessions`, body);
      $("vStatus").value = "";
      $("vComment").value = "";
      $("vTreatments").value = "";
      $("vDate").value = today();
      await Promise.all([loadSessions({ page: 1 }), loadDashboard(), loadPatients({ page: state.patientPage })]);
      toast(attendance === "Absent" ? "Absence recorded." : attendance === "Cancelled" ? "Session cancellation recorded." : "Session recorded.");
    } catch (error) { toast(error.message || "Could not save session. Your entries remain available.", true); }
    finally { button.disabled = false; }
  };
  $("vDate").value = today();

  async function changeAttendance(id, attendance) {
    const session = state.sessions.find((entry) => entry.sessionId === id);
    if (!session || !confirm(`Mark this ${session.sessionDate} session as ${attendance.toLowerCase()}?`)) return;
    try {
      await clinicApi.patch(`/api/sessions/${encodeURIComponent(id)}`, { attendance, expectedUpdatedAt: session.updatedAt });
      await Promise.all([loadSessions({ page: state.sessionPage }), loadDashboard(), loadPatients({ page: state.patientPage })]);
      toast("Session attendance updated.");
    } catch (error) { toast(error.message || "Could not update attendance.", true); }
  }

  async function editSessionNote(id) {
    const session = state.sessions.find((entry) => entry.sessionId === id);
    if (!session) return;
    const notes = prompt("Update session comment:", session.notes || "");
    if (notes === null) return;
    try {
      await clinicApi.patch(`/api/sessions/${encodeURIComponent(id)}`, { notes, expectedUpdatedAt: session.updatedAt });
      await loadSessions({ page: state.sessionPage });
      toast("Session correction saved.");
    } catch (error) { toast(error.message || "Could not update session.", true); }
  }

  async function loadAllPatientSessions(patientId, signal) {
    const result = [];
    let page = 1;
    let total = 0;
    do {
      const response = await clinicApi.get(`/api/patients/${encodeURIComponent(patientId)}/sessions?page=${page}&pageSize=100`, { signal });
      result.push(...response.sessions);
      total = response.total;
      page++;
    } while (result.length < total);
    return result;
  }

  async function selectInvoicePatient(id) {
    if (state.role === "staff") { toast("Visit statements are available to administrators and doctors only.", true); return; }
    patientOptions($("invoicePatient"), id);
    $("invoicePatient").value = id;
    switchView("invoiceView");
  }

  async function renderInvoice() {
    state.invoiceController?.abort();
    const controller = new AbortController();
    state.invoiceController = controller;
    const id = $("invoicePatient").value;
    if (!id || state.role === "staff") {
      $("invoiceContent").innerHTML = '<div class="empty">Choose a patient to prepare a visit statement.</div>';
      state.invoice = null;
      return;
    }
    $("invoiceContent").innerHTML = '<div class="empty">Loading visit history…</div>';
    try {
      const [patientResult, sessions, plans, assessmentResult] = await Promise.all([
        clinicApi.get(`/api/patients/${encodeURIComponent(id)}`, { signal: controller.signal }),
        loadAllPatientSessions(id, controller.signal),
        getPlans(id, false, controller.signal),
        clinicApi.get(`/api/patients/${encodeURIComponent(id)}/assessments?page=1&pageSize=1`, { signal: controller.signal }),
      ]);
      state.invoice = { patient: patientResult.patient, sessions, plans, assessment: assessmentResult.assessments[0] || null };
      const { patient, assessment } = state.invoice;
      const completed = sessions.filter((session) => session.attendance === "Completed");
      const charges = completed.reduce((sum, session) => sum + Number(session.feeMinor || 0), 0);
      const planSummary = ["Inclinic", "HomeVisit"].map((setting) => {
        const plan = plans.find((item) => item.setting === setting && item.status === "active");
        return `<p><strong>${setting === "HomeVisit" ? "Home visit" : "In clinic"} rate:</strong> ${plan ? moneyMinor(plan.rateMinor) : "Not set"}</p>`;
      }).join("");
      const rows = sessions.map((session) => `<tr><td>${esc(dateLabel(session.sessionDate))}</td><td>${esc(session.setting)}</td><td>${statusLabel(session.attendance)}</td><td>${esc((session.treatments || []).join(", ") || "—")}</td><td>${esc(session.notes || "—")}</td><td>${session.attendance === "Completed" ? moneyMinor(session.feeMinor) : money(0)}</td></tr>`).join("");
      $("invoiceContent").innerHTML = `<div class="invoice-head"><div><h1>${esc($("clinicName").value || "Sita Physiotherapy Clinic")}</h1><div class="muted">Physiotherapy · Visit charge statement</div></div><div style="text-align:right"><strong>STATEMENT</strong><br><span class="muted">Generated ${esc(dateLabel(today()))}</span></div></div><div class="inv-details"><div class="invbox"><strong>Patient</strong><br>${esc(patient.name)}<br><span class="muted">Patient ID: ${esc(patient.patientId)}</span></div><div class="invbox"><strong>Contact &amp; address</strong><br>${esc(patient.phone || "—")}<br>${esc(patient.address || "—")}</div><div><strong>Age / gender:</strong> ${esc(patient.age ?? "—")} / ${esc(patient.gender || "—")}<br><strong>Registered:</strong> ${esc(patient.startDate || "—")}</div><div><strong>Diagnosis:</strong> ${esc(assessment?.diagnosis || "—")}<br><strong>Assessment:</strong> ${esc(assessment?.assessment || "—")}</div></div>${planSummary}<div class="table-wrap"><table><thead><tr><th>Date</th><th>Setting</th><th>Attendance</th><th>Actual treatments</th><th>Session comments</th><th>Visit charge</th></tr></thead><tbody>${rows || noRecords("No sessions recorded.", 6)}</tbody></table></div><div class="invbox" style="text-align:right;margin-top:16px"><strong>Completed visit charges: ${moneyMinor(charges)}</strong><p class="fine">This is a visit-charge statement, not a receipt or record of payments received.</p></div>`;
    } catch (error) {
      if (error.name === "AbortError") return;
      $("invoiceContent").innerHTML = `<div class="empty">${esc(error.message || "Could not load this statement.")}</div>`;
    }
  }
  $("invoicePatient").onchange = renderInvoice;
  $("clinicName").oninput = () => {
    const title = $("invoiceContent").querySelector(".invoice-head h1");
    if (title) title.textContent = $("clinicName").value || "Sita Physiotherapy Clinic";
  };
  $("printInvoice").onclick = () => { if (!state.invoice) return toast("Choose a patient first.", true); window.print(); };
  $("shareInvoice").onclick = async () => {
    if (!state.invoice) return toast("Choose a patient first.", true);
    const { patient, sessions } = state.invoice;
    const total = sessions.filter((session) => session.attendance === "Completed").reduce((sum, session) => sum + Number(session.feeMinor || 0), 0);
    const text = `${$("clinicName").value || "Sita Physiotherapy Clinic"} visit charge statement for ${patient.name} (${patient.patientId})\nCompleted sessions: ${sessions.filter((session) => session.attendance === "Completed").length}\nVisit charges: ${moneyMinor(total)}\nNot a payment receipt.`;
    try {
      if (navigator.share) await navigator.share({ title: `Visit statement · ${patient.name}`, text });
      else if (navigator.clipboard) { await navigator.clipboard.writeText(text); toast("Statement summary copied."); }
      else toast("Sharing is not supported in this browser.");
    } catch (error) { if (error.name !== "AbortError") toast("Unable to share this statement.", true); }
  };

  function renderAdminPatients() {
    if (state.role !== "admin") return;
    $("adminPatientRows").innerHTML = state.patients.length ? state.patients.map((patient) => `<tr><td>${esc(patient.name)}</td><td>${esc(patient.patientId)}</td><td>${esc(patient.phone || "—")}</td><td>${esc(patient.startDate || "—")}</td><td>${Number(patient.sessionSummary?.total || 0)}</td><td><button class="btn small danger" data-admin-archive="${esc(patient.patientId)}">Archive</button></td></tr>`).join("") : noRecords("No patient records on this page.", 6);
    $("adminPatientRows").querySelectorAll("[data-admin-archive]").forEach((button) => button.onclick = () => archive(button.dataset.adminArchive));
  }

  async function loadStaff() {
    const result = await clinicApi.get("/api/staff");
    $("staffRows").innerHTML = result.staff.length ? result.staff.map((person) => `<tr><td>${esc(person.full_name)}</td><td>${esc(person.email)}</td><td>${esc(person.role)}</td><td>${person.accessBlocked ? "Access blocked · verify Sheet status" : person.active ? "Active" : "Inactive"}</td><td>${esc(person.created_at || "—")}</td><td>${person.active && person.role !== "admin" ? person.clinicAccess || person.accessBlocked ? `<button class="btn small danger" type="button" data-disable-staff="${esc(person.email)}">${person.accessBlocked ? "Retry deactivation" : "Deactivate account"}</button>` : `<button class="btn small" type="button" data-grant-membership="${esc(person.email)}">Grant clinic access</button>` : "—"}</td></tr>`).join("") : noRecords("No staff accounts registered.", 6);
  }

  async function bootstrap() {
    try {
      const current = await clinicApi.get("/api/me");
      state.role = current.role;
      if (! ["admin", "doctor", "staff"].includes(state.role)) throw new ClinicApiError(403, "Your account role is not recognized.");
      const isClinical = state.role !== "staff";
      document.querySelector('.tab[data-view="doctorView"]').classList.toggle("hidden", !isClinical);
      $("doctorView").classList.toggle("hidden", !isClinical);
      document.querySelector('.tab[data-view="invoiceView"]').classList.toggle("hidden", !isClinical);
      if ($("adminView")) document.querySelector('.tab[data-view="adminView"]').classList.toggle("hidden", state.role !== "admin");
      $("exportBtn").classList.toggle("hidden", state.role !== "admin");
      $("vClinicalFields").classList.toggle("hidden", !isClinical);
      $("vFeeField").classList.toggle("hidden", !isClinical);
      $("detailInvoice").classList.toggle("hidden", !isClinical);
      await Promise.all([loadDashboard(), loadPatients({ page: 1 })]);
      if (state.role === "admin") await loadStaff();
    } catch (error) {
      if (error.status === 401) return;
      clearPrivateState();
      toast(error.message || "This account does not have an active clinic membership.", true);
      document.querySelector("main").insertAdjacentHTML("afterbegin", '<div class="notice error" role="alert">Patient workspace access is unavailable for this account. Contact a clinic administrator to link your active staff account to one clinic.</div>');
    }
  }

  $("staffRegisterForm").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    $("staffMessage").textContent = "Registering staff…";
    try {
      await clinicApi.post("/api/staff", {
        fullName: $("staffFullName").value.trim(),
        email: $("staffEmail").value.trim(),
        mobile: $("staffMobile").value.trim(),
        role: $("staffRole").value,
      });
      form.reset();
      $("staffMessage").textContent = "Staff account added to the staff register.";
      await loadStaff();
    } catch (error) { $("staffMessage").textContent = error.message || "Could not register staff."; }
    finally { button.disabled = false; }
  };
  $("staffRows").onclick = async (event) => {
    const button = event.target.closest("[data-disable-staff], [data-grant-membership]");
    if (!button) return;
    const email = button.dataset.disableStaff || button.dataset.grantMembership;
    const granting = Boolean(button.dataset.grantMembership);
    if (!confirm(granting ? `Grant this active staff account access to the Sita clinic?` : `Deactivate ${email}? Their sessions will be invalidated.`)) return;
    button.disabled = true;
    try {
      if (granting) await clinicApi.post("/api/staff/membership", { email });
      else await clinicApi.delete(`/api/staff?email=${encodeURIComponent(email)}`);
      $("staffMessage").textContent = granting ? "Clinic access granted." : "Staff account deactivated.";
      await loadStaff();
    } catch (error) { button.disabled = false; $("staffMessage").textContent = error.message || "Could not remove staff access."; }
  };

  function download(blob, filename) {
    const anchor = document.createElement("a");
    anchor.href = URL.createObjectURL(blob);
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }

  // This legacy export is explicit, admin-only, and read-only. Normal app flow
  // never reads or writes the old browser key and never falls back to it.
  $("exportBtn").onclick = () => {
    if (state.role !== "admin") return;
    if (!confirm("Export the old browser-only patient and visit data for migration review? This does not upload, alter, or delete it.")) return;
    try {
      const legacy = localStorage.getItem("sitaPhysioClinic.v1");
      if (!legacy) return toast("No legacy browser data was found.");
      const parsed = JSON.parse(legacy);
      if (!Array.isArray(parsed.patients) || !Array.isArray(parsed.visits)) throw new Error("invalid legacy data");
      download(new Blob([legacy], { type: "application/json" }), `Sita_Legacy_Migration_Export_${today()}.json`);
      toast("Legacy data exported. The browser copy was left unchanged.");
    } catch { toast("The legacy browser data could not be read. It was not changed.", true); }
  };

  bootstrap();
})();
