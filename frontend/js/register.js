// frontend/js/register.js
document.addEventListener('DOMContentLoaded', () => {
  function showAlert(msg, type = 'danger') {
    const el = document.getElementById('registerAlert');
    if (!el) return;
    el.className = `ledger-alert ${type} mb-3`;
    el.textContent = msg;
    el.style.display = 'block';
  }

  document.getElementById('registerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const btn = document.getElementById('submitBtn');

    if (password.length < 8) return showAlert('Password must be at least 8 characters long.');

    btn.disabled = true;
    btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Creating account…</span>';
    document.getElementById('registerAlert').style.display = 'none';

    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.error === 'UNVERIFIED_EXISTS') {
          localStorage.setItem('email', email);
          showAlert('Account already exists and is awaiting verification. A new code was sent.', 'warning');
          setTimeout(() => window.location.replace('/pages/verify.html'), 1600);
          return;
        }
        throw new Error(data.message || 'Registration failed.');
      }

      localStorage.setItem('email', email);
      showAlert('Account created. Redirecting to verification…', 'success');
      setTimeout(() => window.location.replace('/pages/verify.html'), 1000);
    } catch (err) {
      showAlert(err.message);
      btn.disabled = false;
      btn.textContent = 'Create Account';
    }
  });
});
