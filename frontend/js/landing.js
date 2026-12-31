// frontend/js/landing.js
(function () {
  const token = localStorage.getItem('token');
  if (token) {
    const primary = document.getElementById('heroPrimaryCta');
    const secondary = document.getElementById('heroSecondaryCta');
    if (primary) {
      primary.href = '/pages/dashboard.html';
      primary.textContent = 'Open Workspace';
    }
    if (secondary) {
      secondary.href = '/pages/billing.html';
      secondary.textContent = 'New Billing';
    }
  }

  async function checkBackendHealth() {
    const badge = document.getElementById('liveEngineStatus');
    if (!badge) return;
    if (!navigator.onLine) {
      badge.textContent = 'Offline Mode';
      badge.className = 'status-tag warning font-mono';
      return;
    }
    const start = performance.now();
    try {
      const res = await fetch('/api/health', { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error('Degraded');
      const data = await res.json();
      const ms = Math.round(performance.now() - start);
      badge.textContent = `Ready · ${String(data.driver || 'db').toUpperCase()} (${ms}ms)`;
      badge.className = 'status-tag positive font-mono';
    } catch {
      badge.textContent = 'Waking Server…';
      badge.className = 'status-tag warning font-mono';
    }
  }

  const demoItems = [
    { name: 'Thermal Receipt Paper (80mm Box)', price: 1450, gst: 12, qty: 2 },
    { name: 'USB Barcode Scanner', price: 2800, gst: 18, qty: 1 },
  ];

  function renderDemo() {
    const tbody = document.getElementById('demoTbody');
    if (!tbody) return;
    tbody.innerHTML = '';

    demoItems.forEach((item, idx) => {
      const lineSub = (Number(item.price) || 0) * (Number(item.qty) || 0);
      const lineTax = lineSub * ((Number(item.gst) || 0) / 100);
      const lineTot = lineSub + lineTax;

      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td data-label="Item" class="stack-full" style="padding: 8px 6px;"><input type="text" class="saas-input demo-name" value="${window.BillUI.escapeHtml(item.name)}" aria-label="Item name row ${idx + 1}" style="padding: 6px 8px;"></td>
        <td data-label="Price (₹)" style="padding: 8px 6px;"><input type="number" min="0" step="1" class="saas-input font-mono demo-price" value="${item.price}" aria-label="Price row ${idx + 1}" style="padding: 6px 8px;"></td>
        <td data-label="GST" style="padding: 8px 6px;">
          <select class="saas-input font-mono demo-gst" aria-label="GST rate row ${idx + 1}" style="padding: 6px 4px;">
            ${[0, 5, 12, 18, 28].map((r) => `<option value="${r}" ${Number(item.gst) === r ? 'selected' : ''}>${r}%</option>`).join('')}
          </select>
        </td>
        <td data-label="Qty" style="padding: 8px 6px;"><input type="number" min="1" step="1" class="saas-input font-mono text-center demo-qty" value="${item.qty}" aria-label="Quantity row ${idx + 1}" style="padding: 6px 4px;"></td>
        <td data-label="Total" class="text-end font-mono" style="padding: 8px 6px;">${window.BillUI.formatINR(lineTot)}</td>
        <td class="text-end" style="padding: 8px 4px;"><button type="button" class="saas-btn saas-btn-secondary saas-btn-sm demo-del" aria-label="Remove row ${idx + 1}">Remove</button></td>
      `;

      tr.querySelector('.demo-name').addEventListener('change', (e) => {
        demoItems[idx].name = e.target.value;
      });
      tr.querySelector('.demo-price').addEventListener('input', (e) => {
        demoItems[idx].price = Math.max(0, parseFloat(e.target.value) || 0);
        updateTotalsOnly();
      });
      tr.querySelector('.demo-gst').addEventListener('change', (e) => {
        demoItems[idx].gst = parseFloat(e.target.value) || 0;
        renderDemo();
      });
      tr.querySelector('.demo-qty').addEventListener('input', (e) => {
        demoItems[idx].qty = Math.max(1, parseInt(e.target.value, 10) || 1);
        updateTotalsOnly();
      });
      tr.querySelector('.demo-del').addEventListener('click', () => {
        if (demoItems.length > 1) {
          demoItems.splice(idx, 1);
          renderDemo();
        }
      });

      tbody.appendChild(tr);
    });

    updateTotalsOnly();
  }

  function updateTotalsOnly() {
    let subtotalSum = 0;
    let taxSum = 0;
    const rows = document.querySelectorAll('#demoTbody tr');
    demoItems.forEach((item, idx) => {
      const lineSub = (Number(item.price) || 0) * (Number(item.qty) || 0);
      const lineTax = lineSub * ((Number(item.gst) || 0) / 100);
      subtotalSum += lineSub;
      taxSum += lineTax;
      if (rows[idx]) {
        rows[idx].children[4].textContent = window.BillUI.formatINR(lineSub + lineTax);
      }
    });

    const preDisc = subtotalSum + taxSum;
    const discRaw = Math.max(0, parseFloat(document.getElementById('demoDiscount')?.value) || 0);
    const discType = document.getElementById('demoDiscountType')?.value || 'flat';
    const taxType = document.getElementById('demoTaxType')?.value || 'CGST_SGST';
    const discAmount = discType === 'percentage' ? preDisc * (Math.min(100, discRaw) / 100) : Math.min(preDisc, discRaw);
    const grand = Math.max(0, preDisc - discAmount);

    document.getElementById('demoSubtotal').textContent = window.BillUI.formatINR(subtotalSum);
    const taxLabel = document.getElementById('demoTaxLabel');
    if (taxLabel) {
      taxLabel.textContent = taxType === 'IGST' ? 'IGST (Inter-state)' : 'CGST + SGST';
    }
    const taxEl = document.getElementById('demoTax');
    if (taxEl) {
      taxEl.textContent =
        taxType === 'IGST'
          ? window.BillUI.formatINR(taxSum)
          : `${window.BillUI.formatINR(taxSum / 2)} + ${window.BillUI.formatINR(taxSum / 2)}`;
    }
    document.getElementById('demoDiscOut').textContent = `-${window.BillUI.formatINR(discAmount)}`;
    const grandEl = document.getElementById('demoGrandTotal');
    if (grandEl) {
      if (typeof window.BillUI.animateCurrency === 'function') {
        window.BillUI.animateCurrency(grandEl, grand, 0.35);
      } else {
        grandEl.textContent = window.BillUI.formatINR(grand);
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    checkBackendHealth();
    document.getElementById('demoAddBtn')?.addEventListener('click', () => {
      demoItems.push({ name: 'Packaging Tape Pack', price: 320, gst: 18, qty: 1 });
      renderDemo();
    });
    document.getElementById('demoDiscount')?.addEventListener('input', updateTotalsOnly);
    document.getElementById('demoDiscountType')?.addEventListener('change', updateTotalsOnly);
    document.getElementById('demoTaxType')?.addEventListener('change', updateTotalsOnly);
    renderDemo();
  });
})();
