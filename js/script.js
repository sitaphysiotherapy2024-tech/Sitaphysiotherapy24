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
