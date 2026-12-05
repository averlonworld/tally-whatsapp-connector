const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('./db');
const config = require('./config');

function login(email, password) {
  // email is matched ignoring capitals and spaces ("Admin@Local " signs in as admin@local)
  const u = db.prepare('SELECT * FROM users WHERE lower(email)=lower(?) AND active=1').get(String(email || '').trim());
  if (!u || !bcrypt.compareSync(password, u.password)) return null;
  const token = jwt.sign({ id: u.id, role: u.role, name: u.name }, config.jwtSecret, { expiresIn: '7d' });
  return { token, user: { id: u.id, name: u.name, email: u.email, role: u.role } };
}

function verify(token) {
  try { return jwt.verify(token, config.jwtSecret); } catch { return null; }
}

function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  const user = token && verify(token);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}

module.exports = { login, verify, requireAuth, requireAdmin };
