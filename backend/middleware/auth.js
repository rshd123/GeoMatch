// Login checks for routes.
//   authenticate     reads "Authorization: Bearer <token>" and sets req.user = { id, role } (or leaves it unset)
//   requireAuth      401 unless logged in
//   requireRole(...) 403 unless the user has one of the roles

const { verifyToken } = require('../services/auth');

const httpError = (status, message) => Object.assign(new Error(message), { status });

const authenticate = (req, res, next) => {
  const header = req.headers.authorization || '';
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (m) {
    const user = verifyToken(m[1].trim());
    if (user) req.user = user;
  }
  next();
};

const requireAuth = (req, res, next) => {
  if (!req.user) throw httpError(401, 'Please log in');
  next();
};

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user) throw httpError(401, 'Please log in');
  if (!roles.includes(req.user.role)) throw httpError(403, `Only ${roles.join(' or ')} accounts can do this`);
  next();
};

const requireManager = requireRole('manager');
const requireCustomer = requireRole('customer');

module.exports = { authenticate, requireAuth, requireRole, requireManager, requireCustomer };
