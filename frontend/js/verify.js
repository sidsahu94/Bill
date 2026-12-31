// frontend/js/verify.js
document.addEventListener('DOMContentLoaded', () => {
  let cooldownTimer = null;
  let cooldownSeconds = 60;

  function showAlert(msg, type = 'danger') {
    const el = document.getElementById('verifyAlert');
    if (!el) return;
    el.className = `ledger-alert ${type} mb-3`;
    el.textContent = msg;
    el.style.display = 'block';
  }

  const emailInput = document.getElementById('email');
  const storedEmail = localStorage.getItem('email');
  if (storedEmail) {
    emailInput.value = storedEmail;
  } else {
    emailInput.removeAttribute('readonly');
  }

  function startResendCooldown() {
    const resendBtn = document.getElementById('resendOtpBtn');
    resendBtn.disabled = true;
    cooldownSeconds = 60;
    cooldownTimer = setInterval(() => {
      cooldownSeconds--;
      resendBtn.textContent = `Resend available in ${cooldownSeconds}s`;
      if (cooldownSeconds <= 0) {
        clearInterval(cooldownTimer);
        resendBtn.disabled = false;
        resendBtn.textContent = 'Resend Code';
      }
    }, 1000);
  }

  document.getElementById('verifyForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = emailInput.value.trim();
    const otp = document.getElementById('otp').value.trim();
    const btn = document.getElementById('submitBtn');

    if (!/^\d{6}$/.test(otp)) return showAlert('Enter a valid 6-digit code.');

    btn.disabled = true;
    btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Verifying…</span>';

    try {
      const res = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Verification failed.');

      showAlert('Account verified. Redirecting to sign in…', 'success');
      localStorage.removeItem('email');
      setTimeout(() => window.location.replace('/pages/login.html'), 1000);
    } catch (err) {
      showAlert(err.message, 'danger');
      btn.disabled = false;
      btn.textContent = 'Verify Email';
    }
  });

  document.getElementById('resendOtpBtn')?.addEventListener('click', async () => {
    const email = emailInput.value.trim();
    if (!email) return showAlert('Enter your email address first.', 'warning');

    const btn = document.getElementById('resendOtpBtn');
    btn.disabled = true;
    btn.textContent = 'Sending…';

    try {
      const res = await fetch('/api/auth/resend-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not resend code.');

      showAlert('If the email is registered and unverified, a code was sent.', 'success');
      startResendCooldown();
    } catch (err) {
      showAlert(err.message, 'danger');
      btn.disabled = false;
      btn.textContent = 'Resend Code';
    }
  });
});
