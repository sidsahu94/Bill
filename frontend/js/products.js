// frontend/js/products.js
let productsCache = [];
let activeCategory = 'all';

document.addEventListener('DOMContentLoaded', () => {
  bindElements();
  loadProducts();
});

function bindElements() {
  document.getElementById('productForm')?.addEventListener('submit', handleSaveProduct);
  document.getElementById('resetFormBtn')?.addEventListener('click', resetForm);
  document.getElementById('productSearch')?.addEventListener('input', applyProductFilters);
  document.getElementById('exportCsvBtn')?.addEventListener('click', exportCSV);
  document.getElementById('exportPdfBtn')?.addEventListener('click', exportPDF);
  document.getElementById('importCsv')?.addEventListener('change', importCSVFile);
  document.getElementById('stockLogBtn')?.addEventListener('click', openStockLogsModal);
  document.getElementById('stockAdjustForm')?.addEventListener('submit', handleStockAdjustment);
  document.getElementById('productImageInput')?.addEventListener('change', handleProductImagePick);
  document.getElementById('clearProductImageBtn')?.addEventListener('click', () => setProductImagePreview(''));
  setProductImagePreview('');
}

function safeImageUrl(url) {
  const s = String(url || '').trim();
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  if (/^\/icons\/[A-Za-z0-9._-]+$/.test(s)) return s;
  return '';
}

function productThumbHtml(p) {
  const src = safeImageUrl(p.imageUrl);
  if (src) {
    return `<img src="${src}" alt="" class="product-thumb" loading="lazy">`;
  }
  const letters = String(p.name || 'PR')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase() || 'PR';
  return `<span class="product-thumb-fallback" aria-hidden="true">${window.BillUI.escapeHtml(letters)}</span>`;
}

function setProductImagePreview(url) {
  const hidden = document.getElementById('imageUrl');
  const box = document.getElementById('productImagePreview');
  const clearBtn = document.getElementById('clearProductImageBtn');
  const safe = safeImageUrl(url);
  if (hidden) hidden.value = safe;
  if (clearBtn) clearBtn.classList.toggle('d-none', !safe);
  if (box) {
    box.innerHTML = safe
      ? `<img src="${safe}" alt="Selected product thumbnail" class="product-thumb">`
      : '<span class="product-thumb-fallback" aria-hidden="true">IMG</span>';
  }
}

function handleProductImagePick(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    window.BillUI.showToast('Please select a PNG, JPEG, or WebP image.', 'error');
    e.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const size = 160;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#F7F4EE';
      ctx.fillRect(0, 0, size, size);
      const scale = Math.max(size / img.width, size / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      const dataUri = canvas.toDataURL('image/jpeg', 0.78);
      if (dataUri.length > 180000) {
        window.BillUI.showToast('Compressed image is still too large.', 'error');
        return;
      }
      setProductImagePreview(dataUri);
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
  e.target.value = '';
}

function renderProductSkeleton() {
  const tbody = document.querySelector('#productsTable tbody');
  if (!tbody) return;
  tbody.innerHTML = Array.from({ length: 4 })
    .map(
      () => `
    <tr>
      <td class="ps-3"><span class="skeleton-block" style="width: 150px;"></span></td>
      <td><span class="skeleton-block" style="width: 72px;"></span></td>
      <td><span class="skeleton-block ms-auto" style="width: 68px;"></span></td>
      <td><span class="skeleton-block" style="width: 56px;"></span></td>
      <td><span class="skeleton-block ms-auto" style="width: 44px;"></span></td>
      <td class="pe-3 text-end"><span class="skeleton-block ms-auto" style="width: 140px;"></span></td>
    </tr>`
    )
    .join('');
}

async function loadProducts() {
  renderProductSkeleton();
  try {
    productsCache = await window.BillUI.fetchAPI('/api/products', {
      headers: window.BillUI.makeHeaders(false),
    });
    renderCategoryPills();
    applyProductFilters();
    updateLowStockCount();
  } catch (err) {
    console.error('Failed to load products', err);
    productsCache = [];
    const tbody = document.querySelector('#productsTable tbody');
    if (tbody) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="text-center text-danger-soft py-5">Failed to load products.</td></tr>';
    }
  }
}

function renderCategoryPills() {
  const row = document.getElementById('categoryFilterRow');
  if (!row) return;
  const cats = Array.from(new Set(productsCache.map((p) => p.category || 'General'))).sort();
  row.innerHTML = '<button type="button" class="filter-pill active" data-cat-filter="all">All Categories</button>';
  cats.forEach((c) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `filter-pill${activeCategory === c ? ' active' : ''}`;
    btn.dataset.catFilter = c;
    btn.textContent = c;
    row.appendChild(btn);
  });
  if (activeCategory !== 'all' && !cats.includes(activeCategory)) activeCategory = 'all';

  row.querySelectorAll('[data-cat-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      row.querySelectorAll('[data-cat-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCategory = btn.dataset.catFilter || 'all';
      applyProductFilters();
    });
  });
}

function applyProductFilters() {
  const q = (document.getElementById('productSearch')?.value || '').trim().toLowerCase();
  const filtered = productsCache.filter((p) => {
    if (activeCategory !== 'all' && (p.category || 'General') !== activeCategory) return false;
    if (!q) return true;
    return (
      (p.name || '').toLowerCase().includes(q) ||
      (p.sku || '').toLowerCase().includes(q) ||
      (p.hsn || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q)
    );
  });
  renderProducts(filtered);
}

function renderProducts(list) {
  const tbody = document.querySelector('#productsTable tbody');
  if (!tbody) return;
  tbody.innerHTML = '';

  if (list.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="stack-empty">${window.BillUI.emptyStateHtml('No matching products found', 'Add a SKU on the left or clear category filters.')}</td></tr>`;
    return;
  }

  list.forEach((p) => {
    const threshold = Number(p.lowStockThreshold ?? 10);
    const stock = Number(p.stock || 0);
    const isLowStock = stock <= threshold;

    const stockBadge = isLowStock
      ? `<span class="status-tag danger font-mono">${stock} (Low)</span>`
      : `<span class="font-mono">${stock}</span>`;

    const tr = document.createElement('tr');
    if (isLowStock) tr.className = 'table-danger';

    tr.innerHTML = `
      <td data-label="Product" class="ps-3">
        <div class="d-flex align-items-center gap-2">
          ${productThumbHtml(p)}
          <div>
            <div class="fw-semibold">${window.BillUI.escapeHtml(p.name || '')}</div>
            <div class="font-mono text-dim" style="font-size: 0.75rem;">${window.BillUI.escapeHtml(p.sku || '')}${p.hsn ? ` · HSN ${window.BillUI.escapeHtml(p.hsn)}` : ''}</div>
          </div>
        </div>
      </td>
      <td data-label="Category"><span class="status-tag">${window.BillUI.escapeHtml(p.category || 'General')}</span></td>
      <td data-label="Unit Price" class="font-mono text-accent text-end text-nowrap">${window.BillUI.formatINR(p.price || 0)}</td>
      <td data-label="Stock">${stockBadge}</td>
      <td data-label="GST" class="font-mono text-end" style="color: var(--text-secondary);">${Number(p.gst || 0).toFixed(1)}%</td>
      <td data-label="Actions" class="pe-3 text-end">
        <div class="d-flex gap-1 justify-content-end flex-nowrap">
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm adjust-btn">Stock</button>
          <button type="button" class="saas-btn saas-btn-secondary saas-btn-sm edit-btn">Edit</button>
          <button type="button" class="saas-btn saas-btn-danger saas-btn-sm del-btn">Delete</button>
        </div>
      </td>
    `;
    tr.querySelector('.adjust-btn').addEventListener('click', () => openAdjustModal(p));
    tr.querySelector('.edit-btn').addEventListener('click', () => editProduct(p.id));
    tr.querySelector('.del-btn').addEventListener('click', () => deleteProduct(p.id));
    tbody.appendChild(tr);
  });
}

function openAdjustModal(product) {
  document.getElementById('adjustProductId').value = product.id;
  document.getElementById('adjustProductMeta').textContent = `${product.name} (${product.sku}) — Current stock: ${product.stock}`;
  document.getElementById('adjustDelta').value = '';
  document.getElementById('adjustReason').value = 'Restock';
  const modalEl = document.getElementById('stockAdjustModal');
  if (modalEl && window.bootstrap) {
    new window.bootstrap.Modal(modalEl).show();
  }
}

async function handleStockAdjustment(e) {
  e.preventDefault();
  const submitBtn = e.target.querySelector('button[type="submit"]');
  const id = document.getElementById('adjustProductId').value;
  const delta = parseInt(document.getElementById('adjustDelta').value, 10);
  const reason = document.getElementById('adjustReason').value.trim();

  window.BillUI.setBusy(submitBtn, true, 'Saving…');
  try {
    await window.BillUI.fetchAPI(`/api/products/${id}/adjust`, {
      method: 'POST',
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify({ delta, reason }),
    });
    const modalEl = document.getElementById('stockAdjustModal');
    if (modalEl && window.bootstrap) {
      window.bootstrap.Modal.getInstance(modalEl)?.hide();
    }
    window.BillUI.showToast('Stock adjusted and logged.', 'success');
    await loadProducts();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Stock adjustment failed.', 'error');
  } finally {
    window.BillUI.setBusy(submitBtn, false);
  }
}

async function openStockLogsModal() {
  const tbody = document.getElementById('stockLogTbody');
  if (tbody) {
    tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted-custom py-4">Loading audit log…</td></tr>';
  }
  const modalEl = document.getElementById('stockLogModal');
  if (modalEl && window.bootstrap) {
    new window.bootstrap.Modal(modalEl).show();
  }

  try {
    const logs = await window.BillUI.fetchAPI('/api/products/logs', {
      headers: window.BillUI.makeHeaders(false),
    });
    if (!tbody) return;
    if (logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted-custom py-4">No stock movements recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = logs
      .map((l) => {
        const delta = Number(l.change_amount || 0);
        const cls = delta > 0 ? 'text-positive' : 'text-danger-soft';
        return `
          <tr>
            <td class="ps-4">${window.BillUI.escapeHtml(l.product_name || '-')}</td>
            <td class="font-mono ${cls}">${delta > 0 ? `+${delta}` : delta}</td>
            <td class="font-mono">${Number(l.balance_after || 0)}</td>
            <td>${window.BillUI.escapeHtml(l.reason || '-')}</td>
            <td class="font-mono text-muted-custom">${window.BillUI.escapeHtml(l.reference_id || '-')}</td>
            <td class="pe-4 text-nowrap text-muted-custom">${window.BillUI.formatDateIN(l.created_at)}</td>
          </tr>`;
      })
      .join('');
  } catch (err) {
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" class="text-center text-danger-soft py-4">Failed to load audit log.</td></tr>';
  }
}

async function handleSaveProduct(e) {
  e.preventDefault();
  const submitBtn = document.getElementById('saveProductBtn');
  const originalText = submitBtn.textContent;

  const id = document.getElementById('productId').value;
  const name = document.getElementById('name').value.trim();
  const sku = document.getElementById('sku').value.trim();
  const hsn = document.getElementById('hsn')?.value.trim() || '';
  const category = document.getElementById('category')?.value.trim() || 'General';
  const price = parseFloat(document.getElementById('price').value) || 0;
  const stock = parseInt(document.getElementById('stock').value, 10) || 0;
  const gst = parseFloat(document.getElementById('gst').value) || 0;
  const lowStockThreshold = parseInt(document.getElementById('lowStockThreshold').value, 10) || 10;

  if (!id && productsCache.some((p) => p.sku && p.sku.toLowerCase() === sku.toLowerCase())) {
    window.BillUI.showToast('SKU already exists in your catalog.', 'error');
    document.getElementById('sku').focus();
    return;
  }

  const payload = {
    name,
    sku,
    hsn,
    category,
    price,
    stock,
    gst,
    lowStockThreshold,
    imageUrl: document.getElementById('imageUrl')?.value || '',
  };

  try {
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Saving…</span>';

    const url = id ? `/api/products/${id}` : '/api/products';
    const method = id ? 'PUT' : 'POST';

    await window.BillUI.fetchAPI(url, {
      method,
      headers: window.BillUI.makeHeaders(true),
      body: JSON.stringify(payload),
    });

    window.BillUI.showToast(id ? 'Product updated.' : 'Product added.', 'success');
    resetForm();
    await loadProducts();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to save product.', 'error');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalText;
  }
}

function resetForm() {
  document.getElementById('productId').value = '';
  document.getElementById('productForm').reset();
  if (document.getElementById('category')) document.getElementById('category').value = 'General';
  document.getElementById('gst').value = 18;
  document.getElementById('lowStockThreshold').value = 10;
  setProductImagePreview('');
  document.getElementById('saveProductBtn').textContent = 'Save Product';
}

function editProduct(id) {
  const p = productsCache.find((x) => String(x.id) === String(id));
  if (!p) return window.BillUI.showToast('Product not found.', 'error');

  document.getElementById('productId').value = p.id;
  document.getElementById('name').value = p.name;
  document.getElementById('sku').value = p.sku;
  if (document.getElementById('hsn')) document.getElementById('hsn').value = p.hsn || '';
  if (document.getElementById('category')) document.getElementById('category').value = p.category || 'General';
  document.getElementById('price').value = p.price;
  document.getElementById('stock').value = p.stock;
  document.getElementById('gst').value = p.gst;
  document.getElementById('lowStockThreshold').value = p.lowStockThreshold ?? 10;
  setProductImagePreview(p.imageUrl || '');

  document.getElementById('saveProductBtn').textContent = 'Update Product';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function deleteProduct(id) {
  if (!confirm('Delete this product from inventory?')) return;
  try {
    await window.BillUI.fetchAPI(`/api/products/${id}`, {
      method: 'DELETE',
      headers: window.BillUI.makeHeaders(true),
    });
    window.BillUI.showToast('Product deleted.', 'success');
    productsCache = productsCache.filter((p) => String(p.id) !== String(id));
    renderCategoryPills();
    applyProductFilters();
    updateLowStockCount();
  } catch (err) {
    window.BillUI.showToast(err.message || 'Failed to delete product.', 'error');
  }
}

function updateLowStockCount() {
  const count = productsCache.reduce(
    (acc, p) => acc + (Number(p.stock || 0) <= Number(p.lowStockThreshold ?? 10) ? 1 : 0),
    0
  );
  const badge = document.getElementById('lowStockCount');
  if (!badge) return;
  badge.textContent = count === 0 ? 'All stock healthy' : `${count} low stock`;
  badge.className = `status-tag ${count === 0 ? 'positive' : 'danger'}`;
}

function exportCSV() {
  if (productsCache.length === 0) return window.BillUI.showToast('No products to export.', 'error');
  const rows = [['Name', 'SKU', 'HSN', 'Category', 'Price', 'Stock', 'GST', 'LowStockThreshold']];
  productsCache.forEach((p) =>
    rows.push([
      p.name || '',
      p.sku || '',
      p.hsn || '',
      p.category || 'General',
      p.price || 0,
      p.stock || 0,
      p.gst || 0,
      p.lowStockThreshold || 10,
    ])
  );
  const csv = rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n');
  triggerDownload(
    new Blob([csv], { type: 'text/csv;charset=utf-8' }),
    `Products_${new Date().toISOString().slice(0, 10)}.csv`
  );
}

async function exportPDF() {
  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text('Product Catalogue Report', 14, 20);
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(`Generated: ${new Date().toLocaleString('en-IN')}`, 14, 27);

    let y = 38;
    const lineHeight = 7;
    doc.setFontSize(10);
    doc.setFont(undefined, 'bold');
    doc.setTextColor(0);
    doc.text('SKU        | Product Name           | Price     | Stock | GST %', 14, y);
    y += lineHeight;

    doc.setFont(undefined, 'normal');
    doc.setFontSize(9);
    for (const p of productsCache) {
      const shortName = (p.name || '').substring(0, 22).padEnd(22, ' ');
      const skuStr = (p.sku || '').substring(0, 10).padEnd(10, ' ');
      doc.text(
        `${skuStr} | ${shortName} | Rs ${Number(p.price || 0).toFixed(2).padStart(6, ' ')} | ${String(p.stock || 0).padStart(5, ' ')} | ${p.gst || 0}%`,
        14,
        y
      );
      y += lineHeight;
      if (y > 275) {
        doc.addPage();
        y = 20;
      }
    }
    doc.save(`Products_${new Date().toISOString().slice(0, 10)}.pdf`);
    window.BillUI.showToast('Inventory PDF downloaded.', 'success');
  } catch (err) {
    console.error(err);
    window.BillUI.showToast('PDF export failed.', 'error');
  }
}

function importCSVFile(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async function (ev) {
    const rows = parseCSV(ev.target.result);
    if (rows.length < 2) return window.BillUI.showToast('Invalid or empty CSV file.', 'error');

    const header = rows.shift().map((h) => h.toLowerCase().trim());
    const products = [];

    for (const row of rows) {
      if (row.length < 2) continue;
      const obj = {};
      for (let i = 0; i < header.length; i++) obj[header[i]] = row[i];
      const payload = {
        name: (obj.name || '').trim(),
        sku: (obj.sku || '').trim(),
        hsn: (obj.hsn || '').trim(),
        category: (obj.category || 'General').trim(),
        price: parseFloat(obj.price || 0) || 0,
        stock: parseInt(obj.stock || 0, 10) || 0,
        gst: parseFloat(obj.gst || 0) || 0,
        lowStockThreshold: parseInt(obj.lowstockthreshold || obj.lowStockThreshold || 10, 10) || 10,
      };
      if (payload.sku && payload.name) products.push(payload);
    }

    try {
      const resp = await window.BillUI.fetchAPI('/api/products/bulk', {
        method: 'POST',
        headers: window.BillUI.makeHeaders(true),
        body: JSON.stringify({ products }),
      });
      window.BillUI.showToast(`Imported ${resp.created} products (${resp.skipped} skipped).`, 'success');
      await loadProducts();
    } catch (err) {
      window.BillUI.showToast(err.message || 'Bulk import failed.', 'error');
    } finally {
      document.getElementById('importCsv').value = '';
    }
  };
  reader.readAsText(file);
}

function parseCSV(text) {
  const rows = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    const cols = [];
    let cur = '';
    let inQuote = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
        continue;
      }
      if (ch === '"') {
        inQuote = !inQuote;
        continue;
      }
      if (ch === ',' && !inQuote) {
        cols.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    cols.push(cur);
    rows.push(cols);
  }
  return rows;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
