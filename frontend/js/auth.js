// frontend/js/auth.js
// Shared authentication, API, formatting, escaping, and toast utilities.

function getToken() {
  return localStorage.getItem('token');
}

function makeHeaders(isJson = true) {
  const headers = {};
  if (isJson) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

function escapeHtml(unsafe) {
  return String(unsafe ?? '').replace(/[&<"'>]/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  }[m]));
}

function formatINR(value) {
  const num = Number(value || 0);
  return '₹' + new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number.isFinite(num) ? num : 0);
}

function formatDateIN(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(d);
}

function ensureToastContainer() {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'true');
    document.body.appendChild(container);
  }
  return container;
}

function showToast(message, type = 'success') {
  const container = ensureToastContainer();
  const isSuccess = type === 'success';
  const toast = document.createElement('div');
  toast.className = `ledger-toast ${isSuccess ? 'success' : 'error'}`;
  toast.setAttribute('role', 'status');

  const iconSvg = isSuccess
    ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#1F6E4A" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'
    : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#A82E2E" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line></svg>';

  const iconWrap = document.createElement('div');
  iconWrap.style.marginTop = '2px';
  iconWrap.innerHTML = iconSvg;

  const body = document.createElement('div');
  const title = document.createElement('div');
  title.style.fontWeight = '600';
  title.style.fontSize = '0.8125rem';
  title.textContent = isSuccess ? 'Saved' : 'Error';

  const msgEl = document.createElement('div');
  msgEl.style.color = 'var(--text-secondary)';
  msgEl.style.fontSize = '0.8125rem';
  msgEl.textContent = String(message || '');

  body.appendChild(title);
  body.appendChild(msgEl);
  toast.appendChild(iconWrap);
  toast.appendChild(body);
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    setTimeout(() => toast.remove(), 200);
  }, 4000);
}

async function fetchAPI(url, options = {}) {
  const res = await fetch(url, options);
  let data;
  try {
    data = await res.json();
  } catch {
    data = { message: 'Unexpected server response.' };
  }

  if (res.status === 401) {
    localStorage.removeItem('token');
    localStorage.removeItem('userName');
    window.dispatchEvent(new Event('authChanged'));

    const path = window.location.pathname;
    if (
      !path.includes('/login.html') &&
      !path.includes('/register.html') &&
      !path.includes('/verify.html') &&
      !path.includes('/forgot-password.html')
    ) {
      window.location.replace('/pages/login.html?expired=true');
    }
    throw new Error(data.message || 'Session expired. Please sign in again.');
  }

  if (!res.ok) {
    const error = new Error(data.message || 'Request failed.');
    error.code = data.error || 'UNKNOWN_ERROR';
    error.status = res.status;
    throw error;
  }

  return data;
}

function setBusy(btn, isBusy, busyLabel = 'Working…') {
  if (!btn) return;
  if (isBusy) {
    if (!btn.dataset.origHtml) btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.innerHTML = `<span class="saas-spinner" aria-hidden="true"></span><span>${escapeHtml(busyLabel)}</span>`;
  } else {
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      delete btn.dataset.origHtml;
    }
  }
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function animateCurrency(el, targetValue, durationSec = 0.42) {
  if (!el) return;
  const endVal = Number(targetValue || 0);
  if (el.dataset.numVal === undefined) {
    el.dataset.numVal = String(endVal);
    el.textContent = formatINR(endVal);
    return;
  }
  const startVal = Number(el.dataset.numVal || 0);
  el.dataset.numVal = String(endVal);

  if (prefersReducedMotion() || typeof window.gsap === 'undefined' || Math.abs(endVal - startVal) < 0.01) {
    el.textContent = formatINR(endVal);
    return;
  }

  const counter = { val: startVal };
  window.gsap.to(counter, {
    val: endVal,
    duration: durationSec,
    ease: 'power2.out',
    onUpdate: () => {
      el.textContent = formatINR(counter.val);
    },
    onComplete: () => {
      el.textContent = formatINR(endVal);
    },
  });
}

function emptyStateHtml(title, subtitle = '') {
  return `
    <div class="d-flex flex-column align-items-center text-center py-4 px-2">
      <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="var(--bronze)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="mb-2" style="opacity: 0.78;">
        <rect x="4" y="3" width="16" height="18" rx="2" fill="var(--bg-raised)"></rect>
        <line x1="8" y1="9" x2="16" y2="9"></line>
        <line x1="8" y1="13" x2="13" y2="13"></line>
      </svg>
      <div class="fw-semibold" style="color: var(--text-primary);">${escapeHtml(title)}</div>
      ${subtitle ? `<div class="text-muted-custom text-sm mt-1">${escapeHtml(subtitle)}</div>` : ''}
    </div>
  `;
}

window.BillUI = {
  getToken,
  makeHeaders,
  escapeHtml,
  formatINR,
  formatDateIN,
  showToast,
  fetchAPI,
  setBusy,
  animateCurrency,
  emptyStateHtml,
  prefersReducedMotion,
};

(function loadBrandFontsAsync() {
  if (typeof document === 'undefined' || !navigator.onLine) return;
  const inject = () => {
    const href =
      'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Newsreader:opsz,wght@6..72,500;6..72,600;6..72,700&family=Source+Sans+3:wght@400;500;600;700&display=swap';
    if (document.querySelector(`link[href="${href}"]`)) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(inject, { timeout: 1500 });
  } else {
    window.addEventListener('load', () => setTimeout(inject, 300), { once: true });
  }
})();
