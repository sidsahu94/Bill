// frontend/js/gst-reports.js
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('applyGstFilterBtn')?.addEventListener('click', loadGstReport);
  document.getElementById('resetGstFilterBtn')?.addEventListener('click', () => {
    document.getElementById('gstFromDate').value = '';
    document.getElementById('gstToDate').value = '';
    document.getElementById('gstRegimeFilter').value = 'ALL';
    loadGstReport();
  });
  document.getElementById('exportGstCsvBtn')?.addEventListener('click', exportGstCsv);
  document.getElementById('printGstSummaryBtn')?.addEventListener('click', () => window.print());

  loadGstReport();
});

function buildGstQueryParams() {
  const params = new URLSearchParams();
  const from = document.getElementById('gstFromDate')?.value || '';
  const to = document.getElementById('gstToDate')?.value || '';
  const taxType = document.getElementById('gstRegimeFilter')?.value || 'ALL';
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (taxType) params.set('taxType', taxType);
  return params.toString();
}

async function loadGstReport() {
  const applyBtn = document.getElementById('applyGstFilterBtn');
  window.BillUI.setBusy(applyBtn, true, 'Loading…');
  try {
    const query = buildGstQueryParams();
    const report = await window.BillUI.fetchAPI(`/api/analytics/gst-report?${query}`, {
      headers: window.BillUI.makeHeaders(false),
    });
    renderSummary(report.summary || {});
    renderSlabs(report.slabs || []);
    renderHsnSummary(report.hsnSummary || []);
    renderRegister(report.invoices || []);
  } catch (err) {
    window.BillUI.showToast(err.message || 'Unable to load GST report.', 'error');
  } finally {
    window.BillUI.setBusy(applyBtn, false);
  }
}

function renderSummary(s) {
  window.BillUI.animateCurrency(document.getElementById('gstTotalTax'), s.totalTax);
  window.BillUI.animateCurrency(document.getElementById('gstTaxableVal'), s.taxableValue);
  window.BillUI.animateCurrency(document.getElementById('gstCgstSgst'), (s.totalCgst || 0) + (s.totalSgst || 0));
  document.getElementById('gstCgstSplit').textContent = `${window.BillUI.formatINR(s.totalCgst)} + ${window.BillUI.formatINR(s.totalSgst)}`;
  window.BillUI.animateCurrency(document.getElementById('gstIgstVal'), s.totalIgst);
  document.getElementById('gstInvCount').textContent = `${Number(s.totalInvoices || 0)} invoices audited`;
  document.getElementById('gstRegimeCounts').textContent = `B2B: ${Number(s.b2bCount || 0)} · B2C: ${Number(s.b2cCount || 0)}`;
}

function renderSlabs(slabs) {
  const tbody = document.getElementById('slabTbody');
  if (!tbody) return;
  if (!slabs.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="stack-empty">${window.BillUI.emptyStateHtml('No GST activity', 'No invoices match the selected date range.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = slabs
    .map(
      (r) => `
      <tr>
        <td data-label="GST Rate" class="ps-3 font-mono fw-semibold text-accent">${Number(r.rate)}%</td>
        <td data-label="Taxable" class="font-mono text-end">${window.BillUI.formatINR(r.taxable)}</td>
        <td data-label="CGST" class="font-mono text-end">${window.BillUI.formatINR(r.cgst)}</td>
        <td data-label="SGST" class="font-mono text-end">${window.BillUI.formatINR(r.sgst)}</td>
        <td data-label="IGST" class="font-mono text-end">${window.BillUI.formatINR(r.igst)}</td>
        <td data-label="Gross" class="font-mono text-end pe-3 fw-semibold">${window.BillUI.formatINR(r.gross)}</td>
      </tr>`
    )
    .join('');
}

function renderHsnSummary(list) {
  const tbody = document.getElementById('hsnTbody');
  if (!tbody) return;
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="stack-empty">${window.BillUI.emptyStateHtml('No HSN / SAC entries', 'Add HSN codes to products to inspect SAC breakdown.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = list
    .map(
      (h) => `
      <tr>
        <td data-label="HSN / SAC" class="ps-3">
          <div class="font-mono fw-semibold">${window.BillUI.escapeHtml(h.hsn)}</div>
          <div class="text-dim" style="font-size: 0.75rem;">${window.BillUI.escapeHtml(h.description || '')}</div>
        </td>
        <td data-label="Qty" class="font-mono text-center">${Number(h.qty || 0)}</td>
        <td data-label="Taxable" class="font-mono text-end">${window.BillUI.formatINR(h.taxable)}</td>
        <td data-label="Tax" class="font-mono text-end">${window.BillUI.formatINR(h.taxAmount)}</td>
        <td data-label="Total" class="font-mono text-end pe-3 fw-semibold">${window.BillUI.formatINR(h.totalValue)}</td>
      </tr>`
    )
    .join('');
}

function renderRegister(invoices) {
  const tbody = document.getElementById('gstRegisterTbody');
  if (!tbody) return;
  if (!invoices.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="stack-empty">${window.BillUI.emptyStateHtml('No GST invoices found', 'Try clearing the date filter or tax regime.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = invoices
    .map(
      (inv) => `
      <tr>
        <td data-label="Invoice #" class="ps-4 font-mono text-accent fw-semibold">${window.BillUI.escapeHtml(inv.invoiceNumber)}</td>
        <td data-label="Customer">
          <div class="fw-medium">${window.BillUI.escapeHtml(inv.customerName)}</div>
          <div class="font-mono text-dim" style="font-size: 0.75rem;">${window.BillUI.escapeHtml(inv.customerGstin || 'Unregistered B2C')}</div>
        </td>
        <td data-label="Date" class="text-nowrap">${window.BillUI.formatDateIN(inv.date)}</td>
        <td data-label="Regime"><span class="status-tag ${inv.taxType === 'IGST' ? 'bronze' : 'positive'}">${inv.taxType === 'IGST' ? 'IGST' : 'CGST+SGST'}</span></td>
        <td data-label="Taxable" class="font-mono text-end">${window.BillUI.formatINR(inv.taxable)}</td>
        <td data-label="Tax" class="font-mono text-end text-bronze">${window.BillUI.formatINR(inv.totalTax)}</td>
        <td data-label="Invoice Total" class="font-mono text-end pe-4 fw-semibold">${window.BillUI.formatINR(inv.totalAmount)}</td>
      </tr>`
    )
    .join('');
}

async function exportGstCsv() {
  const btn = document.getElementById('exportGstCsvBtn');
  window.BillUI.setBusy(btn, true, 'Exporting…');
  try {
    const query = buildGstQueryParams();
    const res = await fetch(`/api/analytics/gst-export?${query}`, {
      headers: window.BillUI.makeHeaders(false),
    });
    if (res.status === 401) return window.location.replace('/pages/login.html?expired=true');
    if (!res.ok) throw new Error('Failed to export GST register.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GST_Register_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    window.BillUI.showToast('GSTR register CSV downloaded.', 'success');
  } catch (err) {
    window.BillUI.showToast(err.message || 'CSV export failed.', 'error');
  } finally {
    window.BillUI.setBusy(btn, false);
  }
}
