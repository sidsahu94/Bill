// backend/routes/billing.js
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../db');
const auth = require('../middlewares/auth');

const ALLOWED_PAYMENT_METHODS = new Set(['UPI', 'Card', 'Cash', 'Credit']);
const ALLOWED_DISCOUNT_TYPES = new Set(['flat', 'percentage']);
const ALLOWED_TAX_TYPES = new Set(['CGST_SGST', 'IGST']);
const ALLOWED_PAYMENT_STATUSES = new Set(['Paid', 'Pending']);

function exactRound(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}

function parsePositiveInt(val) {
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function parseJsonField(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val !== 'string') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function generateInvoiceNumber() {
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `INV-${dateStr}-${rand}`;
}

function formatBillRow(bill) {
  const parsedItems = parseJsonField(bill.items, []);
  const snapshot = parseJsonField(bill.customer_snapshot, null);
  const customer = bill.customer_name
    ? {
        name: bill.customer_name,
        contact: bill.customer_contact,
        email: bill.customer_email,
        gstin: bill.customer_gstin,
        address: bill.customer_address,
      }
    : snapshot;

  return {
    id: bill.id,
    invoiceNumber: bill.invoicenumber || bill.invoiceNumber,
    totalAmount: Number(bill.totalamount ?? bill.totalAmount ?? 0),
    paymentMethod: bill.paymentmethod || bill.paymentMethod || 'Cash',
    paymentStatus: bill.paymentstatus || bill.paymentStatus || 'Paid',
    taxType: bill.taxtype || bill.taxType || 'CGST_SGST',
    notes: bill.notes || '',
    discount: Number(bill.discount || 0),
    discountType: bill.discounttype || bill.discountType || 'flat',
    date: bill.date,
    items: Array.isArray(parsedItems) ? parsedItems : [],
    customer_id: bill.customer_id,
    customer,
  };
}

// 1. GET LEDGER (PAGINATED & FILTERED)
router.get('/', auth, async (req, res) => {
  try {
    const rawPage = Number(req.query.page || 1);
    const rawLimit = Number(req.query.limit || 50);
    const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
    const offset = (page - 1) * limit;

    const search = String(req.query.search || '').trim();
    const date = String(req.query.date || '').trim();
    const payment = String(req.query.payment || '').trim();
    const status = String(req.query.status || '').trim();

    let baseQuery = `
      FROM bills b
      LEFT JOIN customers c ON b.customer_id = c.id
      WHERE b.user_id = $1
    `;
    const params = [req.user.id];
    let paramIdx = 2;

    if (search) {
      baseQuery += ` AND (b.invoiceNumber ILIKE $${paramIdx} OR c.name ILIKE $${paramIdx})`;
      params.push(`%${search}%`);
      paramIdx++;
    }

    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      baseQuery += ` AND DATE(b.date) = $${paramIdx}`;
      params.push(date);
      paramIdx++;
    }

    if (payment && ALLOWED_PAYMENT_METHODS.has(payment)) {
      baseQuery += ` AND b.paymentMethod = $${paramIdx}`;
      params.push(payment);
      paramIdx++;
    }

    if (status && ALLOWED_PAYMENT_STATUSES.has(status)) {
      baseQuery += ` AND COALESCE(b.paymentStatus, 'Paid') = $${paramIdx}`;
      params.push(status);
      paramIdx++;
    }

    const { rows: countRows } = await db.query(`SELECT COUNT(*) AS count ${baseQuery}`, params);
    const totalItems = parseInt(countRows[0].count, 10) || 0;

    const dataQuery = `
      SELECT b.*,
             c.name AS customer_name, c.contact AS customer_contact,
             c.email AS customer_email, c.gstin AS customer_gstin,
             c.address AS customer_address
      ${baseQuery}
      ORDER BY b.date DESC, b.id DESC
      LIMIT $${paramIdx} OFFSET $${paramIdx + 1}
    `;
    const { rows } = await db.query(dataQuery, [...params, limit, offset]);

    res.json({
      data: rows.map(formatBillRow),
      pagination: {
        total: totalItems,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(totalItems / limit)),
        hasMore: offset + rows.length < totalItems,
      },
    });
  } catch (err) {
    console.error('[BILLING] GET error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to fetch invoices.' });
  }
});

// 2. GET SINGLE INVOICE
router.get('/:id', auth, async (req, res) => {
  try {
    const billId = parsePositiveInt(req.params.id);
    if (!billId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid invoice ID.' });

    const { rows } = await db.query(
      `SELECT b.*,
              c.name AS customer_name, c.contact AS customer_contact,
              c.email AS customer_email, c.gstin AS customer_gstin,
              c.address AS customer_address
       FROM bills b
       LEFT JOIN customers c ON b.customer_id = c.id
       WHERE b.id = $1 AND b.user_id = $2`,
      [billId, req.user.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'NOT_FOUND', message: 'Invoice not found.' });
    res.json(formatBillRow(rows[0]));
  } catch (err) {
    console.error('[BILLING] GET/:id error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load invoice.' });
  }
});

// 3. CREATE INVOICE (TRANSACTIONAL + IDEMPOTENT)
router.post('/create', auth, async (req, res) => {
  try {
    const body = req.body || {};
    const items = body.items;
    if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Between 1 and 200 line items are required.' });
    }

    const paymentMethod = body.paymentMethod === undefined ? 'Cash' : body.paymentMethod;
    if (!ALLOWED_PAYMENT_METHODS.has(paymentMethod)) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Invalid payment method.' });
    }

    const discountType = body.discountType === undefined ? 'flat' : body.discountType;
    if (!ALLOWED_DISCOUNT_TYPES.has(discountType)) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Invalid discount type.' });
    }

    const taxType = body.taxType === undefined ? 'CGST_SGST' : body.taxType;
    if (!ALLOWED_TAX_TYPES.has(taxType)) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Invalid tax regime (CGST_SGST or IGST).' });
    }

    const defaultStatus = paymentMethod === 'Credit' ? 'Pending' : 'Paid';
    const paymentStatus = body.paymentStatus === undefined ? defaultStatus : body.paymentStatus;
    if (!ALLOWED_PAYMENT_STATUSES.has(paymentStatus)) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Invalid payment status.' });
    }

    const notes = String(body.notes || '').trim().slice(0, 500);
    const idempotencyKeyRaw = req.headers['idempotency-key'] || body.idempotencyKey;
    const idempotencyKey = idempotencyKeyRaw ? String(idempotencyKeyRaw).trim().slice(0, 128) : null;

    const discountRaw = body.discount === undefined || body.discount === '' ? 0 : Number(body.discount);
    if (!Number.isFinite(discountRaw) || discountRaw < 0) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Discount must be zero or positive.' });
    }
    const discInput = exactRound(discountRaw);

    const invoiceNumber = String(body.invoiceNumber || generateInvoiceNumber()).trim();
    if (!invoiceNumber || invoiceNumber.length > 64) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Invalid invoice number.' });
    }

    let customerId = null;
    if (body.customerId !== undefined && body.customerId !== null && body.customerId !== '') {
      customerId = parsePositiveInt(body.customerId);
      if (!customerId) {
        return res.status(400).json({ error: 'VALIDATION', message: 'Invalid customer ID.' });
      }
    }

    const qtyByProduct = new Map();
    const normalizedInputs = [];
    for (const rawItem of items) {
      const productId = parsePositiveInt(rawItem?.productId);
      const qty = Number(rawItem?.qty ?? rawItem?.quantity);
      let customGst = null;
      if (rawItem?.gst !== undefined && rawItem?.gst !== null && rawItem?.gst !== '') {
        customGst = Number(rawItem.gst);
        if (!Number.isFinite(customGst) || customGst < 0 || customGst > 100) {
          return res.status(400).json({ error: 'VALIDATION', message: 'Custom GST rate must be between 0% and 100%.' });
        }
        customGst = exactRound(customGst);
      }
      if (!productId) {
        return res.status(400).json({ error: 'VALIDATION', message: 'Each item must specify a valid product.' });
      }
      if (!Number.isInteger(qty) || qty <= 0 || qty > 100000) {
        return res.status(400).json({ error: 'VALIDATION', message: 'Quantity must be a positive whole number.' });
      }
      qtyByProduct.set(productId, (qtyByProduct.get(productId) || 0) + qty);
      normalizedInputs.push({ productId, qty, customGst });
    }

    const txResult = await db.withTransaction(async (tx) => {
      // Idempotency replay protection
      if (idempotencyKey) {
        const { rows: existingIdem } = await tx.query(
          `SELECT b.*,
                  c.name AS customer_name, c.contact AS customer_contact,
                  c.email AS customer_email, c.gstin AS customer_gstin,
                  c.address AS customer_address
           FROM bills b
           LEFT JOIN customers c ON b.customer_id = c.id
           WHERE b.user_id = $1 AND b.idempotency_key = $2`,
          [req.user.id, idempotencyKey]
        );
        if (existingIdem.length > 0) {
          return { replayed: true, bill: formatBillRow(existingIdem[0]) };
        }
      }

      const { rows: dupInv } = await tx.query(
        'SELECT id FROM bills WHERE user_id = $1 AND invoiceNumber = $2',
        [req.user.id, invoiceNumber]
      );
      if (dupInv.length > 0) {
        const err = new Error('Invoice number already exists.');
        err.statusCode = 409;
        throw err;
      }

      let customerSnapshot = null;
      if (customerId) {
        const { rows: custRows } = await tx.query(
          'SELECT id, name, email, contact, gstin, address FROM customers WHERE id = $1 AND user_id = $2',
          [customerId, req.user.id]
        );
        if (custRows.length === 0) {
          const err = new Error('Selected customer was not found.');
          err.statusCode = 404;
          throw err;
        }
        const c = custRows[0];
        customerSnapshot = {
          name: c.name,
          email: c.email,
          contact: c.contact,
          gstin: c.gstin,
          address: c.address,
        };
      }

      const sortedIds = Array.from(qtyByProduct.keys()).sort((a, b) => a - b);
      const productMap = new Map();
      const nowIso = new Date().toISOString();

      for (const pid of sortedIds) {
        const { rows: prodRows } = await tx.query(
          'SELECT * FROM products WHERE id = $1 AND user_id = $2 FOR UPDATE',
          [pid, req.user.id]
        );
        const product = prodRows[0];
        if (!product) {
          const err = new Error(`Product ID ${pid} was not found.`);
          err.statusCode = 404;
          throw err;
        }
        const needed = qtyByProduct.get(pid);
        const currentStock = Number(product.stock || 0);
        if (currentStock < needed) {
          const err = new Error(`Insufficient stock for ${product.name} (available: ${currentStock}).`);
          err.statusCode = 400;
          throw err;
        }
        const nextStock = currentStock - needed;
        await tx.query('UPDATE products SET stock = $1 WHERE id = $2 AND user_id = $3', [
          nextStock,
          pid,
          req.user.id,
        ]);
        await tx.query(
          `INSERT INTO inventory_logs (user_id, product_id, product_name, change_amount, balance_after, reason, reference_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [req.user.id, pid, product.name, -needed, nextStock, 'Invoice sale', invoiceNumber, nowIso]
        );
        productMap.set(pid, product);
      }

      let grandTotal = 0;
      const finalItems = [];
      for (const entry of normalizedInputs) {
        const product = productMap.get(entry.productId);
        const unitPrice = exactRound(product.price);
        const gstPct = entry.customGst !== null ? entry.customGst : exactRound(product.gst);
        const subtotal = exactRound(unitPrice * entry.qty);
        const gstAmount = exactRound(subtotal * (gstPct / 100));
        const lineTotal = exactRound(subtotal + gstAmount);
        grandTotal = exactRound(grandTotal + lineTotal);

        finalItems.push({
          productId: product.id,
          name: product.name,
          sku: product.sku,
          hsn: product.hsn || '',
          price: unitPrice,
          gst: gstPct,
          qty: entry.qty,
        });
      }

      if (discInput > 0) {
        if (discountType === 'percentage') {
          if (discInput > 100) {
            const err = new Error('Percentage discount cannot exceed 100%.');
            err.statusCode = 400;
            throw err;
          }
          grandTotal = exactRound(grandTotal - grandTotal * (discInput / 100));
        } else {
          if (discInput > grandTotal) {
            const err = new Error('Flat discount cannot exceed invoice total.');
            err.statusCode = 400;
            throw err;
          }
          grandTotal = exactRound(grandTotal - discInput);
        }
      }
      grandTotal = exactRound(Math.max(0, grandTotal));

      const { rows: inserted } = await tx.query(
        `INSERT INTO bills (user_id, invoiceNumber, customer_id, customer_snapshot, discount, discountType, taxType, paymentMethod, paymentStatus, notes, idempotency_key, totalAmount, items, date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING *`,
        [
          req.user.id,
          invoiceNumber,
          customerId,
          customerSnapshot ? JSON.stringify(customerSnapshot) : null,
          discInput,
          discountType,
          taxType,
          paymentMethod,
          paymentStatus,
          notes,
          idempotencyKey,
          grandTotal,
          JSON.stringify(finalItems),
          nowIso,
        ]
      );

      const row = inserted[0];
      return {
        replayed: false,
        bill: formatBillRow({
          ...row,
          customer_name: customerSnapshot?.name,
          customer_contact: customerSnapshot?.contact,
          customer_email: customerSnapshot?.email,
          customer_gstin: customerSnapshot?.gstin,
          customer_address: customerSnapshot?.address,
        }),
      };
    });

    res.status(txResult.replayed ? 200 : 201).json({
      success: true,
      replayed: txResult.replayed,
      bill: txResult.bill,
      message: txResult.replayed ? 'Invoice already processed.' : 'Invoice saved.',
    });
  } catch (err) {
    const status = err.statusCode || 400;
    console.error('[BILLING] Transaction Error:', err.message);
    res.status(status).json({ error: 'TRANSACTION_FAILED', message: err.message });
  }
});

// 4. UPDATE PAYMENT STATUS (MARK CREDIT AS PAID / PENDING)
router.patch('/:id/status', auth, async (req, res) => {
  try {
    const billId = parsePositiveInt(req.params.id);
    if (!billId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid invoice ID.' });

    const paymentStatus = String(req.body?.paymentStatus || '').trim();
    if (!ALLOWED_PAYMENT_STATUSES.has(paymentStatus)) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Status must be Paid or Pending.' });
    }

    const { rows } = await db.query(
      'UPDATE bills SET paymentStatus = $1 WHERE id = $2 AND user_id = $3 RETURNING id, paymentStatus',
      [paymentStatus, billId, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Invoice not found.' });
    }

    res.json({ success: true, paymentStatus, message: `Invoice marked as ${paymentStatus}.` });
  } catch (err) {
    console.error('[BILLING] Status update error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to update invoice status.' });
  }
});

// 5. VOID INVOICE
router.delete('/:id', auth, async (req, res) => {
  try {
    const billId = parsePositiveInt(req.params.id);
    if (!billId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid invoice ID.' });

    const voided = await db.withTransaction(async (tx) => {
      const { rows } = await tx.query(
        'SELECT id, invoiceNumber, items FROM bills WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [billId, req.user.id]
      );
      const bill = rows[0];
      if (!bill) return false;

      const invNum = bill.invoicenumber || bill.invoiceNumber || `ID-${billId}`;
      const items = parseJsonField(bill.items, []);
      const nowIso = new Date().toISOString();

      if (Array.isArray(items)) {
        for (const item of items) {
          const pid = parsePositiveInt(item?.productId);
          const qty = Number(item?.qty);
          if (pid && Number.isInteger(qty) && qty > 0) {
            const { rows: prodRows } = await tx.query(
              'SELECT id, name, stock FROM products WHERE id = $1 AND user_id = $2 FOR UPDATE',
              [pid, req.user.id]
            );
            if (prodRows.length > 0) {
              const nextStock = Number(prodRows[0].stock || 0) + qty;
              await tx.query('UPDATE products SET stock = $1 WHERE id = $2 AND user_id = $3', [
                nextStock,
                pid,
                req.user.id,
              ]);
              await tx.query(
                `INSERT INTO inventory_logs (user_id, product_id, product_name, change_amount, balance_after, reason, reference_id, created_at)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [req.user.id, pid, prodRows[0].name, qty, nextStock, 'Invoice voided', invNum, nowIso]
              );
            }
          }
        }
      }

      await tx.query('DELETE FROM bills WHERE id = $1 AND user_id = $2', [billId, req.user.id]);
      return true;
    });

    if (!voided) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Invoice not found.' });
    }

    res.json({ success: true, message: 'Invoice voided and stock restored.' });
  } catch (err) {
    console.error('[BILLING] Delete error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to void invoice.' });
  }
});

module.exports = router;
