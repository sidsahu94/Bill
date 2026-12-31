// frontend/js/billing.js
const DRAFT_KEY = 'smart_billing_draft_v1';
let productsCache = [];
let customersCache = [];
let businessCache = {
  name: 'Smart Billing Business',
  gstin: '',
  address: '',
  invoiceTemplate: 'classic',
  invoiceFooter: '',
};
let invoiceItems = [];
let currentInvoiceNumber = '';
let currentIdempotencyKey = '';
let lastSavedBill = null;
let posCategoryFilter = 'all';
let lastChangedProductId = null;

document.addEventListener('DOMContentLoaded', async () => {
  renderSkeleton();
  await Promise.all([loadProducts(), loadCustomers(), loadBusinessSettings()]);
  generateInvoiceIdentifiers();
  restoreDraftOrDefault();
  bindEvents();
  renderCatalogGrid();
  renderInvoiceTable();
});

function renderSkeleton() {
  const tbody = document.getElementById('invoiceTbody');
  if (!tbody) return;
  tbody.innerHTML = `
    <tr>
      <td><span class="skeleton-block" style="height: 34px;"></span></td>
      <td><span class="skeleton-block" style="height: 20px; width: 64px;"></span></td>
      <td><span class="skeleton-block" style="height: 32px; width: 60px;"></span></td>
      <td><span class="skeleton-block" style="height: 32px; width: 92px;"></span></td>
      <td><span class="skeleton-block" style="height: 20px; width: 72px;"></span></td>
      <td><span class="skeleton-block" style="height: 30px; width: 52px;"></span></td>
    </tr>
  `;
}

async function loadProducts() {
  try {
    productsCache = await window.BillUI.fetchAPI('/api/products', {
      headers: window.BillUI.makeHeaders(false),
    });
    renderPosCategoryPills();
    renderCatalogGrid();
  } catch (err) {
    console.error(err);
    productsCache = [];
  }
}

async function loadCustomers() {
  try {
    customersCache = await window.BillUI.fetchAPI('/api/customers', {
      headers: window.BillUI.makeHeaders(false),
    });
    populateCustomerSelect();
  } catch (err) {
    console.error(err);
    customersCache = [];
  }
}

async function loadBusinessSettings() {
  try {
    const s = await window.BillUI.fetchAPI('/api/settings', {
      headers: window.BillUI.makeHeaders(false),
    });
    if (s) {
      businessCache = {
        name: s.name || 'Smart Billing Workspace',
        gstin: s.gstin || '',
        address: s.address || '',
        invoiceTemplate: s.invoiceTemplate || 'classic',
        invoiceFooter: s.invoiceFooter || '',
      };
      const tmplSel = document.getElementById('previewTemplateSelect');
      if (tmplSel && businessCache.invoiceTemplate) tmplSel.value = businessCache.invoiceTemplate;
    }
  } catch {
    // Non-blocking fallback
  }
}

function populateCustomerSelect(selectedId = '') {
  const select = document.getElementById('customerSelect');
  if (!select) return;
  const keepVal = selectedId || select.value;
  select.innerHTML = '<option value="">Standard walk-in customer</option>';
  customersCache.forEach((c) => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.name}${c.contact || c.email ? ` (${c.contact || c.email})` : ''}`;
    if (String(c.id) === String(keepVal)) opt.selected = true;
    select.appendChild(opt);
  });
  syncCustomerMeta();
}

function syncCustomerMeta() {
  const select = document.getElementById('customerSelect');
  if (!select) return;
  const selected = customersCache.find((c) => String(c.id) === String(select.value));
  const gstInput = document.getElementById('customerGST');
  const addrInput = document.getElementById('customerAddress');
  if (gstInput) gstInput.value = selected?.gstin || '';
  if (addrInput) addrInput.value = selected?.address || '';
}

function renderPosCategoryPills() {
  const container = document.getElementById('posCategoryPills');
  if (!container) return;
  const cats = Array.from(new Set(productsCache.map((p) => p.category || 'General'))).sort();
  container.innerHTML = '<button type="button" class="filter-pill active" data-pos-cat="all">All</button>';
  cats.forEach((c) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter-pill${posCategoryFilter === c ? ' active' : ''}`;
    btn.dataset.posCat = c;
    btn.textContent = c;
    container.appendChild(btn);
  });
  if (posCategoryFilter !== 'all' && !cats.includes(posCategoryFilter)) posCategoryFilter = 'all';

  container.querySelectorAll('[data-pos-cat]').forEach((btn) => {
    btn.addEventListener('click', () => {
      container.querySelectorAll('[data-pos-cat]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      posCategoryFilter = btn.dataset.posCat || 'all';
      renderCatalogGrid();
    });
  });
}

function catalogThumbHtml(p) {
  const src = String(p.imageUrl || '').trim();
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src) || /^\/icons\/[A-Za-z0-9._-]+$/.test(src)) {
    return `<img src="${src}" alt="" class="product-thumb" style="width: 32px; height: 32px;" loading="lazy">`;
  }
  const letters = String(p.name || 'PR')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase() || 'PR';
  return `<span class="product-thumb-fallback" style="width: 32px; height: 32px; font-size: 0.66rem;" aria-hidden="true">${window.BillUI.escapeHtml(letters)}</span>`;
}

function renderCatalogGrid() {
  const grid = document.getElementById('catalogGrid');
  if (!grid) return;

  const q = (document.getElementById('catalogSearch')?.value || '').trim().toLowerCase();
  const filtered = productsCache.filter((p) => {
    if (posCategoryFilter !== 'all' && (p.category || 'General') !== posCategoryFilter) return false;
    if (!q) return true;
    return (
      (p.name || '').toLowerCase().includes(q) ||
      (p.sku || '').toLowerCase().includes(q) ||
      (p.hsn || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q)
    );
  });

  grid.innerHTML = '';
  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column: 1 / -1;">${window.BillUI.emptyStateHtml('No matching products found', 'Try scanning another barcode or adjusting the category pill.')}</div>`;
    return;
  }

  filtered.forEach((p) => {
    const inCartQty = invoiceItems
      .filter((i) => String(i.productId) === String(p.id))
      .reduce((acc, i) => acc + Number(i.qty || 0), 0);
    const outOfStock = Number(p.stock || 0) <= 0;
    const stockLow = !outOfStock && Number(p.stock) <= Number(p.lowStockThreshold ?? 10);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'catalog-item-btn';
    btn.disabled = outOfStock;
    btn.innerHTML = `
      <div class="d-flex justify-content-between align-items-start gap-2 w-100">
        <div class="d-flex align-items-center gap-2" style="min-width: 0;">
          ${catalogThumbHtml(p)}
          <span class="fw-semibold" style="font-size: 0.84rem; line-height: 1.25;">${window.BillUI.escapeHtml(p.name)}</span>
        </div>
        ${inCartQty > 0 ? `<span class="status-tag positive font-mono">x${inCartQty}</span>` : ''}
      </div>
      <div class="d-flex justify-content-between align-items-center w-100" style="font-size: 0.75rem;">
        <span class="font-mono text-dim">${window.BillUI.escapeHtml(p.sku)}</span>
        <span class="status-tag ${outOfStock ? 'danger' : stockLow ? 'warning' : 'positive'} font-mono">${p.stock} left</span>
      </div>
      <div class="d-flex justify-content-between align-items-baseline w-100 pt-1" style="border-top: 1px solid var(--border-subtle);">
        <span class="font-mono fw-semibold text-accent">${window.BillUI.formatINR(p.price)}</span>
        <span class="font-mono text-bronze" style="font-size: 0.72rem;">GST ${Number(p.gst || 0)}%</span>
      </div>
    `;
    btn.addEventListener('click', () => addCatalogProduct(p));
    grid.appendChild(btn);
  });
}

function addCatalogProduct(product) {
  if (!product || Number(product.stock || 0) <= 0) {
    window.BillUI.showToast('Product is out of stock.', 'error');
    return;
  }
  const existingIdx = invoiceItems.findIndex((i) => String(i.productId) === String(product.id));
  if (existingIdx >= 0) {
    const nextQty = Number(invoiceItems[existingIdx].qty || 0) + 1;
    if (nextQty > Number(product.stock)) {
      window.BillUI.showToast(`Only ${product.stock} units of ${product.name} available.`, 'error');
      return;
    }
    invoiceItems[existingIdx].qty = nextQty;
  } else {
    const blankIdx = invoiceItems.findIndex((i) => !i.productId);
    const entry = {
      productId: product.id,
      name: product.name,
      sku: product.sku || '',
      hsn: product.hsn || '',
      price: Number(product.price),
      stock: Number(product.stock),
      gst: Number(product.gst),
      qty: 1,
    };
    if (blankIdx >= 0) invoiceItems[blankIdx] = entry;
    else invoiceItems.push(entry);
  }
  lastChangedProductId = product.id;
  renderInvoiceTable();
  pulseTotalDisplay();
}

function pulseTotalDisplay() {
  const el = document.getElementById('totalAmountDisplay');
  if (!el) return;
  el.classList.add('value-updated');
  setTimeout(() => el.classList.remove('value-updated'), 260);
}

function bindEvents() {
  document.getElementById('customerSelect')?.addEventListener('change', () => {
    syncCustomerMeta();
    saveDraft();
    renderLivePreview();
  });

  const catSearch = document.getElementById('catalogSearch');
  catSearch?.addEventListener('input', renderCatalogGrid);
  catSearch?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = catSearch.value.trim().toLowerCase();
      if (!q) return;
      const exactMatch = productsCache.find((p) => (p.sku || '').toLowerCase() === q);
      if (exactMatch) {
        addCatalogProduct(exactMatch);
        catSearch.value = '';
        renderCatalogGrid();
        window.BillUI.showToast(`Added ${exactMatch.name} (${exactMatch.sku}).`, 'success');
      }
    }
  });

  document.getElementById('addProductBtn')?.addEventListener('click', addProduct);
  document.getElementById('clearDraftBtn')?.addEventListener('click', () => {
    invoiceItems = [];
    localStorage.removeItem(DRAFT_KEY);
    addProduct();
  });
  document.getElementById('discount')?.addEventListener('input', () => {
    renderInvoiceTable();
  });
  document.getElementById('discountType')?.addEventListener('change', renderInvoiceTable);
  document.getElementById('taxType')?.addEventListener('change', renderInvoiceTable);
  document.getElementById('paymentMethod')?.addEventListener('change', saveDraft);
  document.getElementById('invoiceNotes')?.addEventListener('input', () => {
    saveDraft();
    renderLivePreview();
  });
  document.getElementById('saveInvoiceBtn')?.addEventListener('click', saveInvoice);

  document.getElementById('togglePreviewBtn')?.addEventListener('click', (e) => {
    const sec = document.getElementById('livePreviewSection');
    if (!sec) return;
    sec.classList.toggle('d-none');
    const isOpen = !sec.classList.contains('d-none');
    e.currentTarget.setAttribute('aria-pressed', String(isOpen));
    e.currentTarget.classList.toggle('active', isOpen);
    if (isOpen) {
      renderLivePreview();
      sec.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  });

  document.getElementById('printInvoiceBtn')?.addEventListener('click', async () => {
    const validItems = invoiceItems.filter((i) => i.productId);
    if (validItems.length === 0) {
      return window.BillUI.showToast('Add at least one product before generating a PDF.', 'error');
    }
    const data = getCompiledInvoiceData();
    if (typeof window.generateProfessionalPDF === 'function') {
      await window.generateProfessionalPDF(data, 'print');
    } else {
      window.BillUI.showToast('PDF generator is unavailable.', 'error');
    }
  });

  document.getElementById('previewTemplateSelect')?.addEventListener('change', (e) => {
    businessCache.invoiceTemplate = e.target.value || 'classic';
    renderLivePreview();
  });

  document.getElementById('previewPrintWindowBtn')?.addEventListener('click', () => {
    document.getElementById('printInvoiceBtn')?.click();
  });

  document.getElementById('printLastSavedBtn')?.addEventListener('click', () => {
    if (lastSavedBill && typeof window.generateProfessionalPDF === 'function') {
      window.generateProfessionalPDF(lastSavedBill, 'print');
    }
  });
  document.getElementById('downloadLastSavedBtn')?.addEventListener('click', () => {
    if (lastSavedBill && typeof window.generateProfessionalPDF === 'function') {
      window.generateProfessionalPDF(lastSavedBill, 'download');
    }
  });

  document.getElementById('quickAddCustomerBtn')?.addEventListener('click', () => {
    const modalEl = document.getElementById('quickCustomerModal');
    if (modalEl && window.bootstrap) {
      new window.bootstrap.Modal(modalEl).show();
    }
  });

  document.getElementById('quickCustomerForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    const payload = {
      name: document.getElementById('qcName').value.trim(),
      contact: document.getElementById('qcContact').value.trim(),
      gstin: document.getElementById('qcGstin').value.trim(),
      address: document.getElementById('qcAddress').value.trim(),
    };
    window.BillUI.setBusy(submitBtn, true, 'Saving…');
    try {
      const resp = await window.BillUI.fetchAPI('/api/customers', {
        method: 'POST',
        headers: window.BillUI.makeHeaders(true),
        body: JSON.stringify(payload),
      });
      await loadCustomers();
      populateCustomerSelect(resp.customer?.id);
      document.getElementById('quickCustomerForm').reset();
      const modalEl = document.getElementById('quickCustomerModal');
      if (modalEl && window.bootstrap) {
        window.bootstrap.Modal.getInstance(modalEl)?.hide();
      }
      window.BillUI.showToast('Customer added and selected.', 'success');
      renderLivePreview();
    } catch (err) {
      window.BillUI.showToast(err.message || 'Could not add customer.', 'error');
    } finally {
      window.BillUI.setBusy(submitBtn, false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.altKey && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      addProduct();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      document.getElementById('catalogSearch')?.focus();
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      saveInvoice();
    }
  });
}

function generateInvoiceIdentifiers() {
  const timestamp = Date.now().toString().slice(-6);
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  currentInvoiceNumber = `INV-${dateStr}-${timestamp}`;
  currentIdempotencyKey =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${currentInvoiceNumber}-${Math.random().toString(36).slice(2, 10)}`;
  const display = document.getElementById('invoiceNumberDisplay');
  if (display) display.textContent = currentInvoiceNumber;
}

function saveDraft() {
  try {
    const draft = {
      customerId: document.getElementById('customerSelect')?.value || '',
      taxType: document.getElementById('taxType')?.value || 'CGST_SGST',
      discount: document.getElementById('discount')?.value || '',
      discountType: document.getElementById('discountType')?.value || 'flat',
      paymentMethod: document.getElementById('paymentMethod')?.value || 'UPI',
      notes: document.getElementById('invoiceNotes')?.value || '',
      items: invoiceItems.filter((i) => i.productId),
    };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore quota errors
  }
}

function restoreDraftOrDefault() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const draft = JSON.parse(raw);
      if (Array.isArray(draft.items) && draft.items.length > 0) {
        invoiceItems = draft.items
          .map((item) => {
            const liveProd = productsCache.find((p) => String(p.id) === String(item.productId));
            if (!liveProd || liveProd.stock <= 0) return null;
            return {
              productId: liveProd.id,
              name: liveProd.name,
              sku: liveProd.sku || '',
              hsn: liveProd.hsn || '',
              price: Number(liveProd.price),
              stock: Number(liveProd.stock),
              gst: Number.isFinite(Number(item.gst)) ? Number(item.gst) : Number(liveProd.gst),
              qty: Math.min(Math.max(1, Number(item.qty) || 1), Number(liveProd.stock)),
            };
          })
          .filter(Boolean);
        if (draft.customerId) {
          const sel = document.getElementById('customerSelect');
          if (sel) sel.value = draft.customerId;
          syncCustomerMeta();
        }
        if (draft.taxType && document.getElementById('taxType')) document.getElementById('taxType').value = draft.taxType;
        if (draft.discount && document.getElementById('discount')) document.getElementById('discount').value = draft.discount;
        if (draft.discountType && document.getElementById('discountType')) document.getElementById('discountType').value = draft.discountType;
        if (draft.paymentMethod && document.getElementById('paymentMethod')) document.getElementById('paymentMethod').value = draft.paymentMethod;
        if (draft.notes && document.getElementById('invoiceNotes')) document.getElementById('invoiceNotes').value = draft.notes;
      }
    }
  } catch {
    invoiceItems = [];
  }
  if (invoiceItems.length === 0) {
    invoiceItems = [{ productId: '', name: '', sku: '', hsn: '', price: 0, stock: 0, gst: 0, qty: 1 }];
  }
}

function addProduct() {
  invoiceItems.push({ productId: '', name: '', sku: '', hsn: '', price: 0, stock: 0, gst: 0, qty: 1 });
  renderInvoiceTable();
}

function renderInvoiceTable() {
  const tbody = document.getElementById('invoiceTbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  let taxableSum = 0;
  let gstSum = 0;

  invoiceItems.forEach((item, idx) => {
    const tr = document.createElement('tr');
    if (lastChangedProductId && String(item.productId) === String(lastChangedProductId)) {
      tr.className = 'cart-row-highlight';
    }

    const productSelect = document.createElement('select');
    productSelect.className = 'form-select form-select-sm';
    productSelect.setAttribute('aria-label', `Select product for row ${idx + 1}`);
    productSelect.innerHTML = '<option value="">Select a product…</option>';

    productsCache.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.name} (Stock: ${p.stock})`;
      if (String(p.id) === String(item.productId)) opt.selected = true;
      if (p.stock <= 0 && String(p.id) !== String(item.productId)) opt.disabled = true;
      productSelect.appendChild(opt);
    });

    productSelect.addEventListener('change', (e) => {
      const selected = productsCache.find((p) => String(p.id) === String(e.target.value));
      if (selected) {
        invoiceItems[idx] = {
          productId: selected.id,
          name: selected.name,
          sku: selected.sku || '',
          hsn: selected.hsn || '',
          price: Number(selected.price),
          stock: Number(selected.stock),
          gst: Number(selected.gst),
          qty: Math.min(Math.max(1, invoiceItems[idx].qty || 1), Math.max(1, Number(selected.stock))),
        };
      } else {
        invoiceItems[idx] = { productId: '', name: '', sku: '', hsn: '', price: 0, stock: 0, gst: 0, qty: 1 };
      }
      renderInvoiceTable();
      pulseTotalDisplay();
    });

    // Custom GST input per item
    const gstInput = document.createElement('input');
    gstInput.type = 'number';
    gstInput.min = 0;
    gstInput.max = 100;
    gstInput.step = '0.01';
    gstInput.value = item.gst;
    gstInput.className = 'form-control form-control-sm text-center font-mono';
    gstInput.setAttribute('aria-label', `Custom GST percentage for row ${idx + 1}`);
    gstInput.disabled = !item.productId;
    gstInput.addEventListener('change', (e) => {
      let val = parseFloat(e.target.value);
      if (Number.isNaN(val) || val < 0) val = 0;
      if (val > 100) val = 100;
      invoiceItems[idx].gst = Math.round((val + Number.EPSILON) * 100) / 100;
      renderInvoiceTable();
      pulseTotalDisplay();
    });

    // Tactile +/- stepper qty
    const qtyWrap = document.createElement('div');
    qtyWrap.className = 'qty-stepper';
    const decBtn = document.createElement('button');
    decBtn.type = 'button';
    decBtn.textContent = '-';
    decBtn.setAttribute('aria-label', 'Decrease quantity');
    const qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.min = 1;
    qtyInput.max = item.stock || 9999;
    qtyInput.value = item.qty;
    qtyInput.setAttribute('aria-label', `Quantity for row ${idx + 1}`);
    const incBtn = document.createElement('button');
    incBtn.type = 'button';
    incBtn.textContent = '+';
    incBtn.setAttribute('aria-label', 'Increase quantity');

    const updateQty = (next) => {
      let val = parseInt(next, 10);
      if (Number.isNaN(val) || val < 1) val = 1;
      if (item.stock > 0 && val > item.stock) {
        val = item.stock;
        window.BillUI.showToast(`Only ${item.stock} units available in stock.`, 'error');
      }
      invoiceItems[idx].qty = val;
      renderInvoiceTable();
      pulseTotalDisplay();
    };

    decBtn.addEventListener('click', () => updateQty((item.qty || 1) - 1));
    incBtn.addEventListener('click', () => updateQty((item.qty || 1) + 1));
    qtyInput.addEventListener('change', (e) => updateQty(e.target.value));
    qtyWrap.append(decBtn, qtyInput, incBtn);

    const subtotal = item.price * item.qty;
    const gstAmount = subtotal * (item.gst / 100);
    const totalWithGst = subtotal + gstAmount;
    taxableSum += subtotal;
    gstSum += gstAmount;

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'saas-btn saas-btn-danger saas-btn-sm';
    delBtn.textContent = '×';
    delBtn.setAttribute('aria-label', `Remove row ${idx + 1}`);
    delBtn.addEventListener('click', () => {
      invoiceItems.splice(idx, 1);
      if (invoiceItems.length === 0) addProduct();
      else renderInvoiceTable();
    });

    tr.appendChild(createCell(productSelect, 'Product', 'stack-full'));
    tr.appendChild(createCell(window.BillUI.formatINR(item.price), 'Rate', 'font-mono text-nowrap'));
    tr.appendChild(createCell(gstInput, 'Custom GST %'));
    tr.appendChild(createCell(qtyWrap, 'Qty'));
    tr.appendChild(createCell(window.BillUI.formatINR(totalWithGst), 'Total', 'font-mono text-accent fw-semibold text-nowrap'));
    tr.appendChild(createCell(delBtn, 'Action', 'text-end'));

    tbody.appendChild(tr);
  });

  const preDiscount = taxableSum + gstSum;
  const discountInputEl = document.getElementById('discount');
  const discountType = document.getElementById('discountType')?.value || 'flat';
  let discountVal = parseFloat(discountInputEl?.value) || 0;
  if (discountVal < 0) {
    discountVal = 0;
    if (discountInputEl) discountInputEl.value = 0;
  }

  let discountAmount = 0;
  if (discountVal > 0) {
    if (discountType === 'percentage') {
      if (discountVal > 100) {
        discountVal = 100;
        if (discountInputEl) discountInputEl.value = 100;
        window.BillUI.showToast('Percentage discount capped at 100%.', 'error');
      }
      discountAmount = preDiscount * (discountVal / 100);
    } else {
      if (discountVal > preDiscount) {
        discountVal = preDiscount;
        if (discountInputEl) discountInputEl.value = preDiscount.toFixed(2);
        window.BillUI.showToast('Flat discount capped at invoice total.', 'error');
      }
      discountAmount = discountVal;
    }
  }

  const grandTotal = Math.max(0, Math.round((preDiscount - discountAmount + Number.EPSILON) * 100) / 100);
  const taxType = document.getElementById('taxType')?.value || 'CGST_SGST';

  const taxableEl = document.getElementById('taxableSubtotalDisplay');
  const cgstSgstRow = document.getElementById('cgstSgstRow');
  const cgstSgstEl = document.getElementById('cgstSgstDisplay');
  const igstRow = document.getElementById('igstRow');
  const igstEl = document.getElementById('igstDisplay');
  const discDisplay = document.getElementById('discountDisplay');

  if (taxableEl) taxableEl.textContent = window.BillUI.formatINR(taxableSum);
  if (taxType === 'IGST') {
    cgstSgstRow?.classList.add('d-none');
    igstRow?.classList.remove('d-none');
    if (igstEl) igstEl.textContent = window.BillUI.formatINR(gstSum);
  } else {
    igstRow?.classList.add('d-none');
    cgstSgstRow?.classList.remove('d-none');
    if (cgstSgstEl) {
      const half = gstSum / 2;
      cgstSgstEl.textContent = `${window.BillUI.formatINR(half)} + ${window.BillUI.formatINR(half)}`;
    }
  }
  if (discDisplay) discDisplay.textContent = `-${window.BillUI.formatINR(discountAmount)}`;

  const hiddenTotal = document.getElementById('totalAmount');
  const displayTotal = document.getElementById('totalAmountDisplay');
  if (hiddenTotal) hiddenTotal.value = grandTotal;
  if (displayTotal) window.BillUI.animateCurrency(displayTotal, grandTotal, 0.35);
  lastChangedProductId = null;

  renderCatalogGrid();
  saveDraft();
  renderLivePreview();
}

function renderLivePreview() {
  const sec = document.getElementById('livePreviewSection');
  if (!sec || sec.classList.contains('d-none')) return;

  const data = getCompiledInvoiceData();
  document.getElementById('previewBizName').textContent = businessCache.name || 'Smart Billing Workspace';
  document.getElementById('previewBizMeta').textContent = [
    businessCache.gstin ? `GSTIN: ${businessCache.gstin}` : 'GSTIN not set',
    businessCache.address,
  ]
    .filter(Boolean)
    .join(' · ');
  document.getElementById('previewInvNum').textContent = data.invoiceNumber;
  document.getElementById('previewCustLine').textContent = data.customer
    ? `${data.customer.name}${data.customer.gstin ? ` (${data.customer.gstin})` : ''}`
    : 'Standard Walk-in Customer';

  const body = document.getElementById('livePreviewBody');
  if (!body) return;
  if (data.items.length === 0) {
    body.innerHTML = '<p class="text-muted-custom mb-0">Add products to inspect the live typeset invoice sheet.</p>';
    return;
  }

  const isIgst = data.taxType === 'IGST';
  const tmpl = businessCache.invoiceTemplate || 'classic';
  sec.style.overflow = 'hidden';
  sec.style.boxShadow =
    tmpl === 'executive'
      ? 'inset 0 5px 0 var(--accent), var(--shadow-card)'
      : tmpl === 'thermal'
        ? 'inset 0 3px 0 var(--bronze), var(--shadow-card)'
        : 'var(--shadow-card)';
  const rows = data.items
    .map((item, idx) => {
      const sub = item.price * item.qty;
      const tax = sub * (item.gst / 100);
      return `
        <tr>
          <td>${idx + 1}</td>
          <td>${window.BillUI.escapeHtml(item.name)}</td>
          <td class="font-mono">${window.BillUI.escapeHtml(item.hsn || '-')}</td>
          <td class="font-mono text-end">${window.BillUI.formatINR(item.price)}</td>
          <td class="font-mono text-center">${item.qty}</td>
          <td class="font-mono text-end">${item.gst}%</td>
          <td class="font-mono text-end fw-semibold">${window.BillUI.formatINR(sub + tax)}</td>
        </tr>`;
    })
    .join('');

  body.innerHTML = `
    <div class="table-responsive mb-3">
      <table class="table">
        <thead>
          <tr>
            <th>#</th>
            <th>Description</th>
            <th>HSN</th>
            <th class="text-end">Rate</th>
            <th class="text-center">Qty</th>
            <th class="text-end">${isIgst ? 'IGST' : 'GST'}</th>
            <th class="text-end">Total</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="d-flex justify-content-between align-items-end flex-wrap gap-3">
      <div class="text-muted-custom" style="font-size: 0.8125rem;">
        Payment: <strong>${window.BillUI.escapeHtml(data.paymentMethod)} (${window.BillUI.escapeHtml(data.paymentStatus)})</strong>
        ${data.notes ? `<div class="mt-1">Notes: ${window.BillUI.escapeHtml(data.notes)}</div>` : ''}
        ${businessCache.invoiceFooter ? `<div class="mt-1 text-dim">${window.BillUI.escapeHtml(businessCache.invoiceFooter)}</div>` : ''}
      </div>
      <div class="text-end font-mono">
        <div class="text-muted-custom" style="font-size: 0.8rem;">Grand Total</div>
        <div class="fw-bold text-accent" style="font-size: 1.25rem;">${window.BillUI.formatINR(data.totalAmount)}</div>
      </div>
    </div>
  `;
}

function createCell(content, label, customClass = '') {
  const td = document.createElement('td');
  td.setAttribute('data-label', label);
  if (customClass) td.className = customClass;
  if (content instanceof HTMLElement) {
    td.appendChild(content);
  } else {
    td.textContent = content;
  }
  return td;
}

function getCompiledInvoiceData() {
  const custId = document.getElementById('customerSelect')?.value;
  const customer = customersCache.find((c) => String(c.id) === String(custId)) || null;
  const paymentMethod = document.getElementById('paymentMethod')?.value || 'Cash';

  return {
    invoiceNumber: currentInvoiceNumber,
    date: new Date().toISOString(),
    customer,
    paymentMethod,
    paymentStatus: paymentMethod === 'Credit' ? 'Pending' : 'Paid',
    taxType: document.getElementById('taxType')?.value || 'CGST_SGST',
    templateOverride: businessCache.invoiceTemplate || 'classic',
    notes: document.getElementById('invoiceNotes')?.value.trim() || '',
    discount: parseFloat(document.getElementById('discount')?.value) || 0,
    discountType: document.getElementById('discountType')?.value || 'flat',
    totalAmount: parseFloat(document.getElementById('totalAmount')?.value) || 0,
    items: invoiceItems.filter((i) => i.productId),
  };
}

async function saveInvoice() {
  const btn = document.getElementById('saveInvoiceBtn');
  if (!btn || btn.disabled) return;
  const validItems = invoiceItems.filter((i) => i.productId);
  if (validItems.length === 0) {
    return window.BillUI.showToast('Select at least one product before saving.', 'error');
  }
  if (!navigator.onLine) {
    saveDraft();
    return window.BillUI.showToast('You are offline. Invoice draft is saved locally; reconnect to issue.', 'error');
  }

  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Saving…</span>';

  const paymentMethod = document.getElementById('paymentMethod')?.value || 'Cash';
  const payload = {
    invoiceNumber: currentInvoiceNumber,
    customerId: document.getElementById('customerSelect')?.value || null,
    discount: parseFloat(document.getElementById('discount')?.value) || 0,
    discountType: document.getElementById('discountType')?.value || 'flat',
    taxType: document.getElementById('taxType')?.value || 'CGST_SGST',
    paymentMethod,
    paymentStatus: paymentMethod === 'Credit' ? 'Pending' : 'Paid',
    notes: document.getElementById('invoiceNotes')?.value.trim() || '',
    items: validItems.map((i) => ({ productId: Number(i.productId), qty: Number(i.qty), gst: Number(i.gst) })),
  };

  try {
    const headers = window.BillUI.makeHeaders(true);
    headers['Idempotency-Key'] = currentIdempotencyKey;

    const resp = await window.BillUI.fetchAPI('/api/billing/create', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    lastSavedBill = resp.bill;
    localStorage.removeItem(DRAFT_KEY);
    const banner = document.getElementById('lastSavedBanner');
    const bannerText = document.getElementById('lastSavedText');
    if (banner && bannerText && lastSavedBill) {
      bannerText.textContent = `Saved ${lastSavedBill.invoiceNumber} (${window.BillUI.formatINR(lastSavedBill.totalAmount)}).`;
      banner.classList.remove('d-none');
      banner.classList.add('d-flex');
    }

    window.BillUI.showToast(`Invoice ${currentInvoiceNumber} saved and stock updated.`, 'success');

    invoiceItems = [];
    const discEl = document.getElementById('discount');
    const notesEl = document.getElementById('invoiceNotes');
    if (discEl) discEl.value = '';
    if (notesEl) notesEl.value = '';
    generateInvoiceIdentifiers();
    await loadProducts();
    addProduct();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to save invoice.', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}
