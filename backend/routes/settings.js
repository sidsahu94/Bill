// backend/routes/settings.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const db = require('../db');
const auth = require('../middlewares/auth');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 1024 * 1024 },
});

const ALLOWED_TEMPLATES = new Set(['classic', 'executive', 'thermal']);

// 1. GET SETTINGS
router.get('/', auth, async (req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT name, gstin, address, invoice_template AS "invoiceTemplate", invoice_footer AS "invoiceFooter" FROM settings WHERE user_id = $1',
      [req.user.id]
    );
    const row = rows[0] || {};
    res.json({
      name: row.name || '',
      gstin: row.gstin || '',
      address: row.address || '',
      invoiceTemplate: row.invoiceTemplate || row.invoice_template || 'classic',
      invoiceFooter: row.invoiceFooter || row.invoice_footer || '',
    });
  } catch (err) {
    console.error('[SETTINGS] GET error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load business settings.' });
  }
});

// 2. UPDATE SETTINGS
router.post('/', auth, upload.none(), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim().slice(0, 150);
    const gstin = String(req.body?.gstin || '').trim().toUpperCase().slice(0, 30);
    const address = String(req.body?.address || '').trim().slice(0, 500);
    const rawTpl = String(req.body?.invoiceTemplate || 'classic').trim().toLowerCase();
    const invoiceTemplate = ALLOWED_TEMPLATES.has(rawTpl) ? rawTpl : 'classic';
    const invoiceFooter = String(req.body?.invoiceFooter || '').trim().slice(0, 250);

    await db.query(
      `INSERT INTO settings (user_id, name, gstin, address, invoice_template, invoice_footer)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id)
       DO UPDATE SET name = EXCLUDED.name, gstin = EXCLUDED.gstin, address = EXCLUDED.address, invoice_template = EXCLUDED.invoice_template, invoice_footer = EXCLUDED.invoice_footer`,
      [req.user.id, name, gstin, address, invoiceTemplate, invoiceFooter]
    );

    res.json({ success: true, message: 'Business details saved.' });
  } catch (err) {
    console.error('[SETTINGS] POST error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to update settings.' });
  }
});

// 3. EXPORT SYSTEM SNAPSHOT
router.get('/export', auth, async (req, res) => {
  try {
    const userId = req.user.id;
    const [products, customers, bills, settings] = await Promise.all([
      db.query('SELECT * FROM products WHERE user_id = $1 ORDER BY id ASC', [userId]),
      db.query('SELECT * FROM customers WHERE user_id = $1 ORDER BY id ASC', [userId]),
      db.query('SELECT * FROM bills WHERE user_id = $1 ORDER BY id ASC', [userId]),
      db.query('SELECT name, gstin, address, invoice_template AS "invoiceTemplate", invoice_footer AS "invoiceFooter" FROM settings WHERE user_id = $1', [userId]),
    ]);

    const backup = {
      version: 3,
      timestamp: new Date().toISOString(),
      products: products.rows,
      customers: customers.rows,
      bills: bills.rows,
      settings: settings.rows[0] || {},
    };

    res.header('Content-Type', 'application/json; charset=utf-8');
    res.attachment(`Bill_Snapshot_${new Date().toISOString().slice(0, 10)}.json`);
    res.send(JSON.stringify(backup, null, 2));
  } catch (err) {
    console.error('[SETTINGS] Export error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Export failed.' });
  }
});

// 4. RESTORE SNAPSHOT (ID-MAPPING ENGINE)
router.post('/import', auth, async (req, res) => {
  const userId = req.user.id;
  const body = req.body || {};
  const { products, customers, bills, settings = {} } = body;

  if (!Array.isArray(products) || !Array.isArray(customers) || !Array.isArray(bills)) {
    return res.status(400).json({
      error: 'VALIDATION',
      message: 'Snapshot must include products, customers, and bills arrays.',
    });
  }
  if (products.length > 5000 || customers.length > 5000 || bills.length > 10000) {
    return res.status(400).json({ error: 'VALIDATION', message: 'Snapshot exceeds maximum restore limits.' });
  }

  try {
    await db.withTransaction(async (tx) => {
      await tx.query('DELETE FROM inventory_logs WHERE user_id = $1', [userId]);
      await tx.query('DELETE FROM bills WHERE user_id = $1', [userId]);
      await tx.query('DELETE FROM products WHERE user_id = $1', [userId]);
      await tx.query('DELETE FROM customers WHERE user_id = $1', [userId]);

      if (settings && typeof settings === 'object' && (settings.name || settings.gstin || settings.address || settings.invoiceTemplate || settings.invoiceFooter)) {
        const tpl = ALLOWED_TEMPLATES.has(String(settings.invoiceTemplate || '').toLowerCase()) ? String(settings.invoiceTemplate).toLowerCase() : 'classic';
        await tx.query(
          `INSERT INTO settings (user_id, name, gstin, address, invoice_template, invoice_footer) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (user_id) DO UPDATE SET name = EXCLUDED.name, gstin = EXCLUDED.gstin, address = EXCLUDED.address, invoice_template = EXCLUDED.invoice_template, invoice_footer = EXCLUDED.invoice_footer`,
          [
            userId,
            String(settings.name || '').slice(0, 150),
            String(settings.gstin || '').slice(0, 30),
            String(settings.address || '').slice(0, 500),
            tpl,
            String(settings.invoiceFooter || '').slice(0, 250),
          ]
        );
      }

      const customerIdMap = {};
      for (const cust of customers) {
        const custRes = await tx.query(
          `INSERT INTO customers (user_id, name, email, contact, address, gstin)
           VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
          [
            userId,
            String(cust.name || 'Customer').slice(0, 150),
            String(cust.email || '').slice(0, 255),
            String(cust.contact || '').slice(0, 50),
            String(cust.address || '').slice(0, 500),
            String(cust.gstin || '').slice(0, 30),
          ]
        );
        if (cust.id !== undefined) customerIdMap[cust.id] = custRes.rows[0].id;
      }

      const productIdMap = {};
      const usedSkus = new Set();
      for (let i = 0; i < products.length; i++) {
        const prod = products[i];
        let sku = String(prod.sku || `SKU-${i + 1}`).trim().slice(0, 64);
        if (usedSkus.has(sku.toLowerCase())) {
          sku = `${sku.slice(0, 54)}-${i + 1}`;
        }
        usedSkus.add(sku.toLowerCase());

        const prodRes = await tx.query(
          `INSERT INTO products (user_id, name, sku, hsn, category, image_url, price, stock, gst, lowStockThreshold)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
          [
            userId,
            String(prod.name || 'Product').slice(0, 150),
            sku,
            String(prod.hsn || '').slice(0, 20),
            String(prod.category || 'General').slice(0, 80),
            String(prod.imageUrl || prod.image_url || '').slice(0, 200000),
            Math.max(0, Number(prod.price) || 0),
            Math.max(0, parseInt(prod.stock, 10) || 0),
            Math.min(100, Math.max(0, Number(prod.gst) || 0)),
            Math.max(0, parseInt(prod.lowstockthreshold ?? prod.lowStockThreshold ?? 10, 10) || 10),
          ]
        );
        if (prod.id !== undefined) productIdMap[prod.id] = prodRes.rows[0].id;
      }

      const usedInvs = new Set();
      for (let i = 0; i < bills.length; i++) {
        const bill = bills[i];
        const newCustomerId = bill.customer_id ? customerIdMap[bill.customer_id] || null : null;
        let items = [];
        try {
          items = typeof bill.items === 'string' ? JSON.parse(bill.items) : bill.items;
        } catch {
          items = [];
        }
        const remappedItems = (Array.isArray(items) ? items : []).map((item) => ({
          ...item,
          productId: productIdMap[item.productId] || item.productId,
        }));

        const snapshot = bill.customer_snapshot
          ? typeof bill.customer_snapshot === 'string'
            ? bill.customer_snapshot
            : JSON.stringify(bill.customer_snapshot)
          : null;

        let invNum = String(bill.invoicenumber || bill.invoiceNumber || `INV-RESTORED-${i + 1}`).slice(0, 64);
        if (usedInvs.has(invNum)) {
          invNum = `${invNum.slice(0, 54)}-${i + 1}`;
        }
        usedInvs.add(invNum);

        await tx.query(
          `INSERT INTO bills (user_id, invoiceNumber, customer_id, customer_snapshot, discount, discountType, taxType, paymentMethod, paymentStatus, notes, totalAmount, items, date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            userId,
            invNum,
            newCustomerId,
            snapshot,
            Math.max(0, Number(bill.discount) || 0),
            bill.discounttype || bill.discountType || 'flat',
            bill.taxtype || bill.taxType || 'CGST_SGST',
            bill.paymentmethod || bill.paymentMethod || 'Cash',
            bill.paymentstatus || bill.paymentStatus || 'Paid',
            String(bill.notes || '').slice(0, 500),
            Math.max(0, Number(bill.totalamount ?? bill.totalAmount) || 0),
            JSON.stringify(remappedItems),
            bill.date || new Date().toISOString(),
          ]
        );
      }
    });

    res.json({ success: true, message: 'Backup restored successfully.' });
  } catch (err) {
    console.error('[SETTINGS] Import Error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Import failed. Existing data was not modified.' });
  }
});

module.exports = router;
