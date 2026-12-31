// server.js
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const rateLimit = require('express-rate-limit');
require('dotenv').config();

const db = require('./backend/db');

const app = express();
const PORT = process.env.PORT || 5000;

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Strict Security Headers & Content-Security-Policy
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
      "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// Lightweight built-in gzip compression for text/JSON payloads >= 1 KB
app.use((req, res, next) => {
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (!acceptEnc.includes('gzip')) return next();

  const origSend = res.send.bind(res);
  res.send = function (body) {
    if (res.headersSent || body === undefined || body === null || res.getHeader('Content-Encoding')) return origSend(body);
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    const ctype = String(res.getHeader('Content-Type') || '');
    const compressible =
      buf.length >= 1024 &&
      (/json|text|javascript|css|svg|xml/i.test(ctype) || !ctype);

    if (!compressible) return origSend(body);

    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.removeHeader('Content-Length');
    return origSend(zlib.gzipSync(buf));
  };
  next();
});

// CORS
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors(
    allowedOrigins.length > 0
      ? {
          origin(origin, callback) {
            if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
            return callback(new Error('CORS origin not allowed'));
          },
        }
      : {}
  )
);

app.use(express.json({ limit: '2mb' }));

// Global API rate limit (excludes /api/health and test suite)
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  skip: (req) => process.env.NODE_ENV === 'test' || req.path === '/health',
  message: { error: 'RATE_LIMIT', message: 'Too many API requests. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api', apiLimiter);

// Health check
app.get('/api/health', async (req, res) => {
  try {
    await db.initDb();
    res.json({ status: 'ok', driver: db.getDriver(), timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: 'degraded', message: 'Database unavailable' });
  }
});

// Clean legal routes
app.get('/terms', (req, res) => {
  res.sendFile(path.join(__dirname, 'frontend', 'pages', 'terms.html'));
});
app.get('/privacy', (req, res) => {
  res.sendFile(path.join(__dirname, 'frontend', 'pages', 'privacy.html'));
});

// Pre-compressed gzip middleware for static CSS/JS/JSON/SVG files
const FRONTEND_DIR = path.join(__dirname, 'frontend');
const GZIP_CACHE = new Map();
const MIME_TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
};

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const ext = path.extname(req.path).toLowerCase();
  const mime = MIME_TYPES[ext];
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (!mime || !acceptEnc.includes('gzip')) return next();

  const resolved = path.resolve(FRONTEND_DIR, `.${req.path}`);
  if (!resolved.startsWith(FRONTEND_DIR + path.sep)) return next();

  try {
    const stat = fs.statSync(resolved);
    if (!stat.isFile() || stat.size < 1024) return next();
    const cacheKey = `${resolved}:${stat.mtimeMs}`;
    let gzBuf = GZIP_CACHE.get(cacheKey);
    if (!gzBuf) {
      gzBuf = zlib.gzipSync(fs.readFileSync(resolved));
      if (GZIP_CACHE.size > 100) GZIP_CACHE.clear();
      GZIP_CACHE.set(cacheKey, gzBuf);
    }
    const isImmutable = req.path.startsWith('/vendor/') || req.path.startsWith('/icons/');
    const maxAge = req.path.endsWith('sw.js') || req.path.endsWith('manifest.json')
      ? '0'
      : isImmutable
        ? '31536000, immutable'
        : '86400';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
    return res.end(gzBuf);
  } catch {
    return next();
  }
});

// Static File Serving (long-cache static assets, no-cache for HTML & SW)
app.use(
  express.static(FRONTEND_DIR, {
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('manifest.json')) {
        res.setHeader('Cache-Control', 'public, max-age=0');
      } else if (filePath.includes(`${path.sep}vendor${path.sep}`) || filePath.includes(`${path.sep}icons${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  })
);

// API Routes
const authRoutes = require('./backend/routes/auth');
const productRoutes = require('./backend/routes/products');
const customerRoutes = require('./backend/routes/customers');
const billingRoutes = require('./backend/routes/billing');
const analyticsRoutes = require('./backend/routes/analytics');
const settingsRoutes = require('./backend/routes/settings');

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/settings', settingsRoutes);

// JSON 404 for unknown API paths
app.use('/api/*', (req, res) => {
  res.status(404).json({ error: 'NOT_FOUND', message: 'API endpoint not found.' });
});

// Malformed JSON / CORS error handler
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'INVALID_JSON', message: 'Malformed JSON request body.' });
  }
  if (err && err.message === 'CORS origin not allowed') {
    return res.status(403).json({ error: 'CORS_FORBIDDEN', message: 'Origin not allowed.' });
  }
  return next(err);
});

// SPA Fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'frontend', 'index.html'));
});

async function startServer(port = PORT) {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.length < 16) {
    console.warn('[SECURITY] JWT_SECRET is shorter than recommended 16+ characters.');
  }
  await db.initDb();
  return new Promise((resolve) => {
    const server = app.listen(port, () => {
      console.log(`[CORE] Bill engine active on port ${port} (${db.getDriver()})`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  startServer()
    .then((srv) => {
      const shutdown = async () => {
        console.log('[CORE] Shutting down gracefully...');
        srv.close(async () => {
          await db.close().catch(() => {});
          process.exit(0);
        });
      };
      process.on('SIGTERM', shutdown);
      process.on('SIGINT', shutdown);
    })
    .catch((err) => {
      console.error('[CORE] Startup failed:', err);
      process.exit(1);
    });
}

module.exports = { app, startServer };
