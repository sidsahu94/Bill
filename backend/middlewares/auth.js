// backend/middlewares/auth.js
const jwt = require('jsonwebtoken');
const db = require('../db');
require('dotenv').config();

module.exports = async function (req, res, next) {
  const authHeader = req.headers['authorization'] || req.headers['Authorization'];

  if (!authHeader) {
    return res.status(401).json({ error: 'AUTH_MISSING', message: 'No authorization token provided.' });
  }

  const parts = String(authHeader).split(' ').filter(Boolean);
  const scheme = (parts[0] || '').toLowerCase();
  const token = scheme === 'bearer' && parts[1] ? parts[1] : null;

  if (!token) {
    return res.status(401).json({ error: 'AUTH_MALFORMED', message: 'Invalid authorization header format.' });
  }

  try {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      console.error('[CRITICAL] JWT_SECRET is missing from environment.');
      return res.status(500).json({ error: 'SERVER_ERROR', message: 'Internal server configuration error.' });
    }

    const decoded = jwt.verify(token, secret);
    const { rows } = await db.query(
      'SELECT id, verified, token_version FROM users WHERE id = $1',
      [decoded.id]
    );
    const user = rows[0];

    if (!user) {
      return res.status(401).json({ error: 'USER_DELETED', message: 'Account no longer exists. Please sign in again.' });
    }
    if (Number(user.verified) !== 1) {
      return res.status(403).json({ error: 'UNVERIFIED', message: 'Account email is not verified.' });
    }
    if (Number(decoded.tv ?? 0) !== Number(user.token_version ?? 0)) {
      return res.status(401).json({ error: 'TOKEN_REVOKED', message: 'Session invalidated after password change. Please sign in again.' });
    }

    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'TOKEN_EXPIRED', message: 'Session expired. Please sign in again.' });
    }
    if (err.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'TOKEN_INVALID', message: 'Invalid authentication token.' });
    }
    console.error('[AUTH MIDDLEWARE ERROR]:', err);
    return res.status(401).json({ error: 'AUTH_FAILED', message: 'Authentication failed.' });
  }
};
