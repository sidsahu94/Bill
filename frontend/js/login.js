// frontend/js/login.js
document.addEventListener('DOMContentLoaded', () => {
  function showAlert(msg, type = 'danger', linkHref = null, linkText = null) {
    const el = document.getElementById('authAlert');
    if (!el) return;
    el.className = `ledger-alert ${type} mb-3`;
    el.textContent = msg;
    if (linkHref && linkText) {
      el.appendChild(document.createTextNode(' '));
      const a = document.createElement('a');
      a.href = linkHref;
      a.className = 'text-accent text-decoration-underline';
      a.textContent = linkText;
      el.appendChild(a);
    }
    el.style.display = 'block';
  }

  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('expired') === 'true') {
    showAlert('Your session expired. Sign in again to continue.', 'warning');
    window.history.replaceState({}, document.title, '/pages/login.html');
  }

  document.getElementById('loginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const btn = document.getElementById('submitBtn');

    btn.disabled = true;
    btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Signing in…</span>';
    document.getElementById('authAlert').style.display = 'none';

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();

      if (!res.ok) {
        if (data.error === 'UNVERIFIED') {
          localStorage.setItem('email', email);
          showAlert('Email is not verified yet.', 'warning', '/pages/verify.html', 'Verify account');
          return;
        }
        throw new Error(data.message || 'Sign in failed.');
      }

      localStorage.setItem('token', data.token);
      localStorage.setItem('userName', data.name || '');
      window.location.replace('/pages/dashboard.html');
    } catch (err) {
      showAlert(err.message, 'danger');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  });
});
