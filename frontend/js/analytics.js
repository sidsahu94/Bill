// frontend/js/analytics.js
const chartInstances = {};
let latestAnalytics = null;

document.addEventListener('DOMContentLoaded', () => {
  if (typeof Chart !== 'undefined') {
    Chart.defaults.font.family = "'Source Sans 3', system-ui, sans-serif";
    Chart.defaults.color = '#4B524D';
    Chart.defaults.scale.grid.color = 'rgba(28, 32, 30, 0.08)';
  }
  document.getElementById('analyticsRange')?.addEventListener('change', (e) => {
    initAnalytics(e.target.value);
  });
  document.getElementById('anMonthlyBtn')?.addEventListener('click', () => switchAnChart('monthly'));
  document.getElementById('anDailyBtn')?.addEventListener('click', () => switchAnChart('daily'));
  initAnalytics('all');
});

function switchAnChart(mode) {
  document.getElementById('anMonthlyBtn')?.classList.toggle('active', mode === 'monthly');
  document.getElementById('anDailyBtn')?.classList.toggle('active', mode === 'daily');
  if (!latestAnalytics) return;
  const series = mode === 'daily' ? latestAnalytics.dailyRevenue : latestAnalytics.revenueByMonth;
  renderRevenueChart('revenueChart', series?.labels || [], series?.values || []);
}

async function initAnalytics(range = 'all') {
  try {
    const data = await window.BillUI.fetchAPI(`/api/analytics?range=${encodeURIComponent(range)}`, {
      headers: window.BillUI.makeHeaders(false),
    });
    latestAnalytics = data;

    const elRev = document.getElementById('totalRevenue');
    const elGst = document.getElementById('totalGst');
    const elPend = document.getElementById('pendingCredit');
    const elBills = document.getElementById('totalBills');
    const elAvg = document.getElementById('avgSale');

    if (elRev) window.BillUI.animateCurrency(elRev, data.totalRevenue);
    if (elGst) window.BillUI.animateCurrency(elGst, data.totalGstCollected);
    if (elPend) window.BillUI.animateCurrency(elPend, data.pendingCreditAmount);
    if (elBills) elBills.textContent = Number(data.totalBills || 0).toLocaleString('en-IN');
    if (elAvg) window.BillUI.animateCurrency(elAvg, data.avgSale);

    renderTopCustomers(data.topCustomers || []);
    renderRevenueChart('revenueChart', data.revenueByMonth?.labels || [], data.revenueByMonth?.values || []);
    renderBarChart('topProductsChart', data.topProducts?.labels || [], data.topProducts?.values || []);
    renderDoughnutChart('paymentModeChart', data.paymentModes?.labels || [], data.paymentModes?.values || []);
  } catch (err) {
    console.error('Analytics load error:', err);
    window.BillUI.showToast(err.message || 'Unable to load analytics.', 'error');
  }
}

function renderTopCustomers(list) {
  const tbody = document.getElementById('topCustomersTbody');
  if (!tbody) return;
  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="3">${window.BillUI.emptyStateHtml('No customer invoices yet', 'Create invoices to populate customer analytics.')}</td></tr>`;
    return;
  }
  tbody.innerHTML = list
    .map(
      (c) => `
      <tr>
        <td class="ps-4">${window.BillUI.escapeHtml(c.name)}</td>
        <td class="font-mono text-center">${Number(c.invoices || 0)}</td>
        <td class="font-mono text-end pe-4 text-accent fw-semibold">${window.BillUI.formatINR(c.total)}</td>
      </tr>`
    )
    .join('');
}

function destroyIfExists(id) {
  if (chartInstances[id]) {
    chartInstances[id].destroy();
    delete chartInstances[id];
  }
}

function renderRevenueChart(canvasId, labels, dataPoints) {
  const el = document.getElementById(canvasId);
  if (!el || typeof Chart === 'undefined') return;
  destroyIfExists(canvasId);

  chartInstances[canvasId] = new Chart(el.getContext('2d'), {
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
          callbacks: { label: (ctx) => window.BillUI.formatINR(ctx.parsed.y) },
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
  const el = document.getElementById(canvasId);
  if (!el || typeof Chart === 'undefined') return;
  destroyIfExists(canvasId);

  chartInstances[canvasId] = new Chart(el.getContext('2d'), {
    type: 'bar',
    data: {
      labels: labels.length ? labels : ['No sales yet'],
      datasets: [
        {
          label: 'Units moved',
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
  const el = document.getElementById(canvasId);
  if (!el || typeof Chart === 'undefined') return;
  destroyIfExists(canvasId);

  chartInstances[canvasId] = new Chart(el.getContext('2d'), {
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
