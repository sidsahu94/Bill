// backend/routes/auth.js
const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const db = require('../db');
const rateLimit = require('express-rate-limit');
const auth = require('../middlewares/auth');
require('dotenv').config();

const OTP_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_OTP_ATTEMPTS = 5;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const DUMMY_HASH = bcrypt.hashSync('dummy_password_for_timing_attack_prevention', 10);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'RATE_LIMIT', message: 'Too many login attempts. Please try again in 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: { error: 'RATE_LIMIT', message: 'Too many OTP requests. Please wait 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: 'RATE_LIMIT', message: 'Too many verification attempts. Please wait 15 minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
});

const registerLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  message: { error: 'RATE_LIMIT', message: 'Too many registration attempts. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
});

function generateSecureOTP() {
  return crypto.randomInt(100000, 1000000).toString();
}

function safeOtpEquals(storedOtp, suppliedOtp) {
  const a = Buffer.from(String(storedOtp || ''), 'utf8');
  const b = Buffer.from(String(suppliedOtp || ''), 'utf8');
  if (a.length !== 6 || b.length !== 6) return false;
  return crypto.timingSafeEqual(a, b);
}

async function sendOtpEmail(to, otp) {
  const apiKey = process.env.SMTP_USER;
  const apiSecret = process.env.SMTP_PASS;
  const senderEmail = process.env.SENDER_EMAIL || 'noreply@bill-ledger.local';

  if (!apiKey || !apiSecret || apiKey.includes('@')) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn(`[AUTH DEV] Mailjet keys not configured. Dev OTP for ${to}: ${otp}`);
    } else {
      console.warn('[AUTH] Mailjet keys missing or invalid in production; OTP email not sent.');
    }
    return;
  }

  const html = `
    <div style="font-family: Arial, sans-serif; padding: 24px; color: #181B1F; max-width: 480px; margin: 0 auto; border: 1px solid #E2E0DA; border-radius: 4px;">
      <h2 style="color: #111315; margin-top: 0;">Account Verification</h2>
      <p>Use the verification code below to confirm your email address:</p>
      <div style="background: #F4F3EF; padding: 16px; text-align: center; border-radius: 2px; margin: 20px 0;">
        <h1 style="color: #8F6B1E; letter-spacing: 6px; margin: 0; font-family: monospace;">${otp}</h1>
      </div>
      <p style="font-size: 12px; color: #5E646C;">This code expires in 15 minutes. If you did not request it, ignore this email.</p>
    </div>
  `;

  try {
    const response = await fetch('https://api.mailjet.com/v3.1/send', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64'),
      },
      body: JSON.stringify({
        Messages: [
          {
            From: { Email: senderEmail, Name: 'Bill Ledger' },
            To: [{ Email: to }],
            Subject: 'Your Bill Verification Code',
            HTMLPart: html,
          },
        ],
      }),
    });

    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      console.error('[AUTH] Mailjet API rejected request:', JSON.stringify(data));
    }
  } catch (err) {
    console.error('[AUTH] Email dispatch failed:', err.message);
  }
}

async function handleFailedOtpAttempt(user) {
  const nextAttempts = Number(user.otp_attempts || 0) + 1;
  if (nextAttempts >= MAX_OTP_ATTEMPTS) {
    await db.query('UPDATE users SET otp = NULL, otp_expiry = NULL, otp_attempts = 0 WHERE id = $1', [user.id]);
    return {
      status: 429,
      error: 'OTP_LOCKED',
      message: 'Too many incorrect code attempts. Please request a new verification code.',
    };
  }
  await db.query('UPDATE users SET otp_attempts = $1 WHERE id = $2', [nextAttempts, user.id]);
  return {
    status: 401,
    error: 'INVALID_OTP',
    message: `Verification code is incorrect (${MAX_OTP_ATTEMPTS - nextAttempts} attempts remaining).`,
  };
}

// REGISTER
router.post('/register', registerLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body || {};

    if (!email || typeof email !== 'string' || email.length > 255 || !EMAIL_REGEX.test(email.trim())) {
      return res.status(400).json({ error: 'VALIDATION', message: 'A valid email address is required.' });
    }
    if (!password || typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Password must be between 8 and 128 characters.' });
    }

    const cleanName = String(name || '').trim().slice(0, 100);
    const normEmail = email.trim().toLowerCase();

    const { rows } = await db.query('SELECT id, verified FROM users WHERE email = $1', [normEmail]);
    const existing = rows[0];

    if (existing) {
      if (Number(existing.verified) === 0) {
        const otp = generateSecureOTP();
        const expiry = Date.now() + OTP_TTL_MS;
        await db.query('UPDATE users SET otp = $1, otp_expiry = $2, otp_attempts = 0 WHERE id = $3', [
          otp,
          expiry,
          existing.id,
        ]);
        await sendOtpEmail(normEmail, otp);
        return res.status(409).json({
          error: 'UNVERIFIED_EXISTS',
          message: 'Account exists and is not verified. A new verification code was sent.',
        });
      }
      return res.status(409).json({ error: 'EMAIL_IN_USE', message: 'This email is already registered.' });
    }

    const hash = await bcrypt.hash(password, 10);
    const otp = generateSecureOTP();
    const expiry = Date.now() + OTP_TTL_MS;

    await db.query(
      'INSERT INTO users (name, email, password, verified, otp, otp_expiry, otp_attempts, token_version) VALUES ($1, $2, $3, 0, $4, $5, 0, 0) RETURNING id',
      [cleanName, normEmail, hash, otp, expiry]
    );

    await sendOtpEmail(normEmail, otp);

    return res.status(201).json({
      success: true,
      message: 'Account created. Enter the 6-digit verification code sent to your email.',
    });
  } catch (err) {
    console.error('[AUTH] register error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Internal server error.' });
  }
});

// RESEND OTP (Anti-enumeration: uniform response for unknown or already-verified emails)
router.post('/resend-otp', otpLimiter, async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'VALIDATION', message: 'Email address is required.' });
    }

    const normEmail = email.trim().toLowerCase();
    const { rows } = await db.query('SELECT id, verified FROM users WHERE email = $1', [normEmail]);
    const user = rows[0];

    if (user && Number(user.verified) === 0) {
      const otp = generateSecureOTP();
      const expiry = Date.now() + OTP_TTL_MS;
      await db.query('UPDATE users SET otp = $1, otp_expiry = $2, otp_attempts = 0 WHERE id = $3', [
        otp,
        expiry,
        user.id,
      ]);
      await sendOtpEmail(normEmail, otp);
    }

    return res.json({
      success: true,
      message: 'If the email is registered and unverified, a verification code was sent.',
    });
  } catch (err) {
    console.error('[AUTH] resend-otp error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

// VERIFY OTP (Per-account 5-attempt lockout + IP rate limit)
router.post('/verify-otp', verifyLimiter, async (req, res) => {
  try {
    const { email, otp } = req.body || {};
    if (!email || !otp || !/^\d{6}$/.test(String(otp).trim())) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Valid email and 6-digit code are required.' });
    }

    const normEmail = String(email).trim().toLowerCase();
    const cleanOtp = String(otp).trim();
    const { rows } = await db.query('SELECT id, otp, otp_expiry, otp_attempts FROM users WHERE email = $1', [normEmail]);
    const user = rows[0];

    if (!user || !user.otp) {
      return res.status(401).json({ error: 'INVALID_OTP', message: 'Verification code is invalid or expired.' });
    }
    if (Date.now() > Number(user.otp_expiry || 0)) {
      return res.status(410).json({ error: 'OTP_EXPIRED', message: 'Verification code has expired. Request a new code.' });
    }
    if (!safeOtpEquals(user.otp, cleanOtp)) {
      const fail = await handleFailedOtpAttempt(user);
      return res.status(fail.status).json({ error: fail.error, message: fail.message });
    }

    await db.query(
      'UPDATE users SET verified = 1, otp = NULL, otp_expiry = NULL, otp_attempts = 0 WHERE id = $1',
      [user.id]
    );
    return res.json({ success: true, message: 'Account verified. You can now sign in.' });
  } catch (err) {
    console.error('[AUTH] verify-otp error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

// LOGIN
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Email and password are required.' });
    }
    if (!process.env.JWT_SECRET) {
      console.error('[CRITICAL] JWT_SECRET is missing from environment.');
      return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server authentication configuration error.' });
    }

    const normEmail = String(email).trim().toLowerCase();
    const { rows } = await db.query(
      'SELECT id, password, verified, name, token_version FROM users WHERE email = $1',
      [normEmail]
    );
    const user = rows[0];

    let match = false;
    if (user) {
      match = await bcrypt.compare(String(password), user.password);
    } else {
      await bcrypt.compare(String(password), DUMMY_HASH);
    }

    if (!user || !match) {
      return res.status(401).json({ error: 'AUTH_FAILED', message: 'Invalid email or password.' });
    }

    if (Number(user.verified) === 0) {
      return res.status(403).json({ error: 'UNVERIFIED', message: 'Account not verified. Verify your email first.' });
    }

    const token = jwt.sign(
      { id: user.id, email: normEmail, name: user.name, tv: Number(user.token_version ?? 0) },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );

    return res.json({ success: true, token, name: user.name, email: normEmail });
  } catch (err) {
    console.error('[AUTH] login error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

// FORGOT PASSWORD
router.post('/forgot-password', otpLimiter, async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!email || typeof email !== 'string') {
      return res.status(400).json({ error: 'VALIDATION', message: 'Email address is required.' });
    }

    const normEmail = email.trim().toLowerCase();
    const { rows } = await db.query('SELECT id FROM users WHERE email = $1', [normEmail]);
    const user = rows[0];

    if (user) {
      const otp = generateSecureOTP();
      const expiry = Date.now() + OTP_TTL_MS;
      await db.query('UPDATE users SET otp = $1, otp_expiry = $2, otp_attempts = 0 WHERE id = $3', [
        otp,
        expiry,
        user.id,
      ]);
      await sendOtpEmail(normEmail, otp);
    }

    return res.json({ success: true, message: 'If an account exists, a reset code will be sent.' });
  } catch (err) {
    console.error('[AUTH] forgot error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

// RESET PASSWORD
router.post('/reset-password', verifyLimiter, async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body || {};
    if (
      !email ||
      !otp ||
      !/^\d{6}$/.test(String(otp).trim()) ||
      !newPassword ||
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      newPassword.length > 128
    ) {
      return res.status(400).json({
        error: 'VALIDATION',
        message: 'Valid email, 6-digit code, and password (8 to 128 characters) are required.',
      });
    }

    const normEmail = String(email).trim().toLowerCase();
    const cleanOtp = String(otp).trim();
    const { rows } = await db.query('SELECT id, otp, otp_expiry, otp_attempts FROM users WHERE email = $1', [normEmail]);
    const user = rows[0];

    if (!user || !user.otp) {
      return res.status(401).json({ error: 'INVALID_OTP', message: 'Reset code is invalid or expired.' });
    }
    if (Date.now() > Number(user.otp_expiry || 0)) {
      return res.status(410).json({ error: 'OTP_EXPIRED', message: 'Reset code has expired.' });
    }
    if (!safeOtpEquals(user.otp, cleanOtp)) {
      const fail = await handleFailedOtpAttempt(user);
      return res.status(fail.status).json({ error: fail.error, message: fail.message });
    }

    const hash = await bcrypt.hash(newPassword, 10);
    await db.query(
      'UPDATE users SET password = $1, otp = NULL, otp_expiry = NULL, otp_attempts = 0, token_version = COALESCE(token_version, 0) + 1 WHERE id = $2',
      [hash, user.id]
    );

    return res.json({ success: true, message: 'Password updated. Please sign in.' });
  } catch (err) {
    console.error('[AUTH] reset error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

// GET PROFILE
router.get('/me', auth, async (req, res) => {
  try {
    const { rows } = await db.query('SELECT id, name, email FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });
    return res.json(user);
  } catch (err) {
    console.error('[AUTH] profile error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

// UPDATE PROFILE
router.put('/profile', auth, async (req, res) => {
  try {
    const cleanName = String(req.body?.name || '').trim();
    if (!cleanName || cleanName.length > 100) {
      return res.status(400).json({ error: 'VALIDATION', message: 'Name is required (max 100 characters).' });
    }

    await db.query('UPDATE users SET name = $1 WHERE id = $2', [cleanName, req.user.id]);
    return res.json({ success: true, name: cleanName, message: 'Profile updated.' });
  } catch (err) {
    console.error('[AUTH] update profile error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

// CHANGE PASSWORD
router.put('/change-password', auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (
      !currentPassword ||
      !newPassword ||
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      newPassword.length > 128
    ) {
      return res.status(400).json({
        error: 'VALIDATION',
        message: 'Current password and new password (8 to 128 characters) are required.',
      });
    }

    const { rows } = await db.query('SELECT password FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });

    const match = await bcrypt.compare(String(currentPassword), user.password);
    if (!match) return res.status(401).json({ error: 'AUTH_FAILED', message: 'Current password is incorrect.' });

    const hash = await bcrypt.hash(newPassword, 10);
    await db.query(
      'UPDATE users SET password = $1, token_version = COALESCE(token_version, 0) + 1 WHERE id = $2',
      [hash, req.user.id]
    );

    return res.json({ success: true, message: 'Password updated. Please sign in again.' });
  } catch (err) {
    console.error('[AUTH] change password error:', err);
    return res.status(500).json({ error: 'SERVER_ERROR', message: 'Server error.' });
  }
});

module.exports = router;
