// backend/db.js
const path = require('path');
const { Pool } = require('pg');
const sqlite3 = require('sqlite3');
require('dotenv').config();

let driver = 'pg';
let pgPool = null;
let sqliteDb = null;
let sqliteQueue = Promise.resolve();

function buildPgPool() {
  let safeConnectionString = process.env.DATABASE_URL || '';
  if (!safeConnectionString) return null;
  if (safeConnectionString.includes('?')) {
    safeConnectionString = safeConnectionString.split('?')[0];
  }
  return new Pool({
    connectionString: safeConnectionString,
    ssl: process.env.PG_SSL === 'disable' ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 4000,
  });
}

function translatePgToSqlite(sql, params = []) {
  const orderedParams = [];
  const translated = sql
    .replace(/\bILIKE\b/gi, 'LIKE')
    .replace(/\bFOR\s+UPDATE\b/gi, '')
    .replace(/\$(\d+)/g, (_, numStr) => {
      const idx = Number(numStr) - 1;
      orderedParams.push(params[idx]);
      return '?';
    });
  return { sql: translated, params: orderedParams };
}

function sqliteRunQuery(dbInstance, text, params = []) {
  const { sql, params: boundParams } = translatePgToSqlite(text, params);
  const trimmed = sql.trim();
  const returnsRows =
    /^(select|with|pragma)\b/i.test(trimmed) || /\breturning\b/i.test(trimmed);

  return new Promise((resolve, reject) => {
    if (returnsRows) {
      dbInstance.all(sql, boundParams, (err, rows) => {
        if (err) return reject(err);
        resolve({ rows: rows || [], rowCount: (rows || []).length });
      });
    } else {
      dbInstance.run(sql, boundParams, function (err) {
        if (err) return reject(err);
        resolve({ rows: [], rowCount: this.changes || 0, lastID: this.lastID });
      });
    }
  });
}

function openSqlite(filePath) {
  return new Promise((resolve, reject) => {
    const dbInstance = new sqlite3.Database(filePath, (err) => {
      if (err) return reject(err);
      dbInstance.serialize(() => {
        dbInstance.run('PRAGMA foreign_keys = ON;');
        dbInstance.run('PRAGMA busy_timeout = 5000;');
        if (filePath !== ':memory:') {
          dbInstance.run('PRAGMA journal_mode = WAL;');
        }
        resolve(dbInstance);
      });
    });
  });
}

async function rawQuery(text, params = []) {
  if (driver === 'pg') {
    return pgPool.query(text, params);
  }
  return sqliteRunQuery(sqliteDb, text, params);
}

async function tryCreateIndex(sql) {
  try {
    await rawQuery(sql);
  } catch (err) {
    console.warn(`[DATABASE] Index skipped (${err.message})`);
  }
}

async function initSchema() {
  if (driver === 'pg') {
    await rawQuery(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255),
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        verified INTEGER DEFAULT 0,
        otp VARCHAR(10),
        otp_expiry BIGINT,
        otp_attempts INTEGER DEFAULT 0,
        token_version INTEGER DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255),
        sku VARCHAR(100),
        hsn VARCHAR(20) DEFAULT '',
        category VARCHAR(80) DEFAULT 'General',
        image_url TEXT DEFAULT '',
        price NUMERIC(10, 2),
        stock INTEGER DEFAULT 0,
        gst NUMERIC(5, 2) DEFAULT 0,
        lowStockThreshold INTEGER DEFAULT 10
      );

      CREATE TABLE IF NOT EXISTS customers (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255),
        email VARCHAR(255),
        contact VARCHAR(50),
        address TEXT,
        gstin VARCHAR(50)
      );

      CREATE TABLE IF NOT EXISTS bills (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        invoiceNumber VARCHAR(100),
        customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
        customer_snapshot JSONB,
        discount NUMERIC(10, 2) DEFAULT 0,
        discountType VARCHAR(20) DEFAULT 'flat',
        taxType VARCHAR(20) DEFAULT 'CGST_SGST',
        paymentMethod VARCHAR(50),
        paymentStatus VARCHAR(20) DEFAULT 'Paid',
        notes TEXT DEFAULT '',
        idempotency_key VARCHAR(128),
        totalAmount NUMERIC(10, 2),
        items JSONB,
        date TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS inventory_logs (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
        product_name VARCHAR(255),
        change_amount INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        reason VARCHAR(255),
        reference_id VARCHAR(100),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS settings (
        id SERIAL PRIMARY KEY,
        user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255),
        gstin VARCHAR(50),
        address TEXT,
        invoice_template VARCHAR(40) DEFAULT 'classic',
        invoice_footer TEXT DEFAULT ''
      );
    `);

    await rawQuery(`ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER DEFAULT 0;`);
    await rawQuery(`ALTER TABLE users ADD COLUMN IF NOT EXISTS otp_attempts INTEGER DEFAULT 0;`);
    await rawQuery(`ALTER TABLE products ADD COLUMN IF NOT EXISTS hsn VARCHAR(20) DEFAULT '';`);
    await rawQuery(`ALTER TABLE products ADD COLUMN IF NOT EXISTS category VARCHAR(80) DEFAULT 'General';`);
    await rawQuery(`ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url TEXT DEFAULT '';`);
    await rawQuery(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS invoice_template VARCHAR(40) DEFAULT 'classic';`);
    await rawQuery(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS invoice_footer TEXT DEFAULT '';`);
    await rawQuery(`ALTER TABLE bills ADD COLUMN IF NOT EXISTS customer_snapshot JSONB;`);
    await rawQuery(`ALTER TABLE bills ADD COLUMN IF NOT EXISTS taxType VARCHAR(20) DEFAULT 'CGST_SGST';`);
    await rawQuery(`ALTER TABLE bills ADD COLUMN IF NOT EXISTS paymentStatus VARCHAR(20) DEFAULT 'Paid';`);
    await rawQuery(`ALTER TABLE bills ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT '';`);
    await rawQuery(`ALTER TABLE bills ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128);`);

    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_products_user ON products(user_id);`);
    await tryCreateIndex(`CREATE UNIQUE INDEX IF NOT EXISTS idx_products_user_sku ON products(user_id, LOWER(sku));`);
    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_customers_user ON customers(user_id);`);
    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_bills_user_date ON bills(user_id, date DESC);`);
    await tryCreateIndex(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_user_inv ON bills(user_id, invoiceNumber);`);
    await tryCreateIndex(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_user_idem ON bills(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;`);
    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_inv_logs_user_date ON inventory_logs(user_id, created_at DESC);`);
  } else {
    const statements = [
      `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        verified INTEGER DEFAULT 0,
        otp TEXT,
        otp_expiry INTEGER,
        otp_attempts INTEGER DEFAULT 0,
        token_version INTEGER DEFAULT 0
      );`,
      `CREATE TABLE IF NOT EXISTS products (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name TEXT,
        sku TEXT,
        hsn TEXT DEFAULT '',
        category TEXT DEFAULT 'General',
        image_url TEXT DEFAULT '',
        price REAL,
        stock INTEGER DEFAULT 0,
        gst REAL DEFAULT 0,
        lowStockThreshold INTEGER DEFAULT 10
      );`,
      `CREATE TABLE IF NOT EXISTS customers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name TEXT,
        email TEXT,
        contact TEXT,
        address TEXT,
        gstin TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS bills (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        invoiceNumber TEXT,
        customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
        customer_snapshot TEXT,
        discount REAL DEFAULT 0,
        discountType TEXT DEFAULT 'flat',
        taxType TEXT DEFAULT 'CGST_SGST',
        paymentMethod TEXT,
        paymentStatus TEXT DEFAULT 'Paid',
        notes TEXT DEFAULT '',
        idempotency_key TEXT,
        totalAmount REAL,
        items TEXT,
        date TEXT DEFAULT CURRENT_TIMESTAMP
      );`,
      `CREATE TABLE IF NOT EXISTS inventory_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
        product_name TEXT,
        change_amount INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        reason TEXT,
        reference_id TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );`,
      `CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        name TEXT,
        gstin TEXT,
        address TEXT,
        invoice_template TEXT DEFAULT 'classic',
        invoice_footer TEXT DEFAULT ''
      );`,
    ];

    for (const stmt of statements) {
      await rawQuery(stmt);
    }

    const ensureSqliteColumn = async (table, col, def) => {
      const { rows } = await rawQuery(`PRAGMA table_info(${table})`);
      if (!rows.some((r) => r.name.toLowerCase() === col.toLowerCase())) {
        await rawQuery(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
      }
    };
    await ensureSqliteColumn('users', 'token_version', 'INTEGER DEFAULT 0');
    await ensureSqliteColumn('users', 'otp_attempts', 'INTEGER DEFAULT 0');
    await ensureSqliteColumn('products', 'hsn', "TEXT DEFAULT ''");
    await ensureSqliteColumn('products', 'category', "TEXT DEFAULT 'General'");
    await ensureSqliteColumn('products', 'image_url', "TEXT DEFAULT ''");
    await ensureSqliteColumn('settings', 'invoice_template', "TEXT DEFAULT 'classic'");
    await ensureSqliteColumn('settings', 'invoice_footer', "TEXT DEFAULT ''");
    await ensureSqliteColumn('bills', 'customer_snapshot', 'TEXT');
    await ensureSqliteColumn('bills', 'taxType', "TEXT DEFAULT 'CGST_SGST'");
    await ensureSqliteColumn('bills', 'paymentStatus', "TEXT DEFAULT 'Paid'");
    await ensureSqliteColumn('bills', 'notes', "TEXT DEFAULT ''");
    await ensureSqliteColumn('bills', 'idempotency_key', 'TEXT');

    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_products_user ON products(user_id);`);
    await tryCreateIndex(`CREATE UNIQUE INDEX IF NOT EXISTS idx_products_user_sku ON products(user_id, LOWER(sku));`);
    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_customers_user ON customers(user_id);`);
    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_bills_user_date ON bills(user_id, date DESC);`);
    await tryCreateIndex(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_user_inv ON bills(user_id, invoiceNumber);`);
    await tryCreateIndex(`CREATE UNIQUE INDEX IF NOT EXISTS idx_bills_user_idem ON bills(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;`);
    await tryCreateIndex(`CREATE INDEX IF NOT EXISTS idx_inv_logs_user_date ON inventory_logs(user_id, created_at DESC);`);
  }
}

let initPromise = null;

async function initDb() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const requested = (process.env.DB_CLIENT || 'auto').toLowerCase();
    const sqliteTarget = process.env.SQLITE_PATH || path.join(__dirname, '..', 'bill.db');

    if (requested === 'sqlite' || (!process.env.DATABASE_URL && requested === 'auto')) {
      driver = 'sqlite';
      sqliteDb = await openSqlite(sqliteTarget);
      await initSchema();
      console.log(`[DATABASE] SQLite initialized (${sqliteTarget}).`);
      return;
    }

    pgPool = buildPgPool();
    if (pgPool) {
      try {
        await pgPool.query('SELECT 1');
        driver = 'pg';
        await initSchema();
        console.log('[DATABASE] Cloud PostgreSQL initialized.');
        return;
      } catch (err) {
        await pgPool.end().catch(() => {});
        pgPool = null;
        if (requested === 'pg') {
          console.error('[DATABASE] PostgreSQL connection failed:', err.message);
          throw err;
        }
        console.warn(`[DATABASE] PostgreSQL unavailable (${err.message}); falling back to SQLite.`);
      }
    }

    driver = 'sqlite';
    sqliteDb = await openSqlite(sqliteTarget);
    await initSchema();
    console.log(`[DATABASE] SQLite initialized (${sqliteTarget}).`);
  })();
  return initPromise;
}

async function query(text, params = []) {
  await initDb();
  return rawQuery(text, params);
}

async function withTransaction(fn) {
  await initDb();
  if (driver === 'pg') {
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const tx = {
        query: (text, params = []) => client.query(text, params),
      };
      const result = await fn(tx);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  const run = async () => {
    await sqliteRunQuery(sqliteDb, 'BEGIN IMMEDIATE');
    try {
      const tx = {
        query: (text, params = []) => sqliteRunQuery(sqliteDb, text, params),
      };
      const result = await fn(tx);
      await sqliteRunQuery(sqliteDb, 'COMMIT');
      return result;
    } catch (err) {
      await sqliteRunQuery(sqliteDb, 'ROLLBACK').catch(() => {});
      throw err;
    }
  };

  const next = sqliteQueue.then(run, run);
  sqliteQueue = next.catch(() => {});
  return next;
}

function getDriver() {
  return driver;
}

async function close() {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (sqliteDb) {
    await new Promise((resolve, reject) => {
      sqliteDb.close((err) => (err ? reject(err) : resolve()));
    });
    sqliteDb = null;
  }
  initPromise = null;
}

module.exports = {
  query,
  withTransaction,
  initDb,
  getDriver,
  close,
};
