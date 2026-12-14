(() => {
  const requestForm = document.getElementById("requestCodeForm");
  const verifyForm = document.getElementById("verifyCodeForm");
  const emailInput = document.getElementById("staffEmail");
  const codeInput = document.getElementById("otpCode");
  const message = document.getElementById("loginMessage");
  const setMessage = (text, error = false) => {
    message.textContent = text;
    message.style.color = error ? "#a13b36" : "";
  };
  const send = async (url, body) => {
    const response = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Sign-in request failed.");
    return result;
  };

  fetch("/api/me", { credentials: "same-origin" }).then((response) => {
    if (response.ok) location.replace("/clinic/");
  }).catch(() => {});

  requestForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = requestForm.querySelector("button");
    button.disabled = true;
    setMessage("Requesting a sign-in code…");
    try {
      await send("/api/auth/request", { email: emailInput.value.trim() });
      verifyForm.hidden = false;
      codeInput.focus();
      setMessage("If this email is registered and active, a code will arrive shortly. The code expires in 10 minutes.");
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      button.disabled = false;
    }
  });

  verifyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = verifyForm.querySelector("button");
    button.disabled = true;
    setMessage("Verifying your code…");
    try {
      const result = await send("/api/auth/verify", { email: emailInput.value.trim(), code: codeInput.value.trim() });
      location.replace(result.redirect || "/clinic/");
    } catch (error) {
      setMessage(error.message, true);
      codeInput.select();
    } finally {
      button.disabled = false;
    }
  });
})();
