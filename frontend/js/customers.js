// frontend/js/customers.js
let customersCache = [];

document.addEventListener('DOMContentLoaded', () => {
  bindElements();
  loadCustomers();
});

function bindElements() {
  document.getElementById('customerForm')?.addEventListener('submit', saveCustomer);
  document.getElementById('resetFormBtn')?.addEventListener('click', resetForm);
  document.getElementById('customerSearch')?.addEventListener('input', onSearch);
  document.getElementById('exportCsvBtn')?.addEventListener('click', exportCSV);
  document.getElementById('importCsv')?.addEventListener('change', importCSVFile);
}

function renderCustomerSkeleton() {
  const tbody = document.querySelector('#customersTable tbody');
  if (!tbody) return;
  tbody.innerHTML = Array.from({ length: 4 })
    .map(
      () => `
    <tr>
      <td class="ps-4"><span class="skeleton-block" style="width: 140px;"></span></td>
      <td><span class="skeleton-block" style="width: 96px;"></span></td>
      <td><span class="skeleton-block" style="width: 150px;"></span></td>
      <td><span class="skeleton-block" style="width: 110px;"></span></td>
      <td class="pe-4 text-end"><span class="skeleton-block ms-auto" style="width: 150px;"></span></td>
    </tr>`
    )
    .join('');
}

async function loadCustomers() {
  renderCustomerSkeleton();
  try {
    customersCache = await window.BillUI.fetchAPI('/api/customers', {
      headers: window.BillUI.makeHeaders(false),
    });
    renderCustomers(customersCache);
  } catch (err) {
    console.error(err);
    customersCache = [];
    const tbody = document.querySelector('#customersTable tbody');
    if (tbody) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="text-center text-danger-soft py-5">Unable to load customer directory.</td></tr>';
    }
  }
}

function renderCustomers(list) {
  const tbody = document.querySelector('#customersTable tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (list.length === 0) {
    tbody.innerHTML =
      '<tr><td colspan="5" class="stack-empty text-center text-muted-custom py-5">No customers registered yet.</td></tr>';
    return;
  }

  list.forEach((c) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Name" class="ps-4 fw-semibold">${window.BillUI.escapeHtml(c.name)}</td>
      <td data-label="Phone" class="font-mono" style="color: var(--text-secondary);">${window.BillUI.escapeHtml(c.contact || '-')}</td>
      <td data-label="Email" style="color: var(--text-secondary);">${window.BillUI.escapeHtml(c.email || '-')}</td>
      <td data-label="GSTIN" class="font-mono text-accent">${window.BillUI.escapeHtml(c.gstin || '-')}</td>
      <td data-label="Actions" class="pe-4 text-end">
        <div class="d-flex gap-2 justify-content-end flex-wrap">
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm hist-btn">Ledger</button>
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm edit-btn">Edit</button>
          <button type="button" class="saas-btn saas-btn-danger saas-btn-sm del-btn">Delete</button>
        </div>
      </td>
    `;
    tr.querySelector('.hist-btn').addEventListener('click', () => openCustomerHistory(c.id));
    tr.querySelector('.edit-btn').addEventListener('click', () => editCustomer(c.id));
    tr.querySelector('.del-btn').addEventListener('click', () => deleteCustomer(c.id));
    tbody.appendChild(tr);
  });
}

async function openCustomerHistory(customerId) {
  const modalEl = document.getElementById('customerHistoryModal');
  const titleEl = document.getElementById('custHistTitle');
  const metaEl = document.getElementById('custHistMeta');
  const bodyEl = document.getElementById('custHistBody');
  if (!modalEl || !bodyEl) return;

  bodyEl.innerHTML = '<p class="text-muted-custom text-center py-4 mb-0">Loading customer purchase ledger…</p>';
  if (window.bootstrap) {
    new window.bootstrap.Modal(modalEl).show();
  }

  try {
    const data = await window.BillUI.fetchAPI(`/api/customers/${customerId}/summary`, {
      headers: window.BillUI.makeHeaders(false),
    });
    const cust = data.customer || {};
    if (titleEl) titleEl.textContent = cust.name || 'Customer Ledger';
    if (metaEl) {
      metaEl.textContent = [cust.gstin ? `GSTIN: ${cust.gstin}` : 'Unregistered', cust.contact, cust.email]
        .filter(Boolean)
        .join(' · ');
    }

    const invoices = data.invoices || [];
    const rowsHtml = invoices.length
      ? invoices
          .map(
            (inv) => `
          <tr>
            <td class="font-mono text-accent fw-semibold">${window.BillUI.escapeHtml(inv.invoiceNumber)}</td>
            <td>${window.BillUI.formatDateIN(inv.date)}</td>
            <td><span class="status-tag">${window.BillUI.escapeHtml(inv.paymentMethod)}</span></td>
            <td><span class="status-tag ${inv.paymentStatus === 'Pending' ? 'warning' : 'positive'}">${window.BillUI.escapeHtml(inv.paymentStatus)}</span></td>
            <td class="font-mono text-end fw-semibold">${window.BillUI.formatINR(inv.totalAmount)}</td>
          </tr>`
          )
          .join('')
      : '<tr><td colspan="5" class="text-center text-muted-custom py-4">No invoices recorded for this customer yet.</td></tr>';

    bodyEl.innerHTML = `
      <div class="ledger-metric-strip cols-3 mb-3">
        <div class="ledger-metric-cell">
          <div class="kpi-title mb-1">Total Purchases</div>
          <div class="font-mono fw-semibold text-accent">${window.BillUI.formatINR(data.totalSpent)}</div>
        </div>
        <div class="ledger-metric-cell">
          <div class="kpi-title mb-1">Outstanding Balance</div>
          <div class="font-mono fw-semibold ${data.pendingBalance > 0 ? 'text-danger-soft' : 'text-positive'}">${window.BillUI.formatINR(data.pendingBalance)}</div>
        </div>
        <div class="ledger-metric-cell">
          <div class="kpi-title mb-1">Invoices Issued</div>
          <div class="font-mono fw-semibold">${Number(data.invoiceCount || 0)}</div>
        </div>
      </div>
      <div class="table-responsive">
        <table class="table">
          <thead>
            <tr>
              <th>Invoice #</th>
              <th>Date</th>
              <th>Payment</th>
              <th>Status</th>
              <th class="text-end">Amount</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  } catch (err) {
    bodyEl.innerHTML = `<div class="ledger-alert danger">${window.BillUI.escapeHtml(err.message || 'Failed to load history.')}</div>`;
  }
}

function resetForm() {
  document.getElementById('customerId').value = '';
  document.getElementById('customerForm').reset();
  const btn = document.getElementById('saveCustomerBtn');
  if (btn) btn.textContent = 'Save Customer';
}

function editCustomer(id) {
  const c = customersCache.find((x) => String(x.id) === String(id));
  if (!c) return window.BillUI.showToast('Customer not found.', 'error');
  document.getElementById('customerId').value = c.id;
  document.getElementById('name').value = c.name || '';
  document.getElementById('email').value = c.email || '';
  document.getElementById('contact').value = c.contact || '';
  document.getElementById('address').value = c.address || '';
  document.getElementById('gstin').value = c.gstin || '';
  const btn = document.getElementById('saveCustomerBtn');
  if (btn) btn.textContent = 'Update Customer';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function saveCustomer(e) {
  e.preventDefault();
  const btn = document.getElementById('saveCustomerBtn');
  const id = document.getElementById('customerId').value;
  const payload = {
    name: document.getElementById('name').value.trim(),
    email: document.getElementById('email').value.trim(),
    contact: document.getElementById('contact').value.trim(),
    address: document.getElementById('address').value.trim(),
    gstin: document.getElementById('gstin').value.trim(),
  };

  window.BillUI.setBusy(btn, true, 'Saving…');
  try {
    if (id) {
      await window.BillUI.fetchAPI(`/api/customers/${id}`, {
        method: 'PUT',
        headers: window.BillUI.makeHeaders(true),
        body: JSON.stringify(payload),
      });
      window.BillUI.showToast('Customer updated.', 'success');
    } else {
      await window.BillUI.fetchAPI('/api/customers', {
        method: 'POST',
        headers: window.BillUI.makeHeaders(true),
        body: JSON.stringify(payload),
      });
      window.BillUI.showToast('Customer saved.', 'success');
    }
    resetForm();
    await loadCustomers();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Operation failed.', 'error');
  } finally {
    window.BillUI.setBusy(btn, false);
  }
}

async function deleteCustomer(id) {
  if (!confirm('Delete this customer from the directory?')) return;
  try {
    await window.BillUI.fetchAPI(`/api/customers/${id}`, {
      method: 'DELETE',
      headers: window.BillUI.makeHeaders(true),
    });
    window.BillUI.showToast('Customer deleted.', 'success');
    await loadCustomers();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to delete customer.', 'error');
  }
}

function onSearch(e) {
  const q = e.target.value.trim().toLowerCase();
  if (!q) return renderCustomers(customersCache);
  renderCustomers(
    customersCache.filter(
      (c) =>
        (c.name || '').toLowerCase().includes(q) ||
        (c.email || '').toLowerCase().includes(q) ||
        (c.contact || '').toLowerCase().includes(q) ||
        (c.gstin || '').toLowerCase().includes(q)
    )
  );
}

function exportCSV() {
  if (customersCache.length === 0) return window.BillUI.showToast('No customers to export.', 'error');
  const rows = [['name', 'email', 'contact', 'address', 'gstin']];
  customersCache.forEach((c) => rows.push([c.name, c.email, c.contact, c.address, c.gstin]));
  const csv = rows.map((r) => r.map((cell) => `"${String(cell || '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Customers_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function importCSVFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async (ev) => {
    const text = ev.target.result;
    const lines = text.split(/\r?\n/);
    const headerLine = lines.shift();
    if (!headerLine) return;
    const header = headerLine.split(',').map((h) => h.trim().toLowerCase());
    const customers = [];

    for (const line of lines) {
      if (!line.trim()) continue;
      const cells = line.split(',');
      const payload = {};
      header.forEach((h, i) => {
        payload[h] = cells[i] ? cells[i].trim().replace(/^"|"$/g, '') : '';
      });
      if (payload.name) customers.push(payload);
    }

    try {
      const resp = await window.BillUI.fetchAPI('/api/customers/bulk', {
        method: 'POST',
        headers: window.BillUI.makeHeaders(true),
        body: JSON.stringify({ customers }),
      });
      window.BillUI.showToast(`Imported ${resp.created} customers (${resp.skipped} skipped).`, 'success');
      await loadCustomers();
    } catch (err) {
      window.BillUI.showToast(err.message || 'Bulk customer import failed.', 'error');
    } finally {
      document.getElementById('importCsv').value = '';
    }
  };
  reader.readAsText(file);
}
