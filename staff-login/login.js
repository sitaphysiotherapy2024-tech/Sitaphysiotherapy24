(() => {
  const requestForm = document.getElementById("requestCodeForm");
  const verifyForm = document.getElementById("verifyCodeForm");
  const emailInput = document.getElementById("staffEmail");
  const codeInput = document.getElementById("otpCode");
  const message = document.getElementById("loginMessage");
  const resendButton = document.getElementById("resendCodeButton");
  const countdown = document.getElementById("otpCountdown");
  const verifyButton = verifyForm.querySelector('button[type="submit"]');
  let expiryAt = 0;
  let resendAt = 0;
  let countdownTimer;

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

  const formatTime = (seconds) => {
    const minutes = Math.floor(seconds / 60).toString().padStart(2, "0");
    const remainder = (seconds % 60).toString().padStart(2, "0");
    return `${minutes}:${remainder}`;
  };

  const updateCountdown = () => {
    const now = Date.now();
    const remaining = Math.max(0, Math.ceil((expiryAt - now) / 1000));
    const resendRemaining = Math.max(0, Math.ceil((resendAt - now) / 1000));
    countdown.textContent = remaining
      ? `Code expires in ${formatTime(remaining)}.`
      : "This code has expired. Request a new code to continue.";
    resendButton.disabled = resendRemaining > 0;
    resendButton.textContent = resendRemaining
      ? `Resend code in ${formatTime(resendRemaining)}`
      : "Resend code";
    verifyButton.disabled = remaining === 0;
    if (!remaining && countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = undefined;
    }
  };

  const startCountdown = () => {
    expiryAt = Date.now() + 10 * 60 * 1000;
    resendAt = Date.now() + 60 * 1000;
    updateCountdown();
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = setInterval(updateCountdown, 1000);
  };

  const requestCode = async (button) => {
    button.disabled = true;
    const oldLabel = button.textContent;
    button.textContent = "Sending code…";
    setMessage("Requesting a sign-in code…");
    try {
      await send("/api/auth/request", { email: emailInput.value.trim() });
      verifyForm.hidden = false;
      resendButton.hidden = false;
      codeInput.focus();
      codeInput.value = "";
      startCountdown();
      setMessage("If this email is registered and active, a code may arrive shortly. You can resend after one minute.");
    } catch (error) {
      setMessage(error.message, true);
    } finally {
      button.textContent = oldLabel;
      if (button === resendButton) updateCountdown();
      else button.disabled = false;
    }
  };

  fetch("/api/me", { credentials: "same-origin" }).then((response) => {
    if (response.ok) location.replace("/clinic/");
  }).catch(() => {});

  requestForm.addEventListener("submit", (event) => {
    event.preventDefault();
    requestCode(requestForm.querySelector("button"));
  });
  resendButton.addEventListener("click", () => requestCode(resendButton));

  verifyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    verifyButton.disabled = true;
    setMessage("Verifying your code…");
    try {
      const result = await send("/api/auth/verify", {
        email: emailInput.value.trim(),
        code: codeInput.value.trim(),
      });
      location.replace(result.redirect || "/clinic/");
    } catch (error) {
      setMessage(error.message, true);
      codeInput.select();
      updateCountdown();
    }
  });
})();
