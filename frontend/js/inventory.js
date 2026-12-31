// frontend/js/inventory.js
let inventoryProducts = [];
let movementLogs = [];
let activeFilter = 'all';

document.addEventListener('DOMContentLoaded', () => {
  bindInventoryEvents();
  refreshInventory();
});

function bindInventoryEvents() {
  document.querySelectorAll('[data-inv-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-inv-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeFilter = btn.dataset.invFilter || 'all';
      renderInventoryTable();
    });
  });

  document.getElementById('invSearch')?.addEventListener('input', renderInventoryTable);
  document.getElementById('logSearch')?.addEventListener('input', renderAuditLogs);
  document.getElementById('customAdjustForm')?.addEventListener('submit', submitCustomAdjustment);
}

async function refreshInventory() {
  try {
    const [products, logs] = await Promise.all([
      window.BillUI.fetchAPI('/api/products', { headers: window.BillUI.makeHeaders(false) }),
      window.BillUI.fetchAPI('/api/products/logs?limit=120', { headers: window.BillUI.makeHeaders(false) }),
    ]);
    inventoryProducts = products || [];
    movementLogs = logs || [];
    updateInventoryKPIs();
    renderInventoryTable();
    renderAuditLogs();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Unable to load inventory data.', 'error');
  }
}

function updateInventoryKPIs() {
  let valuation = 0;
  let totalUnits = 0;
  let healthy = 0;
  let low = 0;
  let zero = 0;

  inventoryProducts.forEach((p) => {
    const stock = Number(p.stock || 0);
    const price = Number(p.price || 0);
    const threshold = Number(p.lowStockThreshold ?? 10);
    valuation += stock * price;
    totalUnits += stock;

    if (stock === 0) zero++;
    else if (stock <= threshold) low++;
    else healthy++;
  });

  window.BillUI.animateCurrency(document.getElementById('invValuation'), valuation);
  document.getElementById('invUnitCount').textContent = `${totalUnits.toLocaleString('en-IN')} units across ${inventoryProducts.length} SKUs`;
  document.getElementById('invHealthyCount').textContent = String(healthy);
  document.getElementById('invLowCount').textContent = String(low);
  document.getElementById('invZeroCount').textContent = String(zero);

  const track = document.getElementById('invGaugeTrack');
  const summary = document.getElementById('invHealthSummary');
  const totalSkus = Math.max(1, inventoryProducts.length);
  if (track) {
    track.innerHTML = inventoryProducts.length
      ? `
        <div style="width: ${(healthy / totalSkus) * 100}%; background-color: var(--status-positive);" title="Healthy: ${healthy}"></div>
        <div style="width: ${(low / totalSkus) * 100}%; background-color: var(--bronze-soft);" title="Low Stock: ${low}"></div>
        <div style="width: ${(zero / totalSkus) * 100}%; background-color: var(--status-danger);" title="Out of Stock: ${zero}"></div>
      `
      : '';
  }
  if (summary) {
    summary.textContent = inventoryProducts.length
      ? `${healthy} Healthy · ${low} Low · ${zero} Out`
      : 'No SKUs added yet';
  }
}

function renderInventoryTable() {
  const tbody = document.getElementById('inventoryTbody');
  if (!tbody) return;
  const q = (document.getElementById('invSearch')?.value || '').trim().toLowerCase();

  const filtered = inventoryProducts.filter((p) => {
    const stock = Number(p.stock || 0);
    const threshold = Number(p.lowStockThreshold ?? 10);
    if (activeFilter === 'low' && (stock === 0 || stock > threshold)) return false;
    if (activeFilter === 'out' && stock !== 0) return false;
    if (q) {
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  tbody.innerHTML = '';
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="stack-empty">${window.BillUI.emptyStateHtml('No matching inventory records', 'Adjust your filter or add new SKUs from Catalogue.')}</td></tr>`;
    return;
  }

  filtered.forEach((p) => {
    const stock = Number(p.stock || 0);
    const threshold = Number(p.lowStockThreshold ?? 10);
    let badgeClass = 'positive';
    let badgeLabel = `${stock} units`;
    if (stock === 0) {
      badgeClass = 'danger';
      badgeLabel = '0 (Out)';
    } else if (stock <= threshold) {
      badgeClass = 'warning';
      badgeLabel = `${stock} (Low)`;
    }

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td data-label="Product" class="ps-4">
        <div class="fw-semibold">${window.BillUI.escapeHtml(p.name)}</div>
        <div class="font-mono text-dim" style="font-size: 0.75rem;">${window.BillUI.escapeHtml(p.sku)}</div>
      </td>
      <td data-label="Category"><span class="status-tag">${window.BillUI.escapeHtml(p.category || 'General')}</span></td>
      <td data-label="Stock"><span class="status-tag ${badgeClass} font-mono">${badgeLabel}</span></td>
      <td data-label="Alert Level" class="font-mono">${threshold}</td>
      <td data-label="Adjust" class="pe-4 text-end">
        <div class="d-flex gap-1 justify-content-end flex-wrap">
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm quick-add-btn" data-delta="10">+10</button>
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm quick-sub-btn" ${stock <= 0 ? 'disabled' : ''}>-1</button>
          <button type="button" class="saas-btn saas-btn-primary saas-btn-sm custom-adj-btn">Adjust</button>
        </div>
      </td>
    `;

    tr.querySelector('.quick-add-btn').addEventListener('click', (e) => quickAdjust(p.id, 10, 'Quick restock (+10)', e.currentTarget));
    tr.querySelector('.quick-sub-btn').addEventListener('click', (e) => quickAdjust(p.id, -1, 'Shrinkage / manual count', e.currentTarget));
    tr.querySelector('.custom-adj-btn').addEventListener('click', () => openCustomAdjustModal(p));
    tbody.appendChild(tr);
  });
}

async function quickAdjust(id, delta, reason, btn = null) {
  window.BillUI.setBusy(btn, true, '…');
  try {
    await window.BillUI.fetchAPI(`/api/products/${id}/adjust`, {
      method: 'POST',
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify({ delta, reason }),
    });
    window.BillUI.showToast(`Inventory updated (${delta > 0 ? `+${delta}` : delta}).`, 'success');
    await refreshInventory();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Adjustment failed.', 'error');
    window.BillUI.setBusy(btn, false);
  }
}

function openCustomAdjustModal(product) {
  document.getElementById('customAdjustId').value = product.id;
  document.getElementById('customAdjustMeta').textContent = `${product.name} (${product.sku}) · Current balance: ${product.stock}`;
  document.getElementById('customAdjustDelta').value = '';
  document.getElementById('customAdjustReason').value = 'Supplier restock';
  const modalEl = document.getElementById('customAdjustModal');
  if (modalEl && window.bootstrap) {
    new window.bootstrap.Modal(modalEl).show();
  }
}

async function submitCustomAdjustment(e) {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const id = document.getElementById('customAdjustId').value;
  const delta = parseInt(document.getElementById('customAdjustDelta').value, 10);
  const reason = document.getElementById('customAdjustReason').value.trim();

  window.BillUI.setBusy(submitBtn, true, 'Saving…');
  try {
    await window.BillUI.fetchAPI(`/api/products/${id}/adjust`, {
      method: 'POST',
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify({ delta, reason }),
    });
    const modalEl = document.getElementById('customAdjustModal');
    if (modalEl && window.bootstrap) {
      window.bootstrap.Modal.getInstance(modalEl)?.hide();
    }
    window.BillUI.showToast('Adjustment logged.', 'success');
    await refreshInventory();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Adjustment failed.', 'error');
  } finally {
    window.BillUI.setBusy(submitBtn, false);
  }
}

function renderAuditLogs() {
  const list = document.getElementById('auditLogTimeline');
  if (!list) return;
  const q = (document.getElementById('logSearch')?.value || '').trim().toLowerCase();

  const filtered = movementLogs.filter((l) => {
    if (!q) return true;
    return (
      (l.product_name || '').toLowerCase().includes(q) ||
      (l.reason || '').toLowerCase().includes(q) ||
      (l.reference_id || '').toLowerCase().includes(q)
    );
  });

  if (filtered.length === 0) {
    list.innerHTML = `<li>${window.BillUI.emptyStateHtml('No stock movements found', 'Restock adjustments and billed quantities appear here chronologically.')}</li>`;
    return;
  }

  list.innerHTML = filtered
    .map((l) => {
      const delta = Number(l.change_amount || 0);
      const cls = delta > 0 ? 'positive' : 'danger';
      return `
        <li class="timeline-item">
          <span class="timeline-dot ${delta <= 0 ? 'out' : ''}" aria-hidden="true"></span>
          <div class="d-flex justify-content-between align-items-start gap-2">
            <div>
              <div class="fw-semibold" style="font-size: 0.875rem;">${window.BillUI.escapeHtml(l.product_name || '-')}</div>
              <div class="text-muted-custom" style="font-size: 0.78rem;">${window.BillUI.escapeHtml(l.reason || '-')}</div>
            </div>
            <div class="text-end flex-shrink-0">
              <span class="status-tag ${cls} font-mono">${delta > 0 ? `+${delta}` : delta}</span>
              <div class="font-mono text-dim mt-1" style="font-size: 0.72rem;">Bal: ${Number(l.balance_after || 0)}</div>
            </div>
          </div>
          <div class="d-flex justify-content-between align-items-center mt-1 font-mono text-dim" style="font-size: 0.72rem;">
            <span>${window.BillUI.escapeHtml(l.reference_id || '-')}</span>
            <span>${window.BillUI.formatDateIN(l.created_at)}</span>
          </div>
        </li>`;
    })
    .join('');
}
