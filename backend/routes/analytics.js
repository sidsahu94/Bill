// backend/routes/analytics.js
const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middlewares/auth');

function exactRound(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function csvSafeCell(value) {
  const str = String(value ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function getCutoffDate(range) {
  const now = new Date();
  if (range === '30d') {
    now.setDate(now.getDate() - 30);
    return now;
  }
  if (range === '90d') {
    now.setDate(now.getDate() - 90);
    return now;
  }
  if (range === '12m') {
    now.setFullYear(now.getFullYear() - 1);
    return now;
  }
  return null;
}

// 1. MAIN ANALYTICS ROUTE (Supports ?range=30d|90d|12m|all)
router.get('/', auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const range = String(req.query.range || 'all');
    const cutoff = getCutoffDate(range);

    let billSql = `
      SELECT b.*, c.name AS customer_name
      FROM bills b
      LEFT JOIN customers c ON b.customer_id = c.id
      WHERE b.user_id = $1
    `;
    const billParams = [userId];
    if (cutoff) {
      billSql += ' AND b.date >= $2';
      billParams.push(cutoff.toISOString());
    }
    billSql += ' ORDER BY b.date DESC';

    const [{ rows: bills }, { rows: products }] = await Promise.all([
      db.query(billSql, billParams),
      db.query(
        'SELECT id, name, stock, lowstockthreshold AS "lowStockThreshold" FROM products WHERE user_id = $1',
        [userId]
      ),
    ]);

    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();

    let totalRevenue = 0;
    let todayRevenue = 0;
    let todayBills = 0;
    let currentMonthRevenue = 0;
    let lastMonthRevenue = 0;
    let totalTaxable = 0;
    let totalGstCollected = 0;
    let totalDiscounts = 0;
    let pendingCreditAmount = 0;
    let pendingCreditCount = 0;

    const todayKey = now.toISOString().slice(0, 10);
    const dayMap = new Map();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dk = d.toISOString().slice(0, 10);
      dayMap.set(dk, {
        label: d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
        total: 0,
      });
    }

    const monthMap = new Map();
    const productSalesMap = {};
    const paymentCount = {};
    const customerSpendMap = new Map();

    bills.forEach((b) => {
      const billDate = new Date(b.date);
      const validDate = !Number.isNaN(billDate.getTime());
      const bTotal = Number(b.totalamount ?? b.totalAmount ?? 0);
      const bDisc = Number(b.discount || 0);
      const payStatus = b.paymentstatus || b.paymentStatus || 'Paid';

      totalRevenue += bTotal;
      if (payStatus === 'Pending') {
        pendingCreditAmount += bTotal;
        pendingCreditCount += 1;
      }

      if (validDate) {
        const dayKey = billDate.toISOString().slice(0, 10);
        if (dayKey === todayKey) {
          todayRevenue += bTotal;
          todayBills += 1;
        }
        if (dayMap.has(dayKey)) {
          const dEntry = dayMap.get(dayKey);
          dEntry.total = exactRound(dEntry.total + bTotal);
        }

        const key = `${billDate.getFullYear()}-${String(billDate.getMonth() + 1).padStart(2, '0')}`;
        const label = billDate.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
        const existing = monthMap.get(key) || { label, total: 0 };
        existing.total = exactRound(existing.total + bTotal);
        monthMap.set(key, existing);

        if (billDate.getMonth() === currentMonth && billDate.getFullYear() === currentYear) {
          currentMonthRevenue += bTotal;
        } else if (
          (billDate.getMonth() === currentMonth - 1 && billDate.getFullYear() === currentYear) ||
          (currentMonth === 0 && billDate.getMonth() === 11 && billDate.getFullYear() === currentYear - 1)
        ) {
          lastMonthRevenue += bTotal;
        }
      }

      let items = [];
      try {
        items = typeof b.items === 'string' ? JSON.parse(b.items) : b.items;
      } catch {
        items = [];
      }

      let billSub = 0;
      let billGst = 0;
      if (Array.isArray(items)) {
        items.forEach((item) => {
          const qty = Number(item.qty || 0);
          const price = Number(item.price || 0);
          const gstPct = Number(item.gst || 0);
          const sub = price * qty;
          billSub += sub;
          billGst += sub * (gstPct / 100);
          productSalesMap[item.productId] = (productSalesMap[item.productId] || 0) + qty;
        });
      }
      totalTaxable += billSub;
      totalGstCollected += billGst;

      const discType = b.discounttype || b.discountType || 'flat';
      if (bDisc > 0) {
        const preDisc = billSub + billGst;
        totalDiscounts += discType === 'percentage' ? preDisc * (bDisc / 100) : bDisc;
      }

      const payMethod = b.paymentmethod || b.paymentMethod || 'Unknown';
      paymentCount[payMethod] = (paymentCount[payMethod] || 0) + 1;

      let custName = b.customer_name || '';
      if (!custName && b.customer_snapshot) {
        try {
          const snap = typeof b.customer_snapshot === 'string' ? JSON.parse(b.customer_snapshot) : b.customer_snapshot;
          custName = snap?.name || '';
        } catch {
          custName = '';
        }
      }
      if (custName) {
        const cur = customerSpendMap.get(custName) || { name: custName, invoices: 0, total: 0 };
        cur.invoices += 1;
        cur.total = exactRound(cur.total + bTotal);
        customerSpendMap.set(custName, cur);
      }
    });

    let growthPercent = 0;
    if (lastMonthRevenue > 0) {
      growthPercent = ((currentMonthRevenue - lastMonthRevenue) / lastMonthRevenue) * 100;
    } else if (currentMonthRevenue > 0) {
      growthPercent = 100;
    }

    const smartAlerts = [];
    const topProductsArr = [];

    products.forEach((p) => {
      const qtySold = productSalesMap[p.id] || 0;
      topProductsArr.push({ name: p.name, qty: qtySold });

      const threshold = Number(p.lowStockThreshold ?? p.lowstockthreshold ?? 10);
      const stock = Number(p.stock || 0);

      if (stock === 0) {
        smartAlerts.push({ type: 'danger', message: `${p.name} is out of stock.` });
      } else if (stock <= threshold) {
        smartAlerts.push({ type: 'warning', message: `${p.name} is low on stock (${stock} remaining).` });
      }
    });

    topProductsArr.sort((a, b) => b.qty - a.qty);
    const topCustomers = Array.from(customerSpendMap.values())
      .sort((a, b) => b.total - a.total)
      .slice(0, 5);

    const chronologicalMonths = Array.from(monthMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6);

    const recentBills = bills.slice(0, 5).map((b) => {
      let snap = null;
      if (!b.customer_name && b.customer_snapshot) {
        try {
          snap = typeof b.customer_snapshot === 'string' ? JSON.parse(b.customer_snapshot) : b.customer_snapshot;
        } catch {
          snap = null;
        }
      }
      return {
        id: b.id,
        invoiceNumber: b.invoicenumber || b.invoiceNumber,
        customerName: b.customer_name || snap?.name || 'Standard Walk-in',
        paymentMethod: b.paymentmethod || b.paymentMethod || 'Cash',
        paymentStatus: b.paymentstatus || b.paymentStatus || 'Paid',
        totalAmount: exactRound(Number(b.totalamount ?? b.totalAmount ?? 0)),
        date: b.date,
      };
    });

    res.json({
      range,
      totalRevenue: exactRound(totalRevenue),
      todayRevenue: exactRound(todayRevenue),
      todayBills,
      currentMonthRevenue: exactRound(currentMonthRevenue),
      growthPercent: growthPercent.toFixed(1),
      totalBills: bills.length,
      avgSale: bills.length ? exactRound(totalRevenue / bills.length) : 0,
      totalTaxable: exactRound(totalTaxable),
      totalGstCollected: exactRound(totalGstCollected),
      totalDiscounts: exactRound(totalDiscounts),
      pendingCreditAmount: exactRound(pendingCreditAmount),
      pendingCreditCount,
      recentBills,
      topCustomers,
      smartAlerts: smartAlerts.slice(0, 5),
      dailyRevenue: {
        labels: Array.from(dayMap.values()).map((d) => d.label),
        values: Array.from(dayMap.values()).map((d) => d.total),
      },
      revenueByMonth: {
        labels: chronologicalMonths.map(([, v]) => v.label),
        values: chronologicalMonths.map(([, v]) => v.total),
      },
      topProducts: {
        labels: topProductsArr.slice(0, 5).map((p) => p.name),
        values: topProductsArr.slice(0, 5).map((p) => p.qty),
      },
      paymentModes: {
        labels: Object.keys(paymentCount),
        values: Object.values(paymentCount),
      },
    });
  } catch (err) {
    console.error('[ANALYTICS] Engine error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to calculate analytics.' });
  }
});

// 2. CSV EXPORT REPORT ENGINE
router.get('/export', auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const { rows: bills } = await db.query(
      `SELECT b.invoicenumber AS "invoiceNumber", b.date, c.name AS "customerName",
              b.customer_snapshot AS "customerSnapshot",
              b.totalamount AS "totalAmount", b.paymentmethod AS "paymentMethod",
              b.paymentstatus AS "paymentStatus", b.taxtype AS "taxType",
              b.discount, b.discounttype AS "discountType"
       FROM bills b
       LEFT JOIN customers c ON b.customer_id = c.id
       WHERE b.user_id = $1
       ORDER BY b.date DESC`,
      [userId]
    );

    const lines = [
      'Invoice Number,Date,Customer Name,Payment Method,Payment Status,Tax Regime,Discount,Total Amount (Rs)',
    ];

    bills.forEach((b) => {
      const dateStr = new Date(b.date).toLocaleDateString('en-IN');
      let snapName = '';
      if (!b.customerName && b.customerSnapshot) {
        try {
          const parsed = typeof b.customerSnapshot === 'string' ? JSON.parse(b.customerSnapshot) : b.customerSnapshot;
          snapName = parsed?.name || '';
        } catch {
          snapName = '';
        }
      }
      const custName = b.customerName || snapName || 'Standard Walk-in';
      const tot = Number(b.totalAmount ?? b.totalamount ?? 0).toFixed(2);
      const disc = Number(b.discount || 0).toFixed(2);
      const meth = b.paymentMethod || b.paymentmethod || 'N/A';
      const pStatus = b.paymentStatus || b.paymentstatus || 'Paid';
      const tType = b.taxType || b.taxtype || 'CGST_SGST';
      const inv = b.invoiceNumber || b.invoicenumber || 'N/A';

      lines.push(
        [
          csvSafeCell(inv),
          csvSafeCell(dateStr),
          csvSafeCell(custName),
          csvSafeCell(meth),
          csvSafeCell(pStatus),
          csvSafeCell(tType),
          disc,
          tot,
        ].join(',')
      );
    });

    res.header('Content-Type', 'text/csv; charset=utf-8');
    res.attachment(`Ledger_Export_${new Date().toISOString().slice(0, 10)}.csv`);
    return res.send(lines.join('\n'));
  } catch (err) {
    console.error('[ANALYTICS EXPORT] error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to generate CSV export.' });
  }
});

// 3. GST TAX REGISTER & SLAB REPORT
function buildGstReportData(bills, taxTypeFilter = 'ALL') {
  const slabMap = new Map();
  const hsnMap = new Map();
  const invoiceRows = [];

  let taxableValue = 0;
  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  let grandTotal = 0;
  let b2bCount = 0;
  let b2cCount = 0;

  bills.forEach((b) => {
    const tType = b.taxtype || b.taxType || 'CGST_SGST';
    if (taxTypeFilter !== 'ALL' && tType !== taxTypeFilter) return;

    let items = [];
    try {
      items = typeof b.items === 'string' ? JSON.parse(b.items) : b.items;
    } catch {
      items = [];
    }
    if (!Array.isArray(items)) items = [];

    let snap = null;
    if (b.customer_snapshot) {
      try {
        snap = typeof b.customer_snapshot === 'string' ? JSON.parse(b.customer_snapshot) : b.customer_snapshot;
      } catch {
        snap = null;
      }
    }
    const custName = b.customer_name || snap?.name || 'Standard Walk-in';
    const custGstin = b.customer_gstin || snap?.gstin || '';
    if (custGstin) b2bCount += 1;
    else b2cCount += 1;

    let billTaxable = 0;
    let billCgst = 0;
    let billSgst = 0;
    let billIgst = 0;

    items.forEach((item) => {
      const qty = Number(item.qty || 0);
      const price = Number(item.price || 0);
      const gstRate = exactRound(Number(item.gst || 0));
      const sub = exactRound(qty * price);
      const tax = exactRound(sub * (gstRate / 100));
      const isIgst = tType === 'IGST';
      const cgst = isIgst ? 0 : exactRound(tax / 2);
      const sgst = isIgst ? 0 : exactRound(tax - cgst);
      const igst = isIgst ? tax : 0;

      billTaxable += sub;
      billCgst += cgst;
      billSgst += sgst;
      billIgst += igst;

      const slabKey = String(gstRate);
      const slab = slabMap.get(slabKey) || { rate: gstRate, taxable: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0, gross: 0 };
      slab.taxable = exactRound(slab.taxable + sub);
      slab.cgst = exactRound(slab.cgst + cgst);
      slab.sgst = exactRound(slab.sgst + sgst);
      slab.igst = exactRound(slab.igst + igst);
      slab.totalTax = exactRound(slab.totalTax + tax);
      slab.gross = exactRound(slab.gross + sub + tax);
      slabMap.set(slabKey, slab);

      const hsnCode = String(item.hsn || 'UNCLASSIFIED').trim() || 'UNCLASSIFIED';
      const hsnEntry = hsnMap.get(hsnCode) || {
        hsn: hsnCode,
        description: item.name || hsnCode,
        qty: 0,
        taxable: 0,
        taxAmount: 0,
        totalValue: 0,
      };
      hsnEntry.qty += qty;
      hsnEntry.taxable = exactRound(hsnEntry.taxable + sub);
      hsnEntry.taxAmount = exactRound(hsnEntry.taxAmount + tax);
      hsnEntry.totalValue = exactRound(hsnEntry.totalValue + sub + tax);
      hsnMap.set(hsnCode, hsnEntry);
    });

    const billTotal = exactRound(Number(b.totalamount ?? b.totalAmount ?? 0));
    taxableValue = exactRound(taxableValue + billTaxable);
    totalCgst = exactRound(totalCgst + billCgst);
    totalSgst = exactRound(totalSgst + billSgst);
    totalIgst = exactRound(totalIgst + billIgst);
    grandTotal = exactRound(grandTotal + billTotal);

    invoiceRows.push({
      id: b.id,
      invoiceNumber: b.invoicenumber || b.invoiceNumber,
      date: b.date,
      customerName: custName,
      customerGstin: custGstin,
      taxType: tType,
      taxable: exactRound(billTaxable),
      cgst: exactRound(billCgst),
      sgst: exactRound(billSgst),
      igst: exactRound(billIgst),
      totalTax: exactRound(billCgst + billSgst + billIgst),
      totalAmount: billTotal,
      paymentStatus: b.paymentstatus || b.paymentStatus || 'Paid',
    });
  });

  return {
    summary: {
      totalInvoices: invoiceRows.length,
      taxableValue,
      totalCgst,
      totalSgst,
      totalIgst,
      totalTax: exactRound(totalCgst + totalSgst + totalIgst),
      grandTotal,
      b2bCount,
      b2cCount,
    },
    slabs: Array.from(slabMap.values()).sort((a, b) => a.rate - b.rate),
    hsnSummary: Array.from(hsnMap.values()).sort((a, b) => b.totalValue - a.totalValue),
    invoices: invoiceRows,
  };
}

async function fetchBillsForGst(userId, fromDate, toDate) {
  let sql = `
    SELECT b.*, c.name AS customer_name, c.gstin AS customer_gstin
    FROM bills b
    LEFT JOIN customers c ON b.customer_id = c.id
    WHERE b.user_id = $1
  `;
  const params = [userId];
  let idx = 2;

  if (fromDate && /^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
    sql += ` AND DATE(b.date) >= $${idx}`;
    params.push(fromDate);
    idx++;
  }
  if (toDate && /^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
    sql += ` AND DATE(b.date) <= $${idx}`;
    params.push(toDate);
    idx++;
  }
  sql += ' ORDER BY b.date DESC, b.id DESC';
  const { rows } = await db.query(sql, params);
  return rows;
}

router.get('/gst-report', auth, async (req, res) => {
  try {
    const fromDate = String(req.query.from || '').trim();
    const toDate = String(req.query.to || '').trim();
    const taxType = String(req.query.taxType || 'ALL').trim();
    const bills = await fetchBillsForGst(req.user.id, fromDate, toDate);
    res.json(buildGstReportData(bills, taxType));
  } catch (err) {
    console.error('[ANALYTICS GST REPORT] error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to generate GST report.' });
  }
});

router.get('/gst-export', auth, async (req, res) => {
  try {
    const fromDate = String(req.query.from || '').trim();
    const toDate = String(req.query.to || '').trim();
    const taxType = String(req.query.taxType || 'ALL').trim();
    const bills = await fetchBillsForGst(req.user.id, fromDate, toDate);
    const report = buildGstReportData(bills, taxType);

    const lines = [
      'Invoice Number,Date,Customer Name,Customer GSTIN,Tax Regime,Taxable Value (Rs),CGST (Rs),SGST (Rs),IGST (Rs),Total Tax (Rs),Invoice Total (Rs),Status',
    ];

    report.invoices.forEach((inv) => {
      lines.push(
        [
          csvSafeCell(inv.invoiceNumber),
          csvSafeCell(new Date(inv.date).toLocaleDateString('en-IN')),
          csvSafeCell(inv.customerName),
          csvSafeCell(inv.customerGstin || '-'),
          csvSafeCell(inv.taxType),
          inv.taxable.toFixed(2),
          inv.cgst.toFixed(2),
          inv.sgst.toFixed(2),
          inv.igst.toFixed(2),
          inv.totalTax.toFixed(2),
          inv.totalAmount.toFixed(2),
          csvSafeCell(inv.paymentStatus),
        ].join(',')
      );
    });

    res.header('Content-Type', 'text/csv; charset=utf-8');
    res.attachment(`GST_Register_${new Date().toISOString().slice(0, 10)}.csv`);
    return res.send(lines.join('\n'));
  } catch (err) {
    console.error('[ANALYTICS GST EXPORT] error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to export GST register.' });
  }
});

module.exports = router;
