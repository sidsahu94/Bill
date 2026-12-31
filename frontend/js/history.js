// frontend/js/history.js
let currentPage = 1;
const limit = 50;
let hasMoreData = false;
let currentFilters = { search: '', date: '', payment: '', status: '' };
let billsCache = [];
let activeDetailBill = null;

document.addEventListener('DOMContentLoaded', () => {
  setupFilterListeners();
  setupLoadMoreButton();
  setupModalActions();
  fetchLedgerData(true);
});

function setupFilterListeners() {
  let debounceTimer;
  const triggerFilter = () => {
    currentPage = 1;
    currentFilters = {
      search: document.getElementById('searchInvoice').value.trim(),
      date: document.getElementById('filterDate').value,
      payment: document.getElementById('filterPayment').value,
      status: document.getElementById('filterStatus')?.value || '',
    };
    fetchLedgerData(true);
  };

  document.getElementById('searchInvoice')?.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(triggerFilter, 350);
  });

  document.getElementById('filterDate')?.addEventListener('change', triggerFilter);
  document.getElementById('filterPayment')?.addEventListener('change', triggerFilter);
  document.getElementById('filterStatus')?.addEventListener('change', triggerFilter);
}

function setupModalActions() {
  document.getElementById('modalDownloadPdfBtn')?.addEventListener('click', () => {
    if (activeDetailBill && typeof window.generateProfessionalPDF === 'function') {
      window.generateProfessionalPDF(activeDetailBill, 'download');
    }
  });
  document.getElementById('modalPrintPdfBtn')?.addEventListener('click', () => {
    if (activeDetailBill && typeof window.generateProfessionalPDF === 'function') {
      window.generateProfessionalPDF(activeDetailBill, 'print');
    }
  });
  document.getElementById('modalMarkPaidBtn')?.addEventListener('click', async () => {
    if (!activeDetailBill) return;
    await toggleBillPaidStatus(activeDetailBill.id, 'Paid');
    const modalEl = document.getElementById('invoiceDetailModal');
    if (modalEl && window.bootstrap) {
      window.bootstrap.Modal.getInstance(modalEl)?.hide();
    }
  });
}

function setupLoadMoreButton() {
  const container = document.querySelector('#ledgerTableCard');
  if (!container) return;
  const footer = document.createElement('div');
  footer.id = 'loadMoreContainer';
  footer.className = 'p-3 text-center';
  footer.style.borderTop = '1px solid var(--border-subtle)';
  footer.style.display = 'none';
  footer.innerHTML =
    '<button type="button" id="loadMoreBtn" class="saas-btn saas-btn-secondary saas-btn-sm px-4">Load Older Invoices</button>';
  container.appendChild(footer);

  document.getElementById('loadMoreBtn').addEventListener('click', () => {
    currentPage++;
    fetchLedgerData(false);
  });
}

function renderLedgerSkeleton(tbody) {
  tbody.innerHTML = Array.from({ length: 5 })
    .map(
      () => `
    <tr>
      <td class="ps-4"><span class="skeleton-block" style="width: 130px;"></span></td>
      <td><span class="skeleton-block" style="width: 130px;"></span></td>
      <td><span class="skeleton-block" style="width: 84px;"></span></td>
      <td><span class="skeleton-block" style="width: 56px;"></span></td>
      <td><span class="skeleton-block" style="width: 56px;"></span></td>
      <td><span class="skeleton-block" style="width: 85px;"></span></td>
      <td class="pe-4 text-end"><span class="skeleton-block ms-auto" style="width: 130px;"></span></td>
    </tr>`
    )
    .join('');
}

async function fetchLedgerData(resetTable = false) {
  const tbody = document.querySelector('#billsTable tbody');
  const loadMoreContainer = document.getElementById('loadMoreContainer');
  const loadMoreBtn = document.getElementById('loadMoreBtn');
  if (!tbody) return;

  if (resetTable) {
    renderLedgerSkeleton(tbody);
    billsCache = [];
  } else if (loadMoreBtn) {
    loadMoreBtn.disabled = true;
    loadMoreBtn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Loading…</span>';
  }

  try {
    const params = new URLSearchParams({
      page: currentPage,
      limit,
      search: currentFilters.search,
      date: currentFilters.date,
      payment: currentFilters.payment,
      status: currentFilters.status,
    });

    const responseData = await window.BillUI.fetchAPI(`/api/billing?${params.toString()}`, {
      headers: window.BillUI.makeHeaders(false),
    });

    const bills = responseData.data || [];
    hasMoreData = Boolean(responseData.pagination?.hasMore);

    if (resetTable) {
      billsCache = bills;
      tbody.innerHTML = '';
    } else {
      billsCache = [...billsCache, ...bills];
    }

    if (billsCache.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="stack-empty text-center text-muted-custom py-5">No invoices found matching your filters.</td></tr>';
      if (loadMoreContainer) loadMoreContainer.style.display = 'none';
      return;
    }

    renderTableRows(bills, tbody);

    if (loadMoreContainer && loadMoreBtn) {
      loadMoreContainer.style.display = hasMoreData ? 'block' : 'none';
      loadMoreBtn.disabled = false;
      loadMoreBtn.textContent = 'Load Older Invoices';
    }
  } catch (err) {
    console.error('loadBills error', err);
    if (resetTable) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="text-center text-danger-soft py-5">Failed to load invoice ledger.</td></tr>';
    }
  }
}

function renderTableRows(data, tbody) {
  data.forEach((bill) => {
    const tr = document.createElement('tr');
    const customerName = bill.customer?.name || 'Standard walk-in';
    const totalStr = window.BillUI.formatINR(bill.totalAmount || 0);
    const dateStr = window.BillUI.formatDateIN(bill.date);
    const status = bill.paymentStatus || 'Paid';
    const statusClass = status === 'Pending' ? 'warning' : 'positive';

    tr.innerHTML = `
      <td data-label="Invoice #" class="ps-4 font-mono text-accent fw-medium text-nowrap">${window.BillUI.escapeHtml(bill.invoiceNumber)}</td>
      <td data-label="Customer" class="fw-medium">${window.BillUI.escapeHtml(customerName)}</td>
      <td data-label="Date" class="text-nowrap" style="color: var(--text-secondary);">${dateStr}</td>
      <td data-label="Payment"><span class="status-tag">${window.BillUI.escapeHtml(bill.paymentMethod || 'Cash')}</span></td>
      <td data-label="Status"><span class="status-tag ${statusClass}">${window.BillUI.escapeHtml(status)}</span></td>
      <td data-label="Total" class="font-mono text-positive fw-semibold text-nowrap">${totalStr}</td>
      <td data-label="Actions" class="pe-4 text-end">
        <div class="d-flex gap-2 justify-content-end flex-wrap">
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm detailBtn">View</button>
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm viewBtn">PDF</button>
          <button type="button" class="saas-btn saas-btn-danger saas-btn-sm deleteBtn">Void</button>
        </div>
      </td>
    `;
    tbody.appendChild(tr);

    tr.querySelector('.detailBtn').addEventListener('click', () => openInvoiceDetail(bill));
    tr.querySelector('.viewBtn').addEventListener('click', () => {
      if (typeof window.generateProfessionalPDF === 'function') {
        window.generateProfessionalPDF(bill, 'print');
      } else {
        window.BillUI.showToast('PDF engine unavailable.', 'error');
      }
    });
    tr.querySelector('.deleteBtn').addEventListener('click', () => deleteBill(bill.id, bill.invoiceNumber, tr));
  });
}

function openInvoiceDetail(bill) {
  activeDetailBill = bill;
  const titleEl = document.getElementById('invoiceDetailTitle');
  const metaEl = document.getElementById('invoiceDetailMeta');
  const bodyEl = document.getElementById('invoiceDetailBody');
  const markPaidBtn = document.getElementById('modalMarkPaidBtn');

  if (titleEl) titleEl.textContent = bill.invoiceNumber;
  if (metaEl) {
    const custName = bill.customer?.name || 'Standard walk-in';
    const taxLabel = bill.taxType === 'IGST' ? 'IGST' : 'CGST + SGST';
    metaEl.textContent = `${custName} | ${window.BillUI.formatDateIN(bill.date)} | ${bill.paymentMethod} (${bill.paymentStatus || 'Paid'}) | ${taxLabel}`;
  }

  if (markPaidBtn) {
    if ((bill.paymentStatus || 'Paid') === 'Pending') markPaidBtn.classList.remove('d-none');
    else markPaidBtn.classList.add('d-none');
  }

  if (bodyEl) {
    const items = Array.isArray(bill.items) ? bill.items : [];
    const rowsHtml = items
      .map((item) => {
        const sub = Number(item.price || 0) * Number(item.qty || 0);
        const tax = sub * (Number(item.gst || 0) / 100);
        return `
          <tr>
            <td>${window.BillUI.escapeHtml(item.name || item.sku || 'Item')}</td>
            <td class="font-mono">${window.BillUI.escapeHtml(item.hsn || '-')}</td>
            <td class="font-mono text-end">${window.BillUI.formatINR(item.price)}</td>
            <td class="font-mono text-center">${Number(item.qty || 0)}</td>
            <td class="font-mono text-end">${Number(item.gst || 0)}%</td>
            <td class="font-mono text-end">${window.BillUI.formatINR(sub + tax)}</td>
          </tr>`;
      })
      .join('');

    bodyEl.innerHTML = `
      <div class="table-responsive mb-3">
        <table class="table">
          <thead>
            <tr>
              <th>Item</th>
              <th>HSN</th>
              <th class="text-end">Price</th>
              <th class="text-center">Qty</th>
              <th class="text-end">GST</th>
              <th class="text-end">Line Total</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${bill.notes ? `<div class="ledger-callout mb-3"><strong>Notes:</strong> ${window.BillUI.escapeHtml(bill.notes)}</div>` : ''}
      <div class="d-flex justify-content-end gap-4 font-mono" style="font-size: 0.875rem;">
        <span>Discount: ${bill.discountType === 'percentage' ? `${bill.discount}%` : window.BillUI.formatINR(bill.discount)}</span>
        <span class="text-positive fw-semibold">Grand Total: ${window.BillUI.formatINR(bill.totalAmount)}</span>
      </div>
    `;
  }

  const modalEl = document.getElementById('invoiceDetailModal');
  if (modalEl && window.bootstrap) {
    new window.bootstrap.Modal(modalEl).show();
  }
}

async function toggleBillPaidStatus(id, paymentStatus) {
  try {
    await window.BillUI.fetchAPI(`/api/billing/${id}/status`, {
      method: 'PATCH',
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify({ paymentStatus }),
    });
    window.BillUI.showToast(`Invoice marked as ${paymentStatus}.`, 'success');
    await fetchLedgerData(true);
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to update status.', 'error');
  }
}

async function deleteBill(id, invNum, trElement) {
  if (!confirm(`Void invoice ${invNum}? Stock quantities will be restored.`)) return;

  const btn = trElement.querySelector('.deleteBtn');
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Voiding…';

  try {
    await window.BillUI.fetchAPI(`/api/billing/${id}`, {
      method: 'DELETE',
      headers: window.BillUI.makeHeaders(true),
    });

    window.BillUI.showToast(`Invoice ${invNum} voided.`, 'success');
    trElement.remove();
    billsCache = billsCache.filter((b) => String(b.id) !== String(id));
    if (document.querySelectorAll('#billsTable tbody tr').length === 0) {
      fetchLedgerData(true);
    }
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to void invoice.', 'error');
    btn.disabled = false;
    btn.textContent = originalText;
  }
}
