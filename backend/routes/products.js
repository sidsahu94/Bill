// backend/routes/products.js
const express = require('express');
const router = express.Router();
const db = require('../db');
const auth = require('../middlewares/auth');

function parsePositiveInt(val) {
  const num = Number(val);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function sanitizeImageUrl(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length <= 200000) {
    return s;
  }
  if (/^\/icons\/[a-zA-Z0-9._-]+$/.test(s)) {
    return s;
  }
  return null;
}

function normalizeProduct(row) {
  return {
    id: row.id,
    user_id: row.user_id,
    name: row.name,
    sku: row.sku,
    hsn: row.hsn || '',
    category: row.category || 'General',
    imageUrl: row.image_url || '',
    price: Number(row.price || 0),
    stock: Number(row.stock || 0),
    gst: Number(row.gst || 0),
    lowStockThreshold: Number(row.lowstockthreshold ?? row.lowStockThreshold ?? 10),
  };
}

function validateProductBody(body) {
  const name = String(body?.name || '').trim();
  const sku = String(body?.sku || '').trim();
  const hsn = String(body?.hsn || '').trim().toUpperCase();
  const category = String(body?.category || 'General').trim() || 'General';
  const imageUrl = sanitizeImageUrl(body?.imageUrl ?? body?.image_url);
  const price = body?.price === undefined || body?.price === '' ? 0 : Number(body.price);
  const stock = body?.stock === undefined || body?.stock === '' ? 0 : Number(body.stock);
  const gst = body?.gst === undefined || body?.gst === '' ? 0 : Number(body.gst);
  const lowStockThreshold =
    body?.lowStockThreshold === undefined || body?.lowStockThreshold === '' ? 10 : Number(body.lowStockThreshold);

  if (!name || name.length > 150) return { error: 'Product name is required (max 150 characters).' };
  if (!sku || sku.length > 64) return { error: 'SKU is required (max 64 characters).' };
  if (hsn.length > 20) return { error: 'HSN/SAC code must be 20 characters or less.' };
  if (category.length > 80) return { error: 'Category must be 80 characters or less.' };
  if (imageUrl === null) return { error: 'Product image must be a PNG, JPEG, or WebP upload (max 150 KB).' };
  if (!Number.isFinite(price) || price < 0) return { error: 'Price must be a non-negative number.' };
  if (!Number.isInteger(stock) || stock < 0) return { error: 'Stock must be a non-negative whole number.' };
  if (!Number.isFinite(gst) || gst < 0 || gst > 100) return { error: 'GST must be between 0% and 100%.' };
  if (!Number.isInteger(lowStockThreshold) || lowStockThreshold < 0) {
    return { error: 'Low stock threshold must be a non-negative whole number.' };
  }

  return {
    data: {
      name,
      sku,
      hsn,
      category,
      imageUrl,
      price: Math.round((price + Number.EPSILON) * 100) / 100,
      stock,
      gst: Math.round((gst + Number.EPSILON) * 100) / 100,
      lowStockThreshold,
    },
  };
}

// Get all products for user (supports optional ?search=, ?category=, and ?lowStockOnly=true)
router.get('/', auth, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const category = String(req.query.category || '').trim();
    const lowStockOnly = req.query.lowStockOnly === 'true';

    let sql = 'SELECT * FROM products WHERE user_id = $1';
    const params = [req.user.id];
    let pIdx = 2;

    if (search) {
      sql += ` AND (name ILIKE $${pIdx} OR sku ILIKE $${pIdx} OR hsn ILIKE $${pIdx} OR category ILIKE $${pIdx})`;
      params.push(`%${search}%`);
      pIdx++;
    }
    if (category) {
      sql += ` AND LOWER(COALESCE(category, 'General')) = LOWER($${pIdx})`;
      params.push(category);
      pIdx++;
    }
    if (lowStockOnly) {
      sql += ' AND stock <= COALESCE(lowStockThreshold, 10)';
    }
    sql += ' ORDER BY id DESC';

    const { rows } = await db.query(sql, params);
    res.json(rows.map(normalizeProduct));
  } catch (err) {
    console.error('[PRODUCTS] GET error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to load products.' });
  }
});

// Get inventory audit logs
router.get('/logs', auth, async (req, res) => {
  try {
    const rawLimit = Number(req.query.limit || 100);
    const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 250) : 100;
    const { rows } = await db.query(
      `SELECT id, product_id, product_name, change_amount, balance_after, reason, reference_id, created_at
       FROM inventory_logs
       WHERE user_id = $1
       ORDER BY id DESC
       LIMIT $2`,
      [req.user.id, limit]
    );
    res.json(rows);
  } catch (err) {
    console.error('[PRODUCTS] LOGS error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to fetch inventory audit logs.' });
  }
});

// Create product
router.post('/', auth, async (req, res) => {
  try {
    const parsed = validateProductBody(req.body);
    if (parsed.error) return res.status(400).json({ error: 'VALIDATION', message: parsed.error });
    const { name, sku, hsn, category, imageUrl, price, stock, gst, lowStockThreshold } = parsed.data;

    const product = await db.withTransaction(async (tx) => {
      const { rows: dup } = await tx.query(
        'SELECT id FROM products WHERE user_id = $1 AND LOWER(sku) = LOWER($2)',
        [req.user.id, sku]
      );
      if (dup.length > 0) {
        const err = new Error('A product with this SKU already exists.');
        err.statusCode = 409;
        err.code = 'DUPLICATE_SKU';
        throw err;
      }

      const { rows } = await tx.query(
        `INSERT INTO products (user_id, name, sku, hsn, category, image_url, price, stock, gst, lowStockThreshold)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING *`,
        [req.user.id, name, sku, hsn, category, imageUrl, price, stock, gst, lowStockThreshold]
      );
      const created = normalizeProduct(rows[0]);

      if (stock > 0) {
        await tx.query(
          `INSERT INTO inventory_logs (user_id, product_id, product_name, change_amount, balance_after, reason, reference_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [req.user.id, created.id, created.name, stock, stock, 'Initial stock', created.sku, new Date().toISOString()]
        );
      }

      return created;
    });

    res.status(201).json({ success: true, product, message: 'Product saved.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.code || 'CONFLICT', message: err.message });
    }
    console.error('[PRODUCTS] POST error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to create product.' });
  }
});

// Bulk CSV Import (Single Atomic Transaction)
router.post('/bulk', auth, async (req, res) => {
  const items = req.body?.products;
  if (!Array.isArray(items) || items.length === 0 || items.length > 500) {
    return res.status(400).json({ error: 'VALIDATION', message: 'Provide between 1 and 500 products.' });
  }

  try {
    const result = await db.withTransaction(async (tx) => {
      const { rows: existingRows } = await tx.query('SELECT LOWER(sku) AS sku FROM products WHERE user_id = $1', [
        req.user.id,
      ]);
      const seenSkus = new Set(existingRows.map((r) => r.sku));

      let created = 0;
      let skipped = 0;
      const nowIso = new Date().toISOString();

      for (const raw of items) {
        const parsed = validateProductBody(raw);
        if (parsed.error) {
          skipped++;
          continue;
        }
        const { name, sku, hsn, category, price, stock, gst, lowStockThreshold } = parsed.data;
        if (seenSkus.has(sku.toLowerCase())) {
          skipped++;
          continue;
        }
        seenSkus.add(sku.toLowerCase());

        const { rows } = await tx.query(
          `INSERT INTO products (user_id, name, sku, hsn, category, price, stock, gst, lowStockThreshold)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id`,
          [req.user.id, name, sku, hsn, category, price, stock, gst, lowStockThreshold]
        );
        created++;

        if (stock > 0) {
          await tx.query(
            `INSERT INTO inventory_logs (user_id, product_id, product_name, change_amount, balance_after, reason, reference_id, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [req.user.id, rows[0].id, name, stock, stock, 'Bulk CSV import', sku, nowIso]
          );
        }
      }
      return { created, skipped };
    });

    res.status(201).json({ success: true, ...result });
  } catch (err) {
    console.error('[PRODUCTS] BULK error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Bulk import failed.' });
  }
});

// Stock Adjustment Endpoint
router.post('/:id/adjust', auth, async (req, res) => {
  const productId = parsePositiveInt(req.params.id);
  if (!productId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid product ID.' });

  const delta = Number(req.body?.delta);
  const reason = String(req.body?.reason || 'Manual adjustment').trim().slice(0, 120);
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) {
    return res.status(400).json({ error: 'VALIDATION', message: 'Stock adjustment must be a non-zero integer.' });
  }

  try {
    const updated = await db.withTransaction(async (tx) => {
      const { rows } = await tx.query('SELECT * FROM products WHERE id = $1 AND user_id = $2 FOR UPDATE', [
        productId,
        req.user.id,
      ]);
      const prod = rows[0];
      if (!prod) {
        const err = new Error('Product not found.');
        err.statusCode = 404;
        throw err;
      }

      const nextStock = Number(prod.stock || 0) + delta;
      if (nextStock < 0) {
        const err = new Error(`Cannot reduce stock below 0 (current: ${prod.stock}).`);
        err.statusCode = 400;
        throw err;
      }

      const { rows: updatedRows } = await tx.query(
        'UPDATE products SET stock = $1 WHERE id = $2 AND user_id = $3 RETURNING *',
        [nextStock, productId, req.user.id]
      );

      await tx.query(
        `INSERT INTO inventory_logs (user_id, product_id, product_name, change_amount, balance_after, reason, reference_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [req.user.id, productId, prod.name, delta, nextStock, reason, prod.sku, new Date().toISOString()]
      );

      return normalizeProduct(updatedRows[0]);
    });

    res.json({ success: true, product: updated, message: 'Stock adjusted.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: 'ADJUST_FAILED', message: err.message });
    }
    console.error('[PRODUCTS] ADJUST error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to adjust stock.' });
  }
});

// Update product
router.put('/:id', auth, async (req, res) => {
  try {
    const productId = parsePositiveInt(req.params.id);
    if (!productId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid product ID.' });

    const parsed = validateProductBody(req.body);
    if (parsed.error) return res.status(400).json({ error: 'VALIDATION', message: parsed.error });
    const { name, sku, hsn, category, imageUrl, price, stock, gst, lowStockThreshold } = parsed.data;

    const updated = await db.withTransaction(async (tx) => {
      const { rows: existingRows } = await tx.query(
        'SELECT * FROM products WHERE id = $1 AND user_id = $2 FOR UPDATE',
        [productId, req.user.id]
      );
      const existing = existingRows[0];
      if (!existing) {
        const err = new Error('Product not found.');
        err.statusCode = 404;
        err.code = 'NOT_FOUND';
        throw err;
      }

      const { rows: dup } = await tx.query(
        'SELECT id FROM products WHERE user_id = $1 AND LOWER(sku) = LOWER($2) AND id != $3',
        [req.user.id, sku, productId]
      );
      if (dup.length > 0) {
        const err = new Error('Another product already uses this SKU.');
        err.statusCode = 409;
        err.code = 'DUPLICATE_SKU';
        throw err;
      }

      const { rows } = await tx.query(
        `UPDATE products
         SET name = $1, sku = $2, hsn = $3, category = $4, image_url = $5, price = $6, stock = $7, gst = $8, lowStockThreshold = $9
         WHERE id = $10 AND user_id = $11
         RETURNING *`,
        [name, sku, hsn, category, imageUrl, price, stock, gst, lowStockThreshold, productId, req.user.id]
      );

      const delta = stock - Number(existing.stock || 0);
      if (delta !== 0) {
        await tx.query(
          `INSERT INTO inventory_logs (user_id, product_id, product_name, change_amount, balance_after, reason, reference_id, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [req.user.id, productId, name, delta, stock, 'Product edit', sku, new Date().toISOString()]
        );
      }

      return normalizeProduct(rows[0]);
    });

    res.json({ success: true, product: updated, message: 'Product updated.' });
  } catch (err) {
    if (err.statusCode) {
      return res.status(err.statusCode).json({ error: err.code || 'CONFLICT', message: err.message });
    }
    console.error('[PRODUCTS] PUT error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to update product.' });
  }
});

// Delete product
router.delete('/:id', auth, async (req, res) => {
  try {
    const productId = parsePositiveInt(req.params.id);
    if (!productId) return res.status(400).json({ error: 'VALIDATION', message: 'Invalid product ID.' });

    const result = await db.query('DELETE FROM products WHERE id = $1 AND user_id = $2 RETURNING id', [
      productId,
      req.user.id,
    ]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Product not found.' });
    }
    res.json({ success: true, message: 'Product deleted.' });
  } catch (err) {
    console.error('[PRODUCTS] DELETE error:', err);
    res.status(500).json({ error: 'SERVER_ERROR', message: 'Failed to delete product.' });
  }
});

module.exports = router;
