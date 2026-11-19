// /api/auth: log in with name + phone, current user, create admin (admins only)

const express = require('express');
const auth = require('../services/auth');
const { requireAuth, requireManager } = require('../middleware/auth');

const router = express.Router();

// Guard against guessing: max 10 login attempts per minute per IP
const WINDOW_MS = 60_000;
const MAX_ATTEMPTS = parseInt(process.env.AUTH_LIMIT_PER_MIN, 10) || 10;
const attempts = new Map();
const authRateLimit = (req, res, next) => {
  const now = Date.now();
  const key = req.ip;
  const a = attempts.get(key);
  if (!a || now - a.start > WINDOW_MS) attempts.set(key, { start: now, count: 1 });
  else if (++a.count > MAX_ATTEMPTS) {
    res.set('Retry-After', '60');
    throw Object.assign(new Error('Too many attempts: wait a minute and try again'), { status: 429 });
  }
  if (attempts.size > 10_000) attempts.clear(); // keep memory bounded
  next();
};

// Body { full_name, phone, role: 'customer' | 'manager' }.
// Customers: the first login creates the account (201). Admins must already exist.
router.post('/login', authRateLimit, async (req, res) => {
  const { full_name, phone, role } = req.body || {};
  const result = await auth.login({ full_name, phone, role });
  res.status(result.created ? 201 : 200).json(result);
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await auth.getUser(req.user.id);
  if (!user) throw Object.assign(new Error('Account not found'), { status: 401 });
  res.json({ user });
});

// An admin can add another admin: body { full_name, phone }
router.post('/managers', requireManager, async (req, res) => {
  const { full_name, phone } = req.body || {};
  res.status(201).json({ user: await auth.createManager({ full_name, phone }, req.user) });
});

module.exports = router;
