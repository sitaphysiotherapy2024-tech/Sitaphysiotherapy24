(() => {
  const key = "sitaClinicStaffPasscodeV1",
    portal = document.getElementById("clinicPortal"),
    site = document.getElementById("publicSite"),
    gate = document.getElementById("staffGate"),
    pass = document.getElementById("staffPass"),
    err = document.getElementById("gateError");
  let lang = "en";
  document.getElementById("staffLoginOpen").onclick = () => {
    site.classList.add("hidden");
    portal.classList.add("hidden");
    gate.classList.remove("hidden");
    document
      .getElementById("setupHint")
      .classList.toggle("hidden", !!localStorage.getItem(key));
    pass.value = "";
    err.textContent = "";
    pass.focus();
  };
  document.getElementById("staffCancel").onclick = () => {
    gate.classList.add("hidden");
    site.classList.remove("hidden");
  };
  document.getElementById("staffUnlock").onclick = () => {
    const saved = localStorage.getItem(key),
      value = pass.value;
    if (value.length < 8) {
      err.textContent = "Passcode must be at least 8 characters.";
      return;
    }
    if (saved && saved !== value) {
      err.textContent = "That passcode is not correct.";
      return;
    }
    if (!saved) localStorage.setItem(key, value);
    gate.classList.add("hidden");
    portal.classList.remove("hidden");
    window.scrollTo(0, 0);
  };
  pass.onkeydown = (e) => {
    if (e.key === "Enter") document.getElementById("staffUnlock").click();
  };
  document.getElementById("staffLogout").onclick = () => {
    portal.classList.add("hidden");
    site.classList.remove("hidden");
    window.scrollTo(0, 0);
  };
  document.getElementById("languageToggle").onclick = (e) => {
    lang = lang === "en" ? "hi" : "en";
    document.documentElement.lang = lang;
    document
      .querySelectorAll("[data-en][data-hi]")
      .forEach((el) => (el.innerHTML = el.dataset[lang]));
    e.currentTarget.textContent = lang === "en" ? "हिन्दी" : "English";
    document.querySelector('#offerMode option[value="clinic"]').textContent =
      lang === "en" ? "In clinic" : "क्लिनिक में";
    document.querySelector('#offerMode option[value="home"]').textContent =
      lang === "en" ? "Home visit" : "होम विज़िट";
    document
      .querySelectorAll("#offerDuration option")
      .forEach(
        (o) =>
          (o.textContent =
            lang === "en"
              ? {
                  month: "Month-to-month",
                  7: "7 days",
                  15: "15 days",
                  30: "30 days",
                  60: "60 days",
                }[o.value]
              : {
                  month: "महीने-दर-महीने",
                  7: "7 दिन",
                  15: "15 दिन",
                  30: "30 दिन",
                  60: "60 दिन",
                }[o.value]),
      );
    document.querySelector("#enqIssue").placeholder =
      lang === "en"
        ? "Brief description. Avoid sending sensitive medical records."
        : "संक्षेप में बताएं। संवेदनशील मेडिकल रिकॉर्ड न भेजें।";
  };
  document.getElementById("offerCalculator").onsubmit = (e) => {
    e.preventDefault();
    const mode = document.getElementById("offerMode").value,
      dur = document.getElementById("offerDuration").value,
      base = mode === "home" ? 750 : 500,
      discount =
        mode === "home"
          ? { 7: 2, 15: 9, 30: 10, 60: 10, month: 10 }[dur] || 0
          : { 7: 40, 15: 30, 30: 20, 60: 20, month: 20 }[dur] || 0,
      estimate = (base * (1 - discount / 100)).toFixed(2);
    document.getElementById("offerResult").innerHTML =
      `<strong>${lang === "en" ? (mode === "home" ? "Home visit" : "In clinic") : mode === "home" ? "होम विज़िट" : "क्लिनिक में"} · ${lang === "en" ? (dur === "month" ? "Month-to-month" : dur + " days") : dur === "month" ? "महीने-दर-महीने" : dur + " दिन"}:</strong> ₹${estimate} ${lang === "en" ? "estimated per session" : "प्रति सत्र अनुमानित"} (${discount}% ${lang === "en" ? "discount" : "छूट"})${mode === "home" && dur === "7" ? (lang === "en" ? " · consultation fee waived, confirm at booking" : " · परामर्श शुल्क माफ़, बुकिंग पर पुष्टि करें") : ""}<br><small>${lang === "en" ? "Estimated total = rate × sessions confirmed by the clinic." : "अनुमानित कुल = दर × क्लिनिक द्वारा तय सत्रों की संख्या।"}</small>`;
  };
  document.getElementById("enquiryForm").onsubmit = (e) => {
    e.preventDefault();
    const $ = (id) => document.getElementById(id),
      tr = (en, hi) => (lang === "en" ? en : hi),
      name = $("enqName").value.trim(),
      phone = $("enqPhone").value.trim(),
      email = $("enqEmail").value.trim(),
      mode = $("enqMode").value,
      issue = $("enqIssue").value.trim(),
      message =
        tr(
          "Appointment enquiry — Sita Physiotherapy Clinic",
          "अपॉइंटमेंट पूछताछ — सीता फिजियोथेरेपी क्लिनिक",
        ) +
        `\n${tr("Name", "नाम")}: ${name}\n${tr("Phone", "फ़ोन")}: ${phone}\n${tr("Email", "ईमेल")}: ${email || "—"}\n${tr("Preferred care", "पसंदीदा उपचार")}: ${mode}\n${tr("Issue / reason", "समस्या / कारण")}: ${issue}`;
    $("emailFallback").href = "tel:+917856013697";
    window.open(
      "https://wa.me/917856013697?text=" + encodeURIComponent(message),
      "_blank",
      "noopener",
    );
  };
})();
(() => {
  "use strict";
  const KEY = "sitaPhysioClinic.v1";
  let db = { patients: [], visits: [] };
  const $ = (id) => document.getElementById(id),
    esc = (s) =>
      String(s ?? "").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
          })[c],
      ),
    money = (n) =>
      "₹" +
      Number(n || 0).toLocaleString("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }),
    today = () => {
      const d = new Date(),
        pad = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    };
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || "{}");
      db = {
        patients: Array.isArray(d.patients) ? d.patients : [],
        visits: Array.isArray(d.visits) ? d.visits : [],
      };
    } catch {
      db = { patients: [], visits: [] };
    }
  }
  function save() {
    localStorage.setItem(KEY, JSON.stringify(db));
    render();
  }
  function toast(s) {
    const t = $("toast");
    t.textContent = s;
    t.classList.remove("hidden");
    setTimeout(() => t.classList.add("hidden"), 2600);
  }
  function switchView(id) {
    document
      .querySelectorAll(".view")
      .forEach((v) => v.classList.toggle("active", v.id === id));
    document
      .querySelectorAll(".tab")
      .forEach((t) => t.classList.toggle("active", t.dataset.view === id));
    if (id === "invoiceView") renderInvoice();
  }
  document.querySelectorAll(".tab").forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.view === "patientFormView" && !$("editId").value)
          resetForm();
        switchView(b.dataset.view);
      }),
  );
  function initials(p) {
    return p.name || "Patient";
  }
  function feesFor(id, mode) {
    return db.visits.filter(
      (v) => v.patientId === id && (!mode || v.mode === mode),
    );
  }
  function attendanceLabel(v) {
    return (v.status || "Completed") === "Completed" ? "Present" : "Absent";
  }
  function weekKey(date) {
    const d = new Date(date + "T12:00:00");
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  }
  function renderStats() {
    const done = db.visits.filter(
        (v) => (v.status || "Completed") === "Completed",
      ),
      income = done.reduce((a, v) => a + Number(v.fee || 0), 0);
    $("stats").innerHTML =
      `<div class="stat"><b>${db.patients.length}</b><span>Total patients</span></div><div class="stat"><b>${money(income)}</b><span>Total money earned</span></div><div class="stat"><b>${done.length}</b><span>Completed treatment days</span></div>`;
    renderDashboard();
  }
  function renderDashboard() {
    const done = db.visits.filter(
        (v) => (v.status || "Completed") === "Completed",
      ),
      months = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      months.push({
        key,
        label: d.toLocaleDateString("en-IN", { month: "short" }),
        visits: done.filter((v) => String(v.date).slice(0, 7) === key),
      });
    }
    const max = Math.max(1, ...months.map((m) => m.visits.length));
    $("performanceChart").innerHTML =
      `<div style="display:flex;align-items:end;gap:12px;height:190px;min-width:360px;padding:10px">${months.map((m) => `<div style="flex:1;text-align:center"><div class="fine">${m.visits.length} · ${money(m.visits.reduce((s, v) => s + Number(v.fee || 0), 0))}</div><div style="height:${Math.max(5, (m.visits.length / max) * 130)}px;background:var(--teal);border-radius:7px 7px 2px 2px;margin:6px 10px"></div><strong>${m.label}</strong></div>`).join("")}</div>`;
    const recent = [...db.visits]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 6);
    $("recentActivity").innerHTML = recent.length
      ? recent
          .map((v) => {
            const p = db.patients.find((x) => x.id === v.patientId);
            return `<p style="border-bottom:1px solid var(--line);padding:6px 0;margin:0"><strong>${esc(p?.name || v.patientId)}</strong> · ${esc(v.date)}<br><span class="fine">${esc(v.mode === "HomeVisit" ? "Home visit" : "In clinic")} · ${attendanceLabel(v)} · ${money(v.fee || 0)}</span></p>`;
          })
          .join("")
      : '<p class="muted">No visit activity yet.</p>';
    const absent = db.visits.filter((v) => v.status === "Absent").length;
    $("completionSummary").innerHTML =
      `<p><strong>${done.filter((v) => v.mode === "Inclinic").length}</strong> completed in clinic sessions</p><p><strong>${done.filter((v) => v.mode === "HomeVisit").length}</strong> completed home visits</p><p><strong>${absent}</strong> absences recorded</p><p><strong>${money(done.reduce((s, v) => s + Number(v.fee || 0), 0))}</strong> earned from completed visits</p>`;
  }
  function renderPatients() {
    const q = $("patientSearch").value.trim().toLowerCase(),
      mode = $("patientModeFilter").value,
      arr = db.patients.filter((p) => {
        const activity = db.visits.filter((v) => v.patientId === p.id),
          modes = [
            ...new Set([
              ...activity.map((v) => v.mode),
              ...(p.mode ? [p.mode] : []),
              ...((p.clinicTreat || []).length ? ["Inclinic"] : []),
              ...((p.homeTreat || []).length ? ["HomeVisit"] : []),
            ]),
          ];
        return (
          (!mode || modes.includes(mode)) &&
          [p.name, p.id, p.phone].some((x) =>
            String(x || "")
              .toLowerCase()
              .includes(q),
          )
        );
      });
    $("patientRows").innerHTML = arr.length
      ? arr
          .map((p) => {
            const vs = feesFor(p.id),
              done = vs.filter(
                (v) => (v.status || "Completed") === "Completed",
              ),
              absent = vs.filter((v) => v.status === "Absent"),
              modes = [
                ...new Set([
                  ...vs.map((v) => v.mode),
                  ...(p.mode ? [p.mode] : []),
                ]),
              ],
              currentDate =
                vs
                  .map((v) => v.date)
                  .sort()
                  .at(-1) ||
                p.start ||
                "—";
            return `<tr><td><strong>${esc(p.name)}</strong></td><td><button class="btn small" data-detail="${esc(p.id)}">${esc(p.id)}</button></td><td>${esc(p.age || "—")} / ${esc(p.gender || "—")}</td><td>${esc(p.phone || "—")}</td><td>${esc(p.start || "—")}</td><td>${modes.map((m) => `<span class="pill">${esc(m === "HomeVisit" ? "Home visit" : "Inclinic")}</span>`).join("") || "—"}</td><td>${esc(currentDate)}</td><td><strong>${done.length}</strong> completed<br>${absent.length} absent</td><td>${money(done.reduce((a, v) => a + Number(v.fee || 0), 0))}</td><td><button class="btn small" data-edit="${esc(p.id)}">Edit</button> <button class="btn small" data-inv="${esc(p.id)}">Invoice</button></td></tr>`;
          })
          .join("")
      : `<tr><td colspan="10" class="empty">${db.patients.length ? "No matching patients." : "No patients yet. Select Add patient to begin."}</td></tr>`;
    $("patientRows")
      .querySelectorAll("[data-detail]")
      .forEach((b) => (b.onclick = () => openPatientDetail(b.dataset.detail)));
    $("patientRows")
      .querySelectorAll("[data-edit]")
      .forEach((b) => (b.onclick = () => editPatient(b.dataset.edit)));
    $("patientRows")
      .querySelectorAll("[data-inv]")
      .forEach(
        (b) =>
          (b.onclick = () => {
            switchView("invoiceView");
            $("invoicePatient").value = b.dataset.inv;
            renderInvoice();
          }),
      );
  }
  function renderSelects() {
    for (const id of ["vPatient", "invoicePatient", "doctorPatient"]) {
      const sel = $(id),
        old = sel.value;
      sel.innerHTML =
        '<option value="">Choose patient</option>' +
        db.patients
          .map(
            (p) =>
              `<option value="${esc(p.id)}">${esc(p.name)} · ${esc(p.id)}</option>`,
          )
          .join("");
      if (db.patients.some((p) => p.id === old)) sel.value = old;
    }
  }
  function renderVisits() {
    const q = $("visitSearch").value.trim().toLowerCase(),
      mode = $("modeFilter").value,
      arr = db.visits
        .filter((v) => {
          const p = db.patients.find((p) => p.id === v.patientId);
          return (
            (!q ||
              `${p?.name || ""} ${v.patientId}`.toLowerCase().includes(q)) &&
            (!mode || v.mode === mode)
          );
        })
        .sort((a, b) => b.date.localeCompare(a.date));
    $("visitRows").innerHTML = arr.length
      ? arr
          .map((v) => {
            const p = db.patients.find((p) => p.id === v.patientId),
              tr =
                (v.mode === "HomeVisit" ? p?.homeTreat : p?.clinicTreat) || [];
            return `<tr><td>${esc(v.date)}</td><td>${esc(p?.name || "Unknown patient")}</td><td>${esc(v.patientId)}</td><td>${esc(v.mode === "HomeVisit" ? "HomeVisit" : "Inclinic")}</td><td>${tr.map(esc).join(", ") || "—"}</td><td><strong>${money(v.fee)}</strong></td><td>${esc(v.comment || "—")}</td><td><button class="btn small danger" data-del="${esc(v.id)}">Delete</button></td></tr>`;
          })
          .join("")
      : '<tr><td colspan="8" class="empty">No visits match this filter.</td></tr>';
    const sums = ["Inclinic", "HomeVisit"].map((m) => {
      const list = db.visits.filter((v) => v.mode === m);
      return `${m === "HomeVisit" ? "Home visit" : "In clinic"}: ${list.length} days · ${money(list.reduce((s, v) => s + Number(v.fee), 0))}`;
    });
    $("visitTotals").textContent = sums.join("  |  ");
    $("visitRows")
      .querySelectorAll("[data-del]")
      .forEach(
        (b) =>
          (b.onclick = () => {
            const v = db.visits.find((v) => v.id === b.dataset.del);
            if (
              v &&
              confirm(`Delete the ${v.date} visit for patient ${v.patientId}?`)
            ) {
              db.visits = db.visits.filter((x) => x.id !== v.id);
              save();
              toast("Visit deleted");
            }
          }),
      );
  }
  function renderSettingTrackers() {
    for (const [mode, id] of [
      ["Inclinic", "clinicRows"],
      ["HomeVisit", "homeRows"],
    ]) {
      const arr = db.visits
        .filter((v) => v.mode === mode)
        .sort((a, b) => a.date.localeCompare(b.date));
      $(id).innerHTML = arr.length
        ? arr
            .map((v) => {
              const p = db.patients.find((x) => x.id === v.patientId),
                status = v.status || "Completed";
              return `<tr><td>${esc(v.date)}</td><td>${esc(p?.name || "Unknown patient")}<br><span class="fine">From ${esc(p?.start || "—")}</span></td><td>${esc(v.patientId)}</td><td><span class="pill">${attendanceLabel(v)}</span></td><td>${money(status === "Completed" ? v.fee : 0)}</td></tr>`;
            })
            .join("")
        : '<tr><td colspan="5" class="empty">No sessions recorded yet.</td></tr>';
    }
  }
  let selectedPatientId = "";
  function openPatientDetail(id) {
    selectedPatientId = id;
    switchView("patientDetailView");
    renderPatientDetail();
  }
  function renderPatientDetail() {
    const p = db.patients.find((x) => x.id === selectedPatientId);
    if (!p) return;
    const all = feesFor(p.id).sort((a, b) => b.date.localeCompare(a.date)),
      done = all.filter((v) => (v.status || "Completed") === "Completed"),
      absent = all.filter((v) => v.status === "Absent");
    $("detailName").textContent = p.name;
    $("detailMeta").textContent =
      `ID ${p.id} · Registered ${p.start || "—"} · Clinic rate ${money(p.clinicRate || 0)} · Home rate ${money(p.homeRate || 0)}`;
    $("detailStats").innerHTML =
      `<div class="stat"><b>${done.filter((v) => v.mode === "Inclinic").length}</b><span>Clinic days completed</span></div><div class="stat"><b>${done.filter((v) => v.mode === "HomeVisit").length}</b><span>Home visits completed</span></div><div class="stat"><b>${absent.length}</b><span>Absent days</span></div>`;
    $("detailAttendance").innerHTML = all.length
      ? all
          .map(
            (v) =>
              `<tr><td>${esc(v.date)}</td><td>${new Date(v.date + "T12:00:00").toLocaleDateString("en-IN", { weekday: "long" })}</td><td>${esc(v.mode === "HomeVisit" ? "Home visit" : "In clinic")}</td><td>${attendanceLabel(v)}</td><td>${money(v.fee || 0)}</td><td>${esc(v.comment || "—")}</td></tr>`,
          )
          .join("")
      : `<tr><td colspan="6" class="empty">No attendance recorded since registration.</td></tr>`;
  }
  $("detailAddAttendance").onclick = () => {
    switchView("visitsView");
    $("vPatient").value = selectedPatientId;
    $("vDate").value = today();
    updateVisitFee();
  };
  $("detailInvoice").onclick = () => {
    switchView("invoiceView");
    $("invoicePatient").value = selectedPatientId;
    renderInvoice();
  };
  function renderAdmin() {
    const body = $("adminPatientRows");
    if (!body) return;
    body.innerHTML = db.patients.length
      ? db.patients
          .map((p) => {
            const count = feesFor(p.id).length;
            return `<tr><td>${esc(p.name)}</td><td>${esc(p.id)}</td><td>${esc(p.phone || "—")}</td><td>${esc(p.start || "—")}</td><td>${count}</td><td><button class="btn small danger" data-delete-patient="${esc(p.id)}">Remove patient</button></td></tr>`;
          })
          .join("")
      : `<tr><td colspan="6" class="empty">No patient records.</td></tr>`;
    body.querySelectorAll("[data-delete-patient]").forEach(
      (button) =>
        (button.onclick = () => {
          const id = button.dataset.deletePatient,
            p = db.patients.find((x) => x.id === id);
          if (!p) return;
          const records = feesFor(id).length;
          if (
            !confirm(
              `Permanently remove ${p.name} (${p.id}), including ${records} attendance and fee records?`,
            )
          )
            return;
          db.patients = db.patients.filter((x) => x.id !== id);
          db.visits = db.visits.filter((v) => v.patientId !== id);
          if (selectedPatientId === id) selectedPatientId = "";
          save();
          toast("Patient and linked records removed");
        }),
    );
  }
  const doctorTreatmentCatalog = [
    {
      category: "Electrotherapy (Electro Modalities)",
      items: [
        ["TENS Therapy", "Pain relief"],
        ["IFT (Interferential Therapy)", "Pain management"],
        ["Ultrasound Therapy", "Soft tissue treatment"],
        ["SWD (Short Wave Diathermy)", "Deep heating"],
        ["MWD (Microwave Diathermy)", "Heat therapy"],
        ["EMS (Electrical Muscle Stimulation)", "Muscle stimulation"],
        ["NMES", "Neuromuscular stimulation"],
        ["Russian Stimulation", "Muscle strengthening"],
        ["Laser Therapy", "Pain and tissue management"],
        ["Infrared Therapy", "Superficial heat"],
        ["Cryotherapy", "Cold therapy"],
      ],
    },
    {
      category: "Manual Therapy",
      items: [
        ["Joint Mobilization"],
        ["Joint Manipulation"],
        ["Soft Tissue Mobilization"],
        ["Deep Tissue Massage"],
        ["Myofascial Release"],
        ["Trigger Point Release"],
        ["Muscle Energy Technique (MET)"],
        ["Manual Traction"],
        ["Cervical Mobilization"],
        ["Lumbar Mobilization"],
        ["Lymphatic Drainage"],
        ["Passive Range of Motion (PROM)"],
      ],
    },
    {
      category: "Exercise Therapy",
      items: [
        ["Active Range of Motion (AROM)"],
        ["Passive Range of Motion (PROM)"],
        ["Strengthening Exercises"],
        ["Resistance Band Exercises"],
        ["Stretching Exercises"],
        ["Isometric Exercises"],
        ["Isotonic Exercises"],
        ["Core Strengthening"],
        ["Balance Training"],
        ["Gait Training"],
        ["Posture Correction"],
        ["Functional Training"],
        ["Breathing Exercises"],
        ["Flexibility Exercises"],
        ["Proprioception Training"],
        ["Pelvic Floor Exercises"],
      ],
    },
    {
      category: "Advanced Rehabilitation Techniques",
      items: [
        ["Kinesiology Taping"],
        ["Rigid Taping"],
        ["Dry Needling"],
        ["Cupping Therapy"],
        ["Instrument-Assisted Soft Tissue Mobilization (IASTM)"],
        ["Neurodynamic Mobilization"],
        ["Vestibular Rehabilitation"],
        ["Neurological Rehabilitation"],
        ["Sports Rehabilitation"],
        ["Post-Surgical Rehabilitation"],
        ["Cardiac Rehabilitation"],
        ["Pulmonary Rehabilitation"],
      ],
    },
    {
      category: "Traction Therapy",
      items: [
        ["Cervical Traction"],
        ["Lumbar Traction"],
        ["Mechanical Traction"],
        ["Manual Traction"],
      ],
    },
    {
      category: "Special Treatment Categories",
      items: [
        ["Posture Assessment and Correction"],
        ["Ergonomic Training"],
        ["Pain Management"],
        ["Fracture Rehabilitation"],
        ["Stroke Rehabilitation"],
        ["Arthritis Rehabilitation"],
        ["Frozen Shoulder Rehabilitation"],
        ["Sciatica Management"],
        ["Sports Injury Rehabilitation"],
        ["Post-Knee Replacement Rehabilitation"],
        ["Post-Hip Replacement Rehabilitation"],
      ],
    },
  ];
  function renderDoctorTreatmentOptions() {
    $("doctorTreatmentOptions").innerHTML = doctorTreatmentCatalog
      .map(
        (group, index) =>
          `<details class="treatment-group" ${index === 0 ? "open" : ""}><summary>${esc(group.category)}</summary><div class="checks">${group.items
            .map((item) => {
              const label = item[0],
                purpose = item[1] || "",
                value = `${group.category} — ${label}`;
              return `<label class="check treatment-option"><input type="checkbox" name="doctorTreatment" value="${esc(value)}"><span>${esc(label)}</span>${purpose ? `<small class="treatment-purpose">· ${esc(purpose)}</small>` : ""}</label>`;
            })
            .join("")}</div></details>`,
      )
      .join("");
  }
  renderDoctorTreatmentOptions();
  function loadDoctorTreatments() {
    const p = db.patients.find((x) => x.id === $("doctorPatient").value),
      mode = $("doctorMode").value,
      treatments = p
        ? (mode === "HomeVisit" ? p.homeTreat : p.clinicTreat) || []
        : [],
      otherEntry = treatments.find((t) => t.startsWith("Other:"));
    document
      .querySelectorAll("[name=doctorTreatment]")
      .forEach(
        (c) =>
          (c.checked =
            c.value === "__OTHER__"
              ? !!otherEntry
              : treatments.includes(c.value)),
      );
    $("doctorOtherTreatment").value = otherEntry?.slice(6).trim() || "";
  }
  function loadDoctorPlan() {
    const p = db.patients.find((x) => x.id === $("doctorPatient").value),
      mode =
        p?.mode ||
        (p?.homeTreat?.length && !p?.clinicTreat?.length
          ? "HomeVisit"
          : "Inclinic");
    $("doctorMode").value = p ? mode : "";
    $("doctorPrice").value = p
      ? Number(mode === "HomeVisit" ? p.homeRate || 0 : p.clinicRate || 0)
      : "";
    $("doctorNotes").value = p?.notes || "";
    loadDoctorTreatments();
  }
  $("doctorPatient").onchange = loadDoctorPlan;
  $("doctorMode").onchange = () => {
    const p = db.patients.find((x) => x.id === $("doctorPatient").value),
      mode = $("doctorMode").value;
    $("doctorPrice").value = p
      ? Number(mode === "HomeVisit" ? p.homeRate || 0 : p.clinicRate || 0)
      : "";
    loadDoctorTreatments();
  };
  $("doctorForm").onsubmit = (e) => {
    e.preventDefault();
    const id = $("doctorPatient").value,
      mode = $("doctorMode").value,
      price = $("doctorPrice").value,
      other = $("doctorOtherTreatment").value.trim();
    if (!id || !mode || price === "") {
      toast("Choose a patient, setting, and price.");
      return;
    }
    const checks = [
        ...document.querySelectorAll("[name=doctorTreatment]:checked"),
      ],
      hasOther = checks.some((c) => c.value === "__OTHER__");
    if (hasOther && !other) {
      toast("Enter the other treatment type.");
      return;
    }
    const treatments = checks.map((c) =>
      c.value === "__OTHER__" ? `Other: ${other}` : c.value,
    );
    db.patients = db.patients.map((p) =>
      p.id === id
        ? {
            ...p,
            mode,
            clinicRate:
              mode === "Inclinic" ? Number(price) : Number(p.clinicRate || 0),
            homeRate:
              mode === "HomeVisit" ? Number(price) : Number(p.homeRate || 0),
            clinicTreat: mode === "Inclinic" ? treatments : p.clinicTreat || [],
            homeTreat: mode === "HomeVisit" ? treatments : p.homeTreat || [],
            notes: $("doctorNotes").value.trim(),
          }
        : p,
    );
    save();
    toast("Doctor details saved");
  };
  function render() {
    renderStats();
    renderPatients();
    renderSelects();
    renderVisits();
    renderSettingTrackers();
    renderInvoice();
    renderAdmin();
    if (selectedPatientId) renderPatientDetail();
  }
  function newPatientId(mobile) {
    const digits = String(mobile || "").replace(/\D/g, "");
    return digits ? `SPC-${digits}` : "";
  }
  function resetForm() {
    $("patientForm").reset();
    $("editId").value = "";
    $("pStart").value = today();
    $("pId").disabled = false;
    $("pPhone").disabled = false;
    $("pId").value = "";
  }
  function editPatient(id) {
    const p = db.patients.find((x) => x.id === id);
    if (!p) return;
    switchView("patientFormView");
    $("editId").value = p.id;
    $("pId").value = p.id;
    $("pId").disabled = true;
    $("pPhone").disabled = true;
    $("pName").value = p.name || "";
    $("pAge").value = p.age || "";
    $("pPhone").value = p.phone || "";
    $("pGender").value = p.gender || "";
    $("pStart").value = p.start || "";
    $("pAddress").value = p.address || "";
    $("pDiagnosis").value = p.diagnosis || "";
    $("pAssessment").value = p.assessment || "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  $("pPhone").oninput = () => {
    if (!$("editId").value) {
      $("pId").value = newPatientId($("pPhone").value);
      const digits = $("pPhone").value.replace(/\D/g, "");
      if (digits.length >= 10 && digits.length <= 15) $("pName").focus();
    }
  };
  $("patientForm").onsubmit = (e) => {
    e.preventDefault();
    const existing = $("editId").value,
      mobile = $("pPhone").value.trim(),
      digits = mobile.replace(/\D/g, "");
    if (digits.length < 10 || digits.length > 15) {
      toast("Enter a valid mobile number with 10 to 15 digits.");
      return;
    }
    const id = existing || newPatientId(mobile);
    $("pId").value = id;
    const phoneDup = db.patients.some(
      (p) =>
        p.id !== existing &&
        String(p.phone || "").replace(/\D/g, "") === digits,
    );
    if (phoneDup) {
      toast("This mobile number is already registered.");
      return;
    }
    const dup = db.patients.some(
      (p) => p.id.toLowerCase() === id.toLowerCase() && p.id !== existing,
    );
    if (dup) {
      toast("That patient ID is already in use.");
      return;
    }
    const p = {
      id,
      name: $("pName").value.trim(),
      age: $("pAge").value,
      phone: mobile,
      gender: $("pGender").value,
      start: $("pStart").value,
      address: $("pAddress").value.trim(),
      diagnosis: $("pDiagnosis").value.trim(),
      assessment: $("pAssessment").value.trim(),
    };
    if (existing)
      db.patients = db.patients.map((x) =>
        x.id === existing ? { ...x, ...p } : x,
      );
    else
      db.patients.push({
        ...p,
        clinicRate: 0,
        homeRate: 0,
        mode: "",
        notes: "",
        clinicTreat: [],
        homeTreat: [],
      });
    save();
    resetForm();
    switchView("patientsView");
    toast(existing ? "Patient details updated" : "Patient saved");
  };
  $("newPatientBtn").onclick = () => {
    resetForm();
    switchView("patientFormView");
  };
  $("cancelPatient").onclick = () => {
    resetForm();
    switchView("patientsView");
  };
  $("patientSearch").oninput = renderPatients;
  $("patientModeFilter").onchange = renderPatients;
  $("visitForm").onsubmit = (e) => {
    e.preventDefault();
    const patientId = $("vPatient").value,
      p = db.patients.find((x) => x.id === patientId),
      date = $("vDate").value,
      status = $("vStatus").value,
      mode = p?.mode;
    if (!p) {
      toast("Choose a registered patient.");
      return;
    }
    if (!mode) {
      toast(
        "Set this patient’s visit setting and price on the Doctor screen first.",
      );
      return;
    }
    if (!date || !status) {
      toast("Choose a date and mark Present or Absent.");
      return;
    }
    if (date < (p.start || "")) {
      toast("Attendance date cannot be before registration.");
      return;
    }
    if (date > today()) {
      toast("Future dates cannot be marked as attendance.");
      return;
    }
    if (
      db.visits.some(
        (v) => v.patientId === patientId && v.date === date && v.mode === mode,
      )
    ) {
      toast("Attendance for this patient and date is already recorded.");
      return;
    }
    const fee =
      status === "Completed"
        ? Number(mode === "HomeVisit" ? p.homeRate || 0 : p.clinicRate || 0)
        : 0;
    db.visits.push({
      id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
      patientId,
      date,
      mode,
      status,
      fee,
      comment: "",
    });
    save();
    $("vDate").value = today();
    $("vStatus").value = "";
    toast(status === "Absent" ? "Absence recorded" : "Patient marked present");
  };
  $("vPatient").onchange = () => {
    const p = db.patients.find((x) => x.id === $("vPatient").value);
    $("vDate").min = p?.start || "";
    $("vDate").max = today();
    $("vDate").value = today();
    $("vStatus").value = "";
  };
  $("vDate").value = today();
  $("visitSearch").oninput = renderVisits;
  $("modeFilter").onchange = renderVisits;
  $("clearVisitFilters").onclick = () => {
    $("visitSearch").value = "";
    $("modeFilter").value = "";
    renderVisits();
  };
  function renderInvoice() {
    const id = $("invoicePatient").value,
      p = db.patients.find((p) => p.id === id),
      el = $("invoiceContent");
    if (!p) {
      el.innerHTML =
        '<div class="empty">Choose a patient to generate their invoice.</div>';
      return;
    }
    const visits = feesFor(id).sort((a, b) => a.date.localeCompare(b.date)),
      clinic = visits.filter(
        (v) =>
          v.mode === "Inclinic" && (v.status || "Completed") === "Completed",
      ),
      home = visits.filter(
        (v) =>
          v.mode === "HomeVisit" && (v.status || "Completed") === "Completed",
      ),
      sum = (vs) => vs.reduce((a, v) => a + Number(v.fee || 0), 0),
      name = $("clinicName").value || "Sita Physiotherapy Clinic";
    el.innerHTML = `<div class="invoice-head"><div><h1>${esc(name)}</h1><div class="muted">Physiotherapy care · Patient invoice / visit statement</div></div><div style="text-align:right"><strong>STATEMENT</strong><br><span class="muted">Generated ${esc(today())}</span></div></div><div class="inv-details"><div class="invbox"><strong>Patient</strong><br>${esc(p.name)}<br><span class="muted">Patient ID: ${esc(p.id)}</span></div><div class="invbox"><strong>Contact &amp; address</strong><br>${esc(p.phone || "—")}<br>${esc(p.address || "—")}</div><div><strong>Age / gender:</strong> ${esc(p.age || "—")} / ${esc(p.gender || "—")}<br><strong>Starting date:</strong> ${esc(p.start || "—")}</div><div><strong>Diagnosis:</strong> ${esc(p.diagnosis || "—")}<br><strong>Assessment:</strong> ${esc(p.assessment || "—")}</div></div><p><strong>Visit setting:</strong> ${esc(p.mode === "HomeVisit" ? "Home visit" : p.mode === "Inclinic" ? "In clinic" : "Not set")}<br><strong>Treatment types:</strong> ${esc(((p.mode === "HomeVisit" ? p.homeTreat : p.clinicTreat) || []).join(", ") || "—")}<br><strong>Rate per completed visit:</strong> ${money(p.mode === "HomeVisit" ? p.homeRate : p.clinicRate)}</p></p><div class="table-wrap"><table><thead><tr><th>Date</th><th>Patient ID</th><th>Patient</th><th>Setting</th><th>Attendance</th><th>Visit note</th><th>Fee</th></tr></thead><tbody>${visits.length ? visits.map((v) => `<tr><td>${esc(v.date)}</td><td>${esc(p.id)}</td><td>${esc(p.name)}</td><td>${esc(v.mode === "HomeVisit" ? "Home visit" : "In clinic")}</td><td>${attendanceLabel(v)}</td><td>${esc(v.comment || "—")}</td><td>${money(v.fee || 0)}</td></tr>`).join("") : '<tr><td colspan="6" class="empty">No visit fees recorded.</td></tr>'}</tbody></table></div><div style="max-width:400px;margin:18px 0 0 auto"><div class="invbox">In clinic: ${clinic.length} days × ${money(p.clinicRate || 0)} = <strong style="float:right">${money(clinic.length * Number(p.clinicRate || 0))}</strong><br>Home visits: ${home.length} days × ${money(p.homeRate || 0)} = <strong style="float:right">${money(home.length * Number(p.homeRate || 0))}</strong><hr><strong>Completed days: ${clinic.length + home.length} · Absences: ${visits.filter((v) => v.status === "Absent").length}</strong><strong style="float:right">${money(clinic.length * Number(p.clinicRate || 0) + home.length * Number(p.homeRate || 0))}</strong></div></div>${p.notes ? `<div style="margin-top:20px"><strong>Doctor's treatment notes</strong><p>${esc(p.notes).replace(/\n/g, "<br>")}</p></div>` : ""}<p class="fine" style="margin-top:25px">This statement reflects the patient and visit information recorded in the clinic register.</p>`;
  }
  $("shareInvoice").onclick = async () => {
    const id = $("invoicePatient").value,
      p = db.patients.find((x) => x.id === id);
    if (!p) {
      toast("Choose a patient first.");
      return;
    }
    const visits = feesFor(id).filter(
        (v) => (v.status || "Completed") === "Completed",
      ),
      total = visits.reduce((a, v) => a + Number(v.fee || 0), 0),
      text = `${$("clinicName").value || "Sita Physiotherapy Clinic"} invoice for ${p.name} (${p.id})\nVisits: ${visits.length}\nTotal: ${money(total)}`;
    try {
      if (navigator.share)
        await navigator.share({ title: `Invoice · ${p.name}`, text });
      else if (navigator.clipboard) {
        await navigator.clipboard.writeText(text);
        toast("Invoice summary copied to clipboard");
      } else toast("Sharing is not supported in this browser.");
    } catch (e) {
      if (e.name !== "AbortError") toast("Unable to share invoice.");
    }
  };
  $("invoicePatient").onchange = renderInvoice;
  $("clinicName").oninput = renderInvoice;
  $("printInvoice").onclick = () => {
    if (!$("invoicePatient").value) {
      toast("Choose a patient first.");
      return;
    }
    window.print();
  };
  function xml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }
  function sheet(name, headers, rows) {
    const data = [headers, ...rows];
    return `<Worksheet ss:Name="${xml(name)}"><Table>${data.map((row) => `<Row>${row.map((x) => `<Cell><Data ss:Type="String">${xml(x)}</Data></Cell>`).join("")}</Row>`).join("")}</Table></Worksheet>`;
  }
  function exportExcel() {
    const patients = db.patients.map((p) => [
      p.id,
      p.name,
      p.age,
      p.phone,
      p.gender,
      p.address,
      p.start,
      p.diagnosis,
      p.assessment,
      p.clinicRate,
      p.homeRate,
      (p.clinicTreat || []).join(", "),
      (p.homeTreat || []).join(", "),
      p.notes,
    ]);
    const visits = db.visits.map((v) => {
      const p = db.patients.find((x) => x.id === v.patientId);
      return [
        v.date,
        v.patientId,
        p?.name || "Unknown patient",
        v.mode,
        v.status || "Completed",
        v.mode === "HomeVisit"
          ? (p?.homeTreat || []).join(", ")
          : (p?.clinicTreat || []).join(", "),
        v.fee || 0,
        v.comment,
      ];
    });
    const workbook = `<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><DocumentProperties xmlns="urn:schemas-microsoft-com:office:office"><Title>Sita Physiotherapy Clinic Records</Title></DocumentProperties>${sheet("Patients", ["Patient ID", "Patient Name", "Age", "Mobile Number", "Gender", "Address", "Starting Date", "Diagnosis", "Assessment", "Inclinic Fee", "Home Visit Fee", "Inclinic Treatments", "Home Visit Treatments", "Doctor's Notes"], patients)}${sheet("Visit Log", ["Date", "Patient ID", "Patient Name", "Setting", "Attendance", "Treatments", "Fee (INR)", "Visit Note"], visits)}</Workbook>`;
    download(
      new Blob(["\ufeff", workbook], {
        type: "application/vnd.ms-excel;charset=utf-8",
      }),
      `Sita_Physiotherapy_Records_${today()}.xls`,
    );
    toast("Excel workbook downloaded");
  }
  function download(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $("exportBtn").onclick = exportExcel;
  $("backupBtn").onclick = () => {
    download(
      new Blob(
        [
          JSON.stringify(
            { ...db, exportedAt: new Date().toISOString() },
            null,
            2,
          ),
        ],
        { type: "application/json" },
      ),
      `Sita_Physiotherapy_Backup_${today()}.json`,
    );
    toast("Backup downloaded");
  };
  $("restoreBtn").onclick = () => $("restoreFile").click();
  $("restoreFile").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const d = JSON.parse(await file.text());
      if (!Array.isArray(d.patients) || !Array.isArray(d.visits)) throw Error();
      if (
        confirm(
          `Restore ${d.patients.length} patients and ${d.visits.length} visits? This replaces data in this browser.`,
        )
      ) {
        db = { patients: d.patients, visits: d.visits };
        save();
        toast("Backup restored");
      }
    } catch {
      toast("Could not read that backup file.");
    }
    e.target.value = "";
  };
  load();
  resetForm();
  render();
})();
