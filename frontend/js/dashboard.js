// frontend/js/dashboard.js
let dashboardData = null;
let revenueChartInstance = null;

document.addEventListener('DOMContentLoaded', () => {
  if (typeof Chart !== 'undefined') {
    Chart.defaults.font.family = "'Source Sans 3', system-ui, sans-serif";
    Chart.defaults.color = '#4B524D';
    Chart.defaults.scale.grid.color = 'rgba(28, 32, 30, 0.08)';
  }
  loadDashboard();
  document.getElementById('exportReportBtn')?.addEventListener('click', exportDashboardReport);
  document.getElementById('chartMonthlyBtn')?.addEventListener('click', () => switchRevenueGranularity('monthly'));
  document.getElementById('chartDailyBtn')?.addEventListener('click', () => switchRevenueGranularity('daily'));
});

function switchRevenueGranularity(mode) {
  const mBtn = document.getElementById('chartMonthlyBtn');
  const dBtn = document.getElementById('chartDailyBtn');
  if (mBtn && dBtn) {
    mBtn.classList.toggle('active', mode === 'monthly');
    dBtn.classList.toggle('active', mode === 'daily');
  }
  if (!dashboardData) return;
  const series = mode === 'daily' ? dashboardData.dailyRevenue : dashboardData.revenueByMonth;
  renderRevenueChart('revenueChart', series?.labels || [], series?.values || []);
}

async function loadDashboard() {
  try {
    dashboardData = await window.BillUI.fetchAPI('/api/analytics', {
      headers: window.BillUI.makeHeaders(false),
    });

    populateKPIs(dashboardData);
    populateSmartAlerts(dashboardData.smartAlerts);
    renderRecentInvoices(dashboardData.recentBills || []);
    renderOverviewCustomers(dashboardData.topCustomers || []);

    renderRevenueChart(
      'revenueChart',
      dashboardData.revenueByMonth?.labels || [],
      dashboardData.revenueByMonth?.values || []
    );
    renderBarChart('topProductsChart', dashboardData.topProducts?.labels || [], dashboardData.topProducts?.values || []);
    renderDoughnutChart('paymentModeChart', dashboardData.paymentModes?.labels || [], dashboardData.paymentModes?.values || []);
  } catch (err) {
    const container = document.getElementById('smartAlertsContainer');
    if (container) {
      container.innerHTML = '';
      const alertBox = document.createElement('div');
      alertBox.className = 'ledger-alert danger';
      alertBox.textContent = err.message || 'Unable to load dashboard analytics.';
      container.appendChild(alertBox);
    }
  }
}

async function exportDashboardReport() {
  const btn = document.getElementById('exportReportBtn');
  if (!btn) return;
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="saas-spinner" aria-hidden="true"></span><span>Exporting…</span>';

  try {
    const res = await fetch('/api/analytics/export', { headers: window.BillUI.makeHeaders(false) });
    if (res.status === 401) return window.location.replace('/pages/login.html?expired=true');
    if (!res.ok) throw new Error('Failed to generate CSV report.');

    const blob = await res.blob();
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Ledger_Export_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    a.remove();

    window.BillUI.showToast('CSV ledger exported.', 'success');
  } catch (err) {
    window.BillUI.showToast(err.message || 'Export failed.', 'error');
  } finally {
    btn.innerHTML = originalHtml;
    btn.disabled = false;
  }
}

function populateKPIs(data) {
  const revEl = document.getElementById('kpiRevenue');
  const todayRevEl = document.getElementById('kpiTodayRevenue');
  const todayBillsEl = document.getElementById('kpiTodayBills');
  const aovEl = document.getElementById('kpiAov');
  const billsEl = document.getElementById('kpiBills');
  const lifetimeEl = document.getElementById('kpiLifetime');
  const pendingEl = document.getElementById('kpiPendingCredit');
  const growthBadge = document.getElementById('kpiGrowthBadge');

  if (revEl) window.BillUI.animateCurrency(revEl, data.currentMonthRevenue);
  if (todayRevEl) window.BillUI.animateCurrency(todayRevEl, data.todayRevenue);
  if (todayBillsEl) todayBillsEl.textContent = String(Number(data.todayBills || 0));
  if (aovEl) window.BillUI.animateCurrency(aovEl, data.avgSale);
  if (billsEl) billsEl.textContent = Number(data.totalBills || 0).toLocaleString('en-IN');
  if (lifetimeEl) window.BillUI.animateCurrency(lifetimeEl, data.totalRevenue);
  if (pendingEl) window.BillUI.animateCurrency(pendingEl, data.pendingCreditAmount);

  if (growthBadge) {
    const growth = parseFloat(data.growthPercent || 0);
    growthBadge.textContent = growth > 0 ? `+${growth.toFixed(1)}% vs last mo` : `${growth.toFixed(1)}% vs last mo`;
  }
}

function populateSmartAlerts(alerts) {
  const container = document.getElementById('smartAlertsContainer');
  if (!container) return;
  container.innerHTML = '';

  if (!alerts || alerts.length === 0) {
    const ok = document.createElement('div');
    ok.className = 'ledger-alert success d-flex align-items-center justify-content-between flex-wrap gap-2';
    ok.innerHTML = '<span>Inventory stock levels are within normal thresholds.</span><a href="/pages/inventory.html" class="text-positive fw-semibold text-decoration-underline">Inspect Inventory</a>';
    container.appendChild(ok);
    return;
  }

  const list = document.createElement('div');
  list.className = 'd-flex flex-column gap-2';
  alerts.forEach((alert) => {
    const row = document.createElement('div');
    const level = alert.type === 'danger' ? 'danger' : 'warning';
    row.className = `ledger-alert ${level} d-flex align-items-center justify-content-between gap-3`;

    const msg = document.createElement('span');
    msg.textContent = alert.message;

    const badge = document.createElement('a');
    badge.href = '/pages/inventory.html';
    badge.className = `status-tag ${level} text-decoration-none`;
    badge.textContent = alert.type === 'danger' ? 'Restock Now' : 'Low Stock';

    row.appendChild(msg);
    row.appendChild(badge);
    list.appendChild(row);
  });
  container.appendChild(list);
}

function renderRecentInvoices(bills) {
  const tbody = document.getElementById('recentInvoicesTbody');
  if (!tbody) return;
  if (!bills.length) {
    tbody.innerHTML = `<tr><td colspan="3">${window.BillUI.emptyStateHtml('No invoices yet', 'Create your first GST invoice from New Billing.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = bills
    .map((b) => {
      const statusCls = String(b.paymentStatus || '').toLowerCase() === 'pending' ? 'warning' : 'positive';
      return `
        <tr>
          <td class="ps-3">
            <div class="font-mono fw-semibold text-accent" style="font-size: 0.8rem;">${window.BillUI.escapeHtml(b.invoiceNumber || '')}</div>
            <div class="text-dim" style="font-size: 0.72rem;">${window.BillUI.formatDateIN(b.date)}</div>
          </td>
          <td>
            <div class="fw-medium" style="font-size: 0.85rem;">${window.BillUI.escapeHtml(b.customerName || 'Walk-in Customer')}</div>
            <span class="status-tag ${statusCls}" style="font-size: 0.68rem; padding: 1px 6px;">${window.BillUI.escapeHtml(b.paymentStatus || 'Paid')}</span>
          </td>
          <td class="font-mono text-end pe-3 fw-semibold">${window.BillUI.formatINR(b.totalAmount)}</td>
        </tr>`;
    })
    .join('');
}

function renderOverviewCustomers(customers) {
  const tbody = document.getElementById('overviewCustomersTbody');
  if (!tbody) return;
  if (!customers.length) {
    tbody.innerHTML = `<tr><td colspan="3">${window.BillUI.emptyStateHtml('No customer invoices yet', 'Customer volume appears once bills are issued.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = customers
    .map(
      (c) => `
      <tr>
        <td class="ps-3 fw-medium">${window.BillUI.escapeHtml(c.name)}</td>
        <td class="font-mono text-center">${Number(c.invoices || 0)}</td>
        <td class="font-mono text-end pe-3 text-accent fw-semibold">${window.BillUI.formatINR(c.total)}</td>
      </tr>`
    )
    .join('');
}

function renderRevenueChart(canvasId, labels, dataPoints) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof Chart === 'undefined') return;
  if (revenueChartInstance) {
    revenueChartInstance.destroy();
  }
  const ctx = canvas.getContext('2d');

  revenueChartInstance = new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels.length ? labels : ['No data'],
      datasets: [
        {
          label: 'Revenue (INR)',
          data: dataPoints.length ? dataPoints : [0],
          borderColor: '#1B4332',
          backgroundColor: 'rgba(27, 67, 50, 0.10)',
          borderWidth: 2.5,
          pointBackgroundColor: '#FFFFFF',
          pointBorderColor: '#734E1C',
          pointBorderWidth: 2,
          pointRadius: 3.5,
          pointHoverRadius: 5.5,
          fill: true,
          tension: 0.25,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#1C201E',
          titleColor: '#F7F4EE',
          bodyColor: '#F7F4EE',
          padding: 10,
          displayColors: false,
          callbacks: {
            label: (context) => window.BillUI.formatINR(context.parsed.y),
          },
        },
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          beginAtZero: true,
          border: { display: false },
          ticks: {
            font: { family: "'JetBrains Mono', monospace" },
            callback: (value) => (value >= 1000 ? `₹${(value / 1000).toFixed(1)}k` : `₹${value}`),
          },
        },
      },
    },
  });
}

function renderBarChart(canvasId, labels, dataPoints) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof Chart === 'undefined') return;
  const ctx = canvas.getContext('2d');

  new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels.length ? labels : ['No sales yet'],
      datasets: [
        {
          label: 'Units sold',
          data: dataPoints.length ? dataPoints : [0],
          backgroundColor: '#734E1C',
          borderRadius: 4,
          barThickness: 'flex',
          maxBarThickness: 28,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false } },
        y: {
          border: { display: false },
          beginAtZero: true,
          ticks: { precision: 0, font: { family: "'IBM Plex Mono', monospace" } },
        },
      },
    },
  });
}

function renderDoughnutChart(canvasId, labels, dataPoints) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || typeof Chart === 'undefined') return;
  const ctx = canvas.getContext('2d');

  new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: labels.length ? labels : ['None'],
      datasets: [
        {
          data: dataPoints.length ? dataPoints : [1],
          backgroundColor: dataPoints.length
            ? ['#1B4332', '#734E1C', '#4B524D', '#2D6A4F']
            : ['#EFEAE0'],
          borderWidth: 2,
          borderColor: '#FFFFFF',
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: '#4B524D', usePointStyle: true, padding: 14 },
        },
      },
    },
  });
}
