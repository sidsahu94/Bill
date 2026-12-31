// frontend/js/settings.js
document.addEventListener('DOMContentLoaded', () => {
  initSettings();
});

async function initSettings() {
  bindEvents();
  await Promise.all([loadUserProfile(), loadBusinessSettings()]);
}

function bindEvents() {
  document.getElementById('profileForm')?.addEventListener('submit', handleProfileUpdate);
  document.getElementById('securityForm')?.addEventListener('submit', handlePasswordChange);
  document.getElementById('settingsForm')?.addEventListener('submit', saveBusinessSettings);
  document.getElementById('exportDbBtn')?.addEventListener('click', exportDatabase);
  document.getElementById('importDb')?.addEventListener('change', importDatabase);
  ['businessName', 'gstin', 'address', 'invoiceTemplate', 'invoiceFooter'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', updateBusinessPreview);
  });
}

async function loadUserProfile() {
  try {
    const user = await window.BillUI.fetchAPI('/api/auth/me', {
      headers: window.BillUI.makeHeaders(false),
    });
    document.getElementById('profileName').value = user.name || '';
    document.getElementById('profileEmail').value = user.email || '';
    const hiddenUser = document.getElementById('hiddenUsername');
    if (hiddenUser) hiddenUser.value = user.email || '';
  } catch (err) {
    console.error(err);
  }
}

async function handleProfileUpdate(e) {
  e.preventDefault();
  const btn = document.getElementById('saveProfileBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Saving…</span>';

  try {
    const name = document.getElementById('profileName').value.trim();
    await window.BillUI.fetchAPI('/api/auth/profile', {
      method: 'PUT',
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify({ name }),
    });

    localStorage.setItem('userName', name);
    window.dispatchEvent(new Event('authChanged'));
    window.BillUI.showToast('Profile updated.', 'success');
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to update profile.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function handlePasswordChange(e) {
  e.preventDefault();
  const currentPassword = document.getElementById('currentPassword').value;
  const newPassword = document.getElementById('newPassword').value;
  const confirmPassword = document.getElementById('confirmPassword').value;

  if (newPassword !== confirmPassword) {
    return window.BillUI.showToast('New passwords do not match.', 'error');
  }

  const btn = document.getElementById('updatePasswordBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Updating…</span>';

  try {
    await window.BillUI.fetchAPI('/api/auth/change-password', {
      method: 'PUT',
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify({ currentPassword, newPassword }),
    });

    window.BillUI.showToast('Password updated. Please sign in again.', 'success');
    setTimeout(() => {
      localStorage.removeItem('token');
      localStorage.removeItem('userName');
      window.location.replace('/pages/login.html');
    }, 1500);
  } catch (err) {
    window.BillUI.showToast(err.message || 'Password update failed.', 'error');
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function loadBusinessSettings() {
  try {
    const data = await window.BillUI.fetchAPI('/api/settings', {
      headers: window.BillUI.makeHeaders(false),
    });
    document.getElementById('businessName').value = data.name || '';
    document.getElementById('gstin').value = data.gstin || '';
    document.getElementById('address').value = data.address || '';
    if (document.getElementById('invoiceTemplate')) {
      document.getElementById('invoiceTemplate').value = data.invoiceTemplate || 'classic';
    }
    if (document.getElementById('invoiceFooter')) {
      document.getElementById('invoiceFooter').value = data.invoiceFooter || '';
    }
    updateBusinessPreview();
  } catch (err) {
    console.warn('Could not load business settings.');
  }
}

function updateBusinessPreview() {
  const name = document.getElementById('businessName')?.value.trim() || 'Business Entity';
  const gstin = document.getElementById('gstin')?.value.trim().toUpperCase();
  const address = document.getElementById('address')?.value.trim() || 'Registered address not configured';
  const template = document.getElementById('invoiceTemplate')?.value || 'classic';
  const footer = document.getElementById('invoiceFooter')?.value.trim() || 'Computer-generated tax invoice · Smart Billing Ledger';

  const nameEl = document.getElementById('spBizName');
  const gstEl = document.getElementById('spBizGstin');
  const addrEl = document.getElementById('spBizAddr');
  const tagEl = document.getElementById('spTemplateTag');
  const footEl = document.getElementById('spFooter');
  const sheetEl = document.getElementById('settingsPreviewSheet');
  const headerEl = document.getElementById('settingsPreviewHeader');

  if (nameEl) nameEl.textContent = name;
  if (gstEl) gstEl.textContent = gstin ? `GSTIN: ${gstin}` : 'GSTIN: Not configured';
  if (addrEl) addrEl.textContent = address;
  if (footEl) footEl.textContent = footer;
  if (tagEl) {
    tagEl.textContent =
      template === 'executive' ? 'Forest Executive' : template === 'thermal' ? 'Thermal 80mm' : 'Classic Ivory';
  }
  if (sheetEl && headerEl) {
    sheetEl.style.overflow = 'hidden';
    sheetEl.style.maxWidth = template === 'thermal' ? '340px' : '100%';
    sheetEl.style.boxShadow =
      template === 'executive'
        ? 'inset 0 5px 0 var(--accent), var(--shadow-card)'
        : template === 'thermal'
          ? 'inset 0 3px 0 var(--bronze), var(--shadow-card)'
          : 'var(--shadow-card)';
  }
}

async function saveBusinessSettings(e) {
  e.preventDefault();
  const btn = e.target.querySelector('button[type="submit"]');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Saving…</span>';

  const payload = {
    name: document.getElementById('businessName').value.trim(),
    gstin: document.getElementById('gstin').value.trim(),
    address: document.getElementById('address').value.trim(),
    invoiceTemplate: document.getElementById('invoiceTemplate')?.value || 'classic',
    invoiceFooter: document.getElementById('invoiceFooter')?.value.trim() || '',
  };

  try {
    await window.BillUI.fetchAPI('/api/settings', {
      method: 'POST',
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify(payload),
    });
    window.BillUI.showToast('Business details saved.', 'success');
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to save business details.', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

async function exportDatabase() {
  try {
    const res = await fetch('/api/settings/export', { headers: window.BillUI.makeHeaders(false) });
    if (res.status === 401) return window.location.replace('/pages/login.html?expired=true');
    if (!res.ok) throw new Error('Export failed.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Bill_Snapshot_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    window.BillUI.showToast('Backup snapshot downloaded.', 'success');
  } catch (err) {
    window.BillUI.showToast(err.message || 'Export failed.', 'error');
  }
}

function importDatabase(e) {
  const file = e.target.files[0];
  if (!file) return;
  if (!confirm('This will replace your current products, customers, and invoices with the backup file. Continue?')) {
    e.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = async (ev) => {
    try {
      const json = JSON.parse(ev.target.result);
      await window.BillUI.fetchAPI('/api/settings/import', {
        method: 'POST',
        headers: window.BillUI.makeHeaders(true),
        body: JSON.stringify(json),
      });
      window.BillUI.showToast('Backup restored. Reloading…', 'success');
      setTimeout(() => location.reload(), 1200);
    } catch (err) {
      window.BillUI.showToast(err.message || 'Invalid JSON backup file.', 'error');
      e.target.value = '';
    }
  };
  reader.readAsText(file);
}
