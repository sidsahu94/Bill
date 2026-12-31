// backend/routes/customers.js
const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middlewares/auth');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parsePositiveInt(val) {
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function validateCustomerBody(body) {
  const name = String(body?.name || '').trim();
  const email = String(body?.email || '').trim().toLowerCase();
  const contact = String(body?.contact || '').trim();
  const address = String(body?.address || '').trim();
  const gstin = String(body?.gstin || '').trim().toUpperCase();

  if (!name || name.length > 150) return { error: 'Customer name is required (max 150 characters).' };
  if (email && (email.length > 255 || !EMAIL_REGEX.test(email))) {
    return { error: 'Invalid customer email format.' };
  }
  if (contact.length > 50) return { error: 'Contact number is too long (max 50 characters).' };
  if (gstin.length > 30) return { error: 'GSTIN is too long (max 30 characters).' };
  if (address.length > 500) return { error: 'Address is too long (max 500 characters).' };

  return { data: { name, email, contact, address, gstin } };
}

router.get('/', auth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    let sql = 'SELECT * FROM customers WHERE user_id = $1';
    const params = [req.user.id];
    if (search) {
      sql += ' AND (name ILIKE $2 OR email ILIKE $2 OR contact ILIKE $2 OR gstin ILIKE $2)';
      params.push(`%${search}%`);
    }
    sql += ' ORDER BY id DESC';

    const { rows } = await db.query(sql, params);
    res.json(rows);
  } catch (err) {
    console.error('[CUSTOMERS] GET error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load customers.' });
  }
});

router.get('/:id/summary', auth, async (req, res) => {
  try {
    const customerId = parsePositiveInt(req.params.id);
    if (!customerId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid customer ID.' });

    const { rows: custRows } = await db.query(
      'SELECT * FROM customers WHERE id = $1 AND user_id = $2',
      [customerId, req.user.id]
    );
    if (custRows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Customer not found.' });
    }

    const { rows: billRows } = await db.query(
      `SELECT id, invoiceNumber, totalAmount, paymentMethod, paymentStatus, taxType, date, items
       FROM bills
       WHERE user_id = $1 AND customer_id = $2
       ORDER BY date DESC, id DESC`,
      [req.user.id, customerId]
    );

    let totalSpent = 0;
    let pendingBalance = 0;
    const invoices = billRows.map((b) => {
      const total = Number(b.totalamount ?? b.totalAmount ?? 0);
      const status = b.paymentstatus || b.paymentStatus || 'Paid';
      totalSpent += total;
      if (status === 'Pending') pendingBalance += total;
      let items = [];
      try {
        items = typeof b.items === 'string' ? JSON.parse(b.items) : b.items;
      } catch {
        items = [];
      }
      return {
        id: b.id,
        invoiceNumber: b.invoicenumber || b.invoiceNumber,
        totalAmount: Math.round((total + Number.EPSILON) * 100) / 100,
        paymentMethod: b.paymentmethod || b.paymentMethod || 'Cash',
        paymentStatus: status,
        taxType: b.taxtype || b.taxType || 'CGST_SGST',
        date: b.date,
        itemCount: Array.isArray(items) ? items.length : 0,
      };
    });

    res.json({
      customer: custRows[0],
      totalSpent: Math.round((totalSpent + Number.EPSILON) * 100) / 100,
      pendingBalance: Math.round((pendingBalance + Number.EPSILON) * 100) / 100,
      invoiceCount: invoices.length,
      lastInvoiceDate: invoices[0]?.date || null,
      invoices,
    });
  } catch (err) {
    console.error('[CUSTOMERS] SUMMARY error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load customer purchase history.' });
  }
});

router.post('/', auth, async (req, res) => {
  try {
    const parsed = validateCustomerBody(req.body);
    if (parsed.error) return res.status(400).json({ error: 'VALIDATION', message: parsed.error });
    const { name, email, contact, address, gstin } = parsed.data;

    const { rows } = await db.query(
      `INSERT INTO customers (user_id, name, email, contact, address, gstin)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [req.user.id, name, email, contact, address, gstin]
    );
    res.status(201).json({ success: true, customer: rows[0], message: 'Customer saved.' });
  } catch (err) {
    console.error('[CUSTOMERS] POST error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to create customer.' });
  }
});

router.post('/bulk', auth, async (req, res) => {
  const list = req.body?.customers;
  if (!Array.isArray(list) || list.length === 0 || list.length > 500) {
    return res.status(400).json({ error: 'VALIDATION', message: 'Provide between 1 and 500 customers.' });
  }

  try {
    const summary = await db.withTransaction(async (tx) => {
      let created = 0;
      let skipped = 0;
      for (const raw of list) {
        const parsed = validateCustomerBody(raw);
        if (parsed.error) {
          skipped++;
          continue;
        }
        const { name, email, contact, address, gstin } = parsed.data;
        await tx.query(
          `INSERT INTO customers (user_id, name, email, contact, address, gstin)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [req.user.id, name, email, contact, address, gstin]
        );
        created++;
      }
      return { created, skipped };
    });
    res.status(201).json({ success: true, ...summary });
  } catch (err) {
    console.error('[CUSTOMERS] BULK error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Bulk customer import failed.' });
  }
});

router.put('/:id', auth, async (req, res) => {
  try {
    const customerId = parsePositiveInt(req.params.id);
    if (!customerId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid customer ID.' });

    const parsed = validateCustomerBody(req.body);
    if (parsed.error) return res.status(400).json({ error: 'VALIDATION', message: parsed.error });
    const { name, email, contact, address, gstin } = parsed.data;

    const { rows } = await db.query(
      `UPDATE customers
       SET name = $1, email = $2, contact = $3, address = $4, gstin = $5
       WHERE id = $6 AND user_id = $7
       RETURNING *`,
      [name, email, contact, address, gstin, customerId, req.user.id]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Customer not found.' });
    }
    res.json({ success: true, customer: rows[0], message: 'Customer updated.' });
  } catch (err) {
    console.error('[CUSTOMERS] PUT error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to update customer.' });
  }
});

router.delete('/:id', auth, async (req, res) => {
  try {
    const customerId = parsePositiveInt(req.params.id);
    if (!customerId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid customer ID.' });

    const { rows } = await db.query('DELETE FROM customers WHERE id = $1 AND user_id = $2 RETURNING id', [
      customerId,
      req.user.id,
    ]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Customer not found.' });
    }
    res.json({ success: true, message: 'Customer deleted.' });
  } catch (err) {
    console.error('[CUSTOMERS] DELETE error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to delete customer.' });
  }
});

module.exports = router;
