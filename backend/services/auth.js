// Accounts and login tokens. Login = name + phone number (no email, no password).
//
//   customer: first login creates the account; later logins need the same name + phone
//   manager : name + phone must match an existing admin account (no self sign-up)
//
// SECURITY NOTE: name + phone is not a secret. Anyone who knows both can log in as that person.
// Fine for a demo; for real use add a one-time SMS code (OTP) to the phone.
//
// Tokens: JWT (HS256), 12 h, signed with JWT_SECRET.

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { query } = require('../config/database');

const TOKEN_TTL = '12h';
const MANAGER_ROLES = new Set(['manager', 'admin']); // 'admin' from the old schema counts as manager

let secret = process.env.JWT_SECRET;
if (!secret) {
  if (process.env.NODE_ENV === 'production') throw new Error('JWT_SECRET must be set in production');
  // development only: logins stop working whenever the server restarts
  secret = crypto.randomBytes(32).toString('hex');
  console.warn('⚠  JWT_SECRET not set: using a temporary secret (everyone is logged out on restart)');
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

/** "+91 98400-12345", "098400 12345", "9840012345" -> "9840012345"; null if not a 10-digit Indian mobile */
const normalisePhone = (input) => {
  let d = String(input || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
};

/** Compare names ignoring case and extra spaces */
const normaliseName = (s) => String(s || '').trim().replace(/\s+/g, ' ').toLowerCase();

const formatPhone = (d) => `+91 ${d.slice(0, 5)} ${d.slice(5)}`;

const publicUser = (u) => ({
  id: u.id,
  full_name: u.full_name,
  phone: u.phone,
  role: MANAGER_ROLES.has(u.role) ? 'manager' : u.role,
});

const signToken = (user) => jwt.sign({ sub: user.id, role: publicUser(user).role }, secret, { expiresIn: TOKEN_TTL });

/** @returns {{ id, role } | null} */
const verifyToken = (token) => {
  try {
    const p = jwt.verify(token, secret, { algorithms: ['HS256'] });
    return { id: p.sub, role: p.role };
  } catch {
    return null;
  }
};

const validate = ({ full_name, phone }) => {
  const name = String(full_name || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 100) throw httpError(400, 'Please enter your name (2-100 characters)');
  const phoneNorm = normalisePhone(phone);
  if (!phoneNorm) throw httpError(400, 'Please enter a 10-digit mobile number, e.g. 98400 12345');
  return { name, phoneNorm };
};

const findByPhone = async (phoneNorm, roles) => {
  const { rows } = await query(
    `SELECT id, full_name, phone, phone_norm, role, is_active FROM users
     WHERE phone_norm = $1 AND role = ANY($2::text[])`,
    [phoneNorm, roles]
  );
  return rows[0] || null;
};

const insertUser = async ({ name, phoneNorm, role }) => {
  try {
    const { rows } = await query(
      `INSERT INTO users (full_name, phone, phone_norm, role)
       VALUES ($1, $2, $3, $4)
       RETURNING id, full_name, phone, phone_norm, role, is_active`,
      [name, formatPhone(phoneNorm), phoneNorm, role]
    );
    return rows[0];
  } catch (err) {
    if (err.code === '23505') throw httpError(409, 'This phone number is already registered');
    throw err;
  }
};

/**
 * Log in with name + phone.
 * @param {'customer'|'manager'} role  which door the person chose on the website
 * @returns {{ token, user, created }}
 */
const login = async ({ full_name, phone, role }) => {
  if (!['customer', 'manager'].includes(role)) throw httpError(400, 'role must be customer or manager');
  const { name, phoneNorm } = validate({ full_name, phone });

  const any = await findByPhone(phoneNorm, ['customer', 'manager', 'admin']);
  if (any && publicUser(any).role !== role) {
    throw httpError(403, role === 'manager'
      ? 'This number belongs to a customer account, not an admin'
      : 'This number belongs to an admin account: use the admin login');
  }

  let user = any;
  let created = false;
  if (!user) {
    if (role === 'manager') throw httpError(401, 'No admin account with this name and phone number');
    user = await insertUser({ name, phoneNorm, role: 'customer' }); // first login creates the customer
    created = true;
  } else if (normaliseName(user.full_name) !== normaliseName(name)) {
    throw httpError(401, 'Name and phone number do not match');
  }
  if (user.is_active === false) throw httpError(403, 'This account is disabled');
  return { token: signToken(user), user: publicUser(user), created };
};

/** A manager adds another manager */
const createManager = async ({ full_name, phone }, createdBy) => {
  if (!createdBy || !MANAGER_ROLES.has(createdBy.role)) throw httpError(403, 'Only an admin can create admin accounts');
  const { name, phoneNorm } = validate({ full_name, phone });
  return publicUser(await insertUser({ name, phoneNorm, role: 'manager' }));
};

const getUser = async (id) => {
  const { rows } = await query('SELECT id, full_name, phone, role, is_active FROM users WHERE id = $1', [id]);
  return rows[0] && rows[0].is_active !== false ? publicUser(rows[0]) : null;
};

module.exports = {
  login, createManager, getUser, signToken, verifyToken, publicUser, normalisePhone, normaliseName, MANAGER_ROLES,
};
