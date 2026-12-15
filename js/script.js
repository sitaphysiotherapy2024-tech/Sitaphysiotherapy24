(() => {
  try { localStorage.removeItem("sitaClinicStaffPasscodeV1"); } catch {}
  let lang = "en";
  document.getElementById("languageToggle").onclick = (e) => {
    lang = lang === "en" ? "hi" : "en";
    document.documentElement.lang = lang;
    document
      .querySelectorAll("[data-en][data-hi]")
      .forEach((el) => (el.innerHTML = el.dataset[lang]));
    e.currentTarget.textContent = lang === "en" ? "हिन्दी" : "English";
    document.querySelector("#enqIssue").placeholder =
      lang === "en"
        ? "Brief description. Avoid sending sensitive medical records."
        : "संक्षेप में बताएं। संवेदनशील मेडिकल रिकॉर्ड न भेजें।";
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
