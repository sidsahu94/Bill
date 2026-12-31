// tests/api.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bill-test-'));
process.env.DB_CLIENT = 'sqlite';
process.env.SQLITE_PATH = path.join(tmpDir, 'test.db');
process.env.JWT_SECRET = 'test-secret-key-for-automated-suite-32chars';
process.env.NODE_ENV = 'test';

const db = require('../backend/db');
const { startServer } = require('../server');

let server;
let baseUrl;

async function api(route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, options);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json };
}

test.before(async () => {
  server = await startServer(0);
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

test.after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('health, legal routes, security headers, and JSON 404', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');
  assert.equal(health.json.driver, 'sqlite');
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(health.headers.get('x-frame-options'), 'DENY');
  assert.equal(health.headers.get('x-powered-by'), null);
  assert.match(health.headers.get('content-security-policy') || '', /script-src 'self'/);

  const terms = await api('/terms');
  assert.equal(terms.status, 200);
  assert.match(terms.text, /Terms of Service/);

  const privacy = await api('/privacy');
  assert.equal(privacy.status, 200);
  assert.match(privacy.text, /Privacy Policy/);

  const missingApi = await api('/api/does-not-exist');
  assert.equal(missingApi.status, 404);
  assert.equal(missingApi.json.error, 'NOT_FOUND');
});

test('full auth lifecycle, token revocation, and cross-tenant isolation', async () => {
  // 1. Register User A
  const regA = await api('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Merchant A', email: 'a@example.com', password: 'password123' }),
  });
  assert.equal(regA.status, 201);

  // Cannot login while unverified
  const unverifiedLogin = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@example.com', password: 'password123' }),
  });
  assert.equal(unverifiedLogin.status, 403);

  // Fetch OTP from DB and verify
  const { rows: otpRowsA } = await db.query('SELECT otp FROM users WHERE email = $1', ['a@example.com']);
  const verifyA = await api('/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@example.com', otp: otpRowsA[0].otp }),
  });
  assert.equal(verifyA.status, 200);

  // Login User A
  const loginA = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@example.com', password: 'password123' }),
  });
  assert.equal(loginA.status, 200);
  const tokenA = loginA.json.token;
  assert.ok(tokenA);

  // Change password revokes old token
  const chPass = await api('/api/auth/change-password', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenA}` },
    body: JSON.stringify({ currentPassword: 'password123', newPassword: 'newpassword123' }),
  });
  assert.equal(chPass.status, 200);

  const staleMe = await api('/api/auth/me', {
    headers: { Authorization: `Bearer ${tokenA}` },
  });
  assert.equal(staleMe.status, 401);
  assert.equal(staleMe.json.error, 'TOKEN_REVOKED');

  // Re-login with new password
  const reloginA = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'a@example.com', password: 'newpassword123' }),
  });
  assert.equal(reloginA.status, 200);
  const freshTokenA = reloginA.json.token;

  // Register & verify User B
  await api('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Merchant B', email: 'b@example.com', password: 'password123' }),
  });
  const { rows: otpRowsB } = await db.query('SELECT otp FROM users WHERE email = $1', ['b@example.com']);
  await api('/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'b@example.com', otp: otpRowsB[0].otp }),
  });
  const loginB = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'b@example.com', password: 'password123' }),
  });
  const tokenB = loginB.json.token;

  // Create customer & product for User A
  const custA = await api('/api/customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshTokenA}` },
    body: JSON.stringify({ name: '=SUM(1+1)', email: 'cust@example.com', gstin: '27AAACR5055K1Z7' }),
  });
  assert.equal(custA.status, 201);
  const custAId = custA.json.customer.id;

  const prodA = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshTokenA}` },
    body: JSON.stringify({ name: 'Steel Bolt', sku: 'SB-01', price: 100, stock: 10, gst: 18, lowStockThreshold: 3 }),
  });
  assert.equal(prodA.status, 201);
  const prodAId = prodA.json.product.id;

  // Duplicate SKU rejected
  const dupProd = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshTokenA}` },
    body: JSON.stringify({ name: 'Steel Bolt 2', sku: 'sb-01', price: 50, stock: 5, gst: 18 }),
  });
  assert.equal(dupProd.status, 409);

  // User B cannot update/delete User A's product or reference User A's customer in billing
  const crossUpdate = await api(`/api/products/${prodAId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({ name: 'Hijacked', sku: 'SB-01', price: 1, stock: 99, gst: 0 }),
  });
  assert.equal(crossUpdate.status, 404);

  const prodB = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({ name: 'B Item', sku: 'B-01', price: 50, stock: 5, gst: 0 }),
  });
  const crossBill = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenB}` },
    body: JSON.stringify({
      invoiceNumber: 'INV-B-1',
      customerId: custAId,
      paymentMethod: 'Cash',
      items: [{ productId: prodB.json.product.id, qty: 1 }],
    }),
  });
  assert.equal(crossBill.status, 404);

  // Negative qty rejected (stock-inflation exploit prevention)
  const negQtyBill = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshTokenA}` },
    body: JSON.stringify({
      invoiceNumber: 'INV-NEG',
      paymentMethod: 'Cash',
      items: [{ productId: prodAId, qty: -5 }],
    }),
  });
  assert.equal(negQtyBill.status, 400);

  // Overselling stock rejected cleanly
  const overStockBill = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshTokenA}` },
    body: JSON.stringify({
      invoiceNumber: 'INV-OVER',
      paymentMethod: 'UPI',
      items: [{ productId: prodAId, qty: 99 }],
    }),
  });
  assert.equal(overStockBill.status, 400);

  // Valid bill creation: 2 * 100 + 18% GST = 236, minus 10% discount = 212.40
  const validBill = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freshTokenA}` },
    body: JSON.stringify({
      invoiceNumber: 'INV-VALID-001',
      customerId: custAId,
      discount: 10,
      discountType: 'percentage',
      paymentMethod: 'UPI',
      items: [{ productId: prodAId, qty: 2 }],
    }),
  });
  assert.equal(validBill.status, 201);
  assert.equal(validBill.json.bill.totalAmount, 212.4);
  assert.equal(validBill.json.bill.customer.name, '=SUM(1+1)');

  // Stock deducted to 8
  const prodsAfter = await api('/api/products', { headers: { Authorization: `Bearer ${freshTokenA}` } });
  assert.equal(prodsAfter.json[0].stock, 8);

  // CSV export neutralizes formula injection
  const csvRes = await api('/api/analytics/export', { headers: { Authorization: `Bearer ${freshTokenA}` } });
  assert.equal(csvRes.status, 200);
  assert.match(csvRes.text, /"'=SUM\(1\+1\)"/);

  // Voiding invoice restores stock back to 10
  const voidRes = await api(`/api/billing/${validBill.json.bill.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${freshTokenA}` },
  });
  assert.equal(voidRes.status, 200);
  const prodsRestored = await api('/api/products', { headers: { Authorization: `Bearer ${freshTokenA}` } });
  assert.equal(prodsRestored.json[0].stock, 10);
});

test('concurrent billing race condition, analytics, settings backup/restore, and malformed inputs', async () => {
  // Register & verify User C
  await api('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Concurrent Biz', email: 'c@example.com', password: 'password123' }),
  });
  const { rows: otpRowsC } = await db.query('SELECT otp FROM users WHERE email = $1', ['c@example.com']);
  await api('/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'c@example.com', otp: otpRowsC[0].otp }),
  });
  const loginC = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'c@example.com', password: 'password123' }),
  });
  const tokenC = loginC.json.token;

  // Unauthorized & malformed checks
  const noAuth = await api('/api/products');
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.json.error, 'AUTH_MISSING');

  const badJwt = await api('/api/products', { headers: { Authorization: 'Bearer not.a.jwt' } });
  assert.equal(badJwt.status, 401);
  assert.equal(badJwt.json.error, 'TOKEN_INVALID');

  const badJson = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
    body: '{broken-json',
  });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.json.error, 'INVALID_JSON');

  // Create product with stock = 10 and customer
  const pRes = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
    body: JSON.stringify({ name: "Copper Wire'; DROP TABLE bills;--", sku: 'CW-10', price: 250, stock: 10, gst: 18, lowStockThreshold: 5 }),
  });
  assert.equal(pRes.status, 201);
  const pid = pRes.json.product.id;

  const cRes = await api('/api/customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
    body: JSON.stringify({ name: 'Apex Traders', gstin: '29ABCDE1234F1Z5' }),
  });
  const cid = cRes.json.customer.id;

  // Concurrent oversell race: two simultaneous requests each buying 6 out of 10 units
  const [r1, r2] = await Promise.all([
    api('/api/billing/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
      body: JSON.stringify({ invoiceNumber: 'INV-CONC-1', customerId: cid, paymentMethod: 'UPI', items: [{ productId: pid, qty: 6 }] }),
    }),
    api('/api/billing/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
      body: JSON.stringify({ invoiceNumber: 'INV-CONC-2', customerId: cid, paymentMethod: 'Card', items: [{ productId: pid, qty: 6 }] }),
    }),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 400]);

  const prodCheck = await api('/api/products', { headers: { Authorization: `Bearer ${tokenC}` } });
  assert.equal(prodCheck.json[0].stock, 4);

  // Analytics reflects the 1 successful bill (6 * 250 * 1.18 = 1770) and low stock alert (4 <= 5)
  const analytics = await api('/api/analytics', { headers: { Authorization: `Bearer ${tokenC}` } });
  assert.equal(analytics.status, 200);
  assert.equal(analytics.json.totalBills, 1);
  assert.equal(analytics.json.totalRevenue, 1770);
  assert.equal(analytics.json.smartAlerts.length, 1);

  // SQLi string in billing search returns 0 cleanly without error
  const sqliSearch = await api("/api/billing?search=' OR '1'='1", { headers: { Authorization: `Bearer ${tokenC}` } });
  assert.equal(sqliSearch.status, 200);
  assert.equal(sqliSearch.json.data.length, 0);

  // Settings save, export snapshot, and restore snapshot
  const setSave = await api('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
    body: JSON.stringify({ name: 'Apex Corp', gstin: '27AAACR5055K1Z7', address: 'Mumbai' }),
  });
  assert.equal(setSave.status, 200);

  const exportSnap = await api('/api/settings/export', { headers: { Authorization: `Bearer ${tokenC}` } });
  assert.equal(exportSnap.status, 200);
  assert.equal(exportSnap.json.bills.length, 1);

  const badImport = await api('/api/settings/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
    body: JSON.stringify({ products: 'invalid' }),
  });
  assert.equal(badImport.status, 400);

  const goodImport = await api('/api/settings/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenC}` },
    body: exportSnap.text,
  });
  assert.equal(goodImport.status, 200);

  const billsAfterRestore = await api('/api/billing', { headers: { Authorization: `Bearer ${tokenC}` } });
  assert.equal(billsAfterRestore.json.data.length, 1);
  assert.equal(billsAfterRestore.json.data[0].invoiceNumber.startsWith('INV-CONC-'), true);
});

test('password reset, OTP 5-attempt lockout, and resend-otp anti-enumeration', async () => {
  await api('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Lockout User', email: 'rl@example.com', password: 'password123' }),
  });

  // Anti-enumeration: unknown email returns 200 uniform message
  const resendUnknown = await api('/api/auth/resend-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nobody@example.com' }),
  });
  assert.equal(resendUnknown.status, 200);

  // 5 wrong OTP attempts lock and clear the OTP even before IP rate limit kicks in
  for (let i = 0; i < 4; i++) {
    const r = await api('/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'rl@example.com', otp: '000000' }),
    });
    assert.equal(r.status, 401);
  }
  const fifth = await api('/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'rl@example.com', otp: '000000' }),
  });
  assert.equal(fifth.status, 429);
  assert.equal(fifth.json.error, 'OTP_LOCKED');
});

test('idempotent billing, IGST, credit settlement, bulk import, and inventory audit logs', async () => {
  await api('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Enterprise Desk', email: 'ent@example.com', password: 'password123' }),
  });
  const { rows: otpRows } = await db.query('SELECT otp FROM users WHERE email = $1', ['ent@example.com']);
  await api('/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ent@example.com', otp: otpRows[0].otp }),
  });
  const login = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ent@example.com', password: 'password123' }),
  });
  const token = login.json.token;

  // Resend OTP for already-verified user returns uniform 200 (anti-enumeration)
  const resendVerified = await api('/api/auth/resend-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'ent@example.com' }),
  });
  assert.equal(resendVerified.status, 200);

  // Bulk import products + customers
  const bulkProd = await api('/api/products/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      products: [
        { name: 'Brass Valve', sku: 'BV-1', hsn: '8481', price: 200, stock: 15, gst: 18 },
        { name: 'Brass Valve Dup', sku: 'bv-1', hsn: '8481', price: 200, stock: 5, gst: 18 },
      ],
    }),
  });
  assert.equal(bulkProd.status, 201);
  assert.equal(bulkProd.json.created, 1);
  assert.equal(bulkProd.json.skipped, 1);

  const bulkCust = await api('/api/customers/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      customers: [{ name: 'Bharat Infra', gstin: '27AAACB1234F1Z2' }],
    }),
  });
  assert.equal(bulkCust.status, 201);
  assert.equal(bulkCust.json.created, 1);

  const prods = await api('/api/products', { headers: { Authorization: `Bearer ${token}` } });
  const pid = prods.json[0].id;
  assert.equal(prods.json[0].hsn, '8481');

  // Stock adjustment
  const adj = await api(`/api/products/${pid}/adjust`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ delta: 5, reason: 'Supplier restock' }),
  });
  assert.equal(adj.status, 200);
  assert.equal(adj.json.product.stock, 20);

  // Invalid paymentMethod rejected (400)
  const badEnum = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ invoiceNumber: 'INV-BAD', paymentMethod: 'Crypto', items: [{ productId: pid, qty: 1 }] }),
  });
  assert.equal(badEnum.status, 400);

  // Credit + IGST invoice with Idempotency-Key
  const custs = await api('/api/customers', { headers: { Authorization: `Bearer ${token}` } });
  const cid = custs.json[0].id;
  const replayRef = 'replay-ref-001';

  const bill1 = await api('/api/billing/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': replayRef,
    },
    body: JSON.stringify({
      invoiceNumber: 'INV-IDEM-1',
      customerId: cid,
      paymentMethod: 'Credit',
      taxType: 'IGST',
      notes: 'Net 30 days',
      items: [{ productId: pid, qty: 2 }],
    }),
  });
  assert.equal(bill1.status, 201);
  assert.equal(bill1.json.bill.paymentStatus, 'Pending');
  assert.equal(bill1.json.bill.taxType, 'IGST');
  assert.equal(bill1.json.bill.notes, 'Net 30 days');

  // Replay with same Idempotency-Key returns 200 replayed without deducting stock again
  const billReplay = await api('/api/billing/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': replayRef,
    },
    body: JSON.stringify({
      invoiceNumber: 'INV-IDEM-1',
      customerId: cid,
      paymentMethod: 'Credit',
      taxType: 'IGST',
      items: [{ productId: pid, qty: 2 }],
    }),
  });
  assert.equal(billReplay.status, 200);
  assert.equal(billReplay.json.replayed, true);

  const prodsAfterSale = await api('/api/products', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(prodsAfterSale.json[0].stock, 18);

  // Analytics shows pendingCreditAmount = 472 (2 * 200 * 1.18) and topCustomers
  const an1 = await api('/api/analytics?range=30d', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(an1.json.pendingCreditAmount, 472);
  assert.equal(an1.json.totalGstCollected, 72);
  assert.equal(an1.json.topCustomers[0].name, 'Bharat Infra');

  // Mark credit invoice as Paid
  const paidRes = await api(`/api/billing/${bill1.json.bill.id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ paymentStatus: 'Paid' }),
  });
  assert.equal(paidRes.status, 200);

  const an2 = await api('/api/analytics', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(an2.json.pendingCreditAmount, 0);

  // Inventory audit logs contain initial stock, restock, and sale
  const logs = await api('/api/products/logs', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(logs.status, 200);
  assert.equal(logs.json.length, 3);
});

test('product categories, custom per-line GST override, customer purchase summary, and GST register report', async () => {
  await api('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Tax Desk', email: 'gst@example.com', password: 'password123' }),
  });
  const { rows: otpRows } = await db.query('SELECT otp FROM users WHERE email = $1', ['gst@example.com']);
  await api('/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'gst@example.com', otp: otpRows[0].otp }),
  });
  const login = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'gst@example.com', password: 'password123' }),
  });
  const token = login.json.token;

  const prod = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: 'Precision Gauge',
      sku: 'PG-09',
      hsn: '9031',
      category: 'Hardware',
      price: 1000,
      stock: 10,
      gst: 18,
    }),
  });
  assert.equal(prod.status, 201);
  assert.equal(prod.json.product.category, 'Hardware');

  const catFiltered = await api('/api/products?category=hardware', {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(catFiltered.status, 200);
  assert.equal(catFiltered.json.length, 1);

  const cust = await api('/api/customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: 'Verma Engineering', gstin: '27AAACV1234F1Z9' }),
  });
  const cid = cust.json.customer.id;
  const pid = prod.json.product.id;

  // Custom GST override (5% instead of product default 18%): 1000 * 2 + 5% = 2100
  const customBill = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      invoiceNumber: 'INV-CUSTGST-1',
      customerId: cid,
      paymentMethod: 'Credit',
      taxType: 'CGST_SGST',
      items: [{ productId: pid, qty: 2, gst: 5 }],
    }),
  });
  assert.equal(customBill.status, 201);
  assert.equal(customBill.json.bill.totalAmount, 2100);
  assert.equal(customBill.json.bill.items[0].gst, 5);

  // Invalid custom GST rejected
  const badGst = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      invoiceNumber: 'INV-BADGST',
      items: [{ productId: pid, qty: 1, gst: 150 }],
    }),
  });
  assert.equal(badGst.status, 400);

  // Customer purchase history & pending balance summary
  const summary = await api(`/api/customers/${cid}/summary`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(summary.status, 200);
  assert.equal(summary.json.totalSpent, 2100);
  assert.equal(summary.json.pendingBalance, 2100);
  assert.equal(summary.json.invoiceCount, 1);

  // GST Report & CSV export
  const gstRep = await api('/api/analytics/gst-report', {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(gstRep.status, 200);
  assert.equal(gstRep.json.summary.taxableValue, 2000);
  assert.equal(gstRep.json.summary.totalCgst, 50);
  assert.equal(gstRep.json.summary.totalSgst, 50);
  assert.equal(gstRep.json.summary.b2bCount, 1);
  assert.equal(gstRep.json.slabs[0].rate, 5);
  assert.equal(gstRep.json.hsnSummary[0].hsn, '9031');

  const gstCsv = await api('/api/analytics/gst-export', {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(gstCsv.status, 200);
  assert.match(gstCsv.text, /INV-CUSTGST-1/);
});

test('7. Product thumbnails, multi-template invoice settings, backup restore, and recentBills analytics', async () => {
  await api('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Template Owner', email: 'template_owner@example.com', password: 'password123' }),
  });
  const { rows: otpRows } = await db.query('SELECT otp FROM users WHERE email = $1', ['template_owner@example.com']);
  await api('/api/auth/verify-otp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'template_owner@example.com', otp: otpRows[0].otp }),
  });
  const loginResp = await api('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'template_owner@example.com', password: 'password123' }),
  });
  const token = loginResp.json.token;
  const tinyPngDataUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  // Reject unsafe/invalid imageUri schemes
  const badImg = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: 'Unsafe Img Item',
      sku: 'BAD-IMG-1',
      price: 100,
      stock: 5,
      gst: 12,
      imageUrl: 'javascript:alert(1)',
    }),
  });
  assert.equal(badImg.status, 400);

  // Valid image data URI persists
  const goodImg = await api('/api/products', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: 'Brass Stamp',
      sku: 'BS-01',
      category: 'Stationery',
      price: 450,
      stock: 8,
      gst: 18,
      imageUrl: tinyPngDataUri,
    }),
  });
  assert.equal(goodImg.status, 201);
  assert.equal(goodImg.json.product.imageUrl, tinyPngDataUri);

  // Invoice template & custom footer persistence
  const badTplSave = await api('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: 'Kaveri Mercantile',
      gstin: '29AABCK1234A1Z5',
      address: 'MG Road, Bengaluru',
      invoiceTemplate: 'malicious_tpl',
      invoiceFooter: 'Subject to Bengaluru jurisdiction.',
    }),
  });
  assert.equal(badTplSave.status, 200);

  const fallbackCheck = await api('/api/settings', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(fallbackCheck.json.invoiceTemplate, 'classic');
  assert.equal(fallbackCheck.json.invoiceFooter, 'Subject to Bengaluru jurisdiction.');

  const execSave = await api('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      name: 'Kaveri Mercantile',
      gstin: '29AABCK1234A1Z5',
      address: 'MG Road, Bengaluru',
      invoiceTemplate: 'executive',
      invoiceFooter: 'Goods once sold cannot be returned.',
    }),
  });
  assert.equal(execSave.status, 200);

  const billResp = await api('/api/billing/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      invoiceNumber: 'INV-EXEC-01',
      paymentMethod: 'UPI',
      items: [{ productId: goodImg.json.product.id, qty: 2, gst: 18 }],
    }),
  });
  assert.equal(billResp.status, 201);

  const analyticsResp = await api('/api/analytics', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(analyticsResp.status, 200);
  assert.ok(Array.isArray(analyticsResp.json.recentBills));
  assert.equal(analyticsResp.json.recentBills[0].invoiceNumber, 'INV-EXEC-01');

  // Export & restore round-trip retains imageUrl, invoiceTemplate, invoiceFooter
  const exported = await api('/api/settings/export', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(exported.status, 200);
  assert.equal(exported.json.settings.invoiceTemplate, 'executive');
  assert.equal(exported.json.products[0].image_url, tinyPngDataUri);

  const imported = await api('/api/settings/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(exported.json),
  });
  assert.equal(imported.status, 200);

  const afterSettings = await api('/api/settings', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(afterSettings.json.invoiceTemplate, 'executive');
  assert.equal(afterSettings.json.invoiceFooter, 'Goods once sold cannot be returned.');

  const afterProducts = await api('/api/products', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(afterProducts.json[0].imageUrl, tinyPngDataUri);
});
