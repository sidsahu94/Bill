// frontend/js/forgot-password.js
document.addEventListener('DOMContentLoaded', () => {
  function showAlert(msg, type = 'danger') {
    const box = document.getElementById('alertBox');
    if (!box) return;
    box.className = `ledger-alert ${type} mb-3`;
    box.textContent = msg;
    box.style.display = 'block';
  }

  document.getElementById('requestForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const btn = document.getElementById('requestBtn');
    btn.disabled = true;
    btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Sending…</span>';

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (!res.ok) throw new Error('Failed to send reset code.');
      showAlert('If that account exists, a reset code was sent.', 'success');
      document.getElementById('requestForm').style.display = 'none';
      document.getElementById('resetForm').style.display = 'block';
    } catch (err) {
      showAlert(err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Reset Code';
    }
  });

  document.getElementById('resetForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const otp = document.getElementById('otp').value.trim();
    const newPassword = document.getElementById('newPassword').value;
    const btn = document.getElementById('resetBtn');

    btn.disabled = true;
    btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Updating…</span>';

    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otp, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Password reset failed.');

      showAlert('Password updated. Redirecting to sign in…', 'success');
      setTimeout(() => window.location.replace('/pages/login.html'), 1200);
    } catch (err) {
      showAlert(err.message);
      btn.disabled = false;
      btn.textContent = 'Set New Password';
    }
  });
});
