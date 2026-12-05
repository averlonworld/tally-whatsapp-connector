const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('./db');
const settings = require('./settings');

/* Session signing key. JWT_SECRET from .env when set; otherwise a random key made once for this install and kept in
   its database. (The old fallback was a fixed word in the source code, so anyone could forge a sign-in.) */
const SECRET = (() => {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET !== 'change-me') return process.env.JWT_SECRET;
  let s = settings.raw('jwtSecret');
  if (!s) { s = crypto.randomBytes(48).toString('base64url'); settings.setRaw('jwtSecret', s); }
  return s;
})();

/* Password policy (sign-in passwords of the dashboard) */
const WEAK = new Set(['admin123', 'password', 'password1', 'password123', '12345678', '123456789', 'qwerty123', 'welcome1', 'welcome123', 'admin@123']);
function passwordProblem(pw, email = '') {
  pw = String(pw || '');
  if (pw.length < 8) return 'Use at least 8 characters.';
  if (pw.length > 128) return 'Use at most 128 characters.';
  if (!/[a-z]/i.test(pw) || !/[0-9]/.test(pw)) return 'Use both letters and numbers.';
  if (WEAK.has(pw.toLowerCase())) return 'This password is too common. Choose another one.';
  if (email && pw.toLowerCase() === String(email).toLowerCase()) return 'The password cannot be your email address.';
  return null;
}
const isDefaultPassword = (hash) => bcrypt.compareSync('admin123', hash); // the default printed in the README

/* Wrong-password limits: 5 tries per email from one address, 30 per address, in 15 minutes; then a 15 minute wait */
const WINDOW = 15 * 60 * 1000;
const fails = new Map(); // key -> [timestamps]
const recent = (k) => (fails.get(k) || []).filter((t) => Date.now() - t < WINDOW);
function lockedFor(email, ip) {
  const a = recent(`e:${email}|${ip}`), b = recent(`ip:${ip}`);
  const hit = a.length >= 5 ? a : b.length >= 30 ? b : null;
  return hit ? Math.max(1, Math.ceil((hit[0] + WINDOW - Date.now()) / 60000)) : 0;
}
function noteFail(email, ip) {
  for (const k of [`e:${email}|${ip}`, `ip:${ip}`]) fails.set(k, [...recent(k), Date.now()]);
}
setInterval(() => { for (const k of fails.keys()) if (!recent(k).length) fails.delete(k); }, WINDOW).unref();

const DUMMY = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 10); // same work when the email does not exist
const sign = (u) => jwt.sign({ id: u.id, role: u.role, name: u.name }, SECRET, { expiresIn: '7d' });

/** Sign in. Returns { token, user, mustChange } or throws { status, message } */
function login(email, password, ip = '') {
  email = String(email || '').trim().toLowerCase();
  const wait = lockedFor(email, ip);
  if (wait) throw Object.assign(new Error(`Too many attempts. Try again in ${wait} minute${wait === 1 ? '' : 's'}.`), { status: 429 });
  const u = email && db.prepare('SELECT * FROM users WHERE lower(email)=? AND active=1').get(email);
  const ok = bcrypt.compareSync(String(password || ''), u ? u.password : DUMMY);
  if (!u || !ok) {
    noteFail(email, ip);
    console.warn(`[auth] failed sign-in for "${email}" from ${ip || '?'}`);
    throw Object.assign(new Error('Incorrect email or password.'), { status: 401 });
  }
  fails.delete(`e:${email}|${ip}`);
  db.prepare("UPDATE users SET last_login=datetime('now') WHERE id=?").run(u.id);
  const mustChange = !!u.must_change || isDefaultPassword(u.password);
  return { token: sign(u), user: { id: u.id, name: u.name, email: u.email, role: u.role }, mustChange };
}

/** Change one's own password (needs the current one) */
function changePassword(userId, current, next) {
  const u = db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(userId);
  if (!u || !bcrypt.compareSync(String(current || ''), u.password)) throw Object.assign(new Error('Your current password is not correct.'), { status: 400 });
  if (String(next) === String(current)) throw Object.assign(new Error('Choose a password different from the current one.'), { status: 400 });
  const bad = passwordProblem(next, u.email);
  if (bad) throw Object.assign(new Error(bad), { status: 400 });
  db.prepare('UPDATE users SET password=?, must_change=0 WHERE id=?').run(bcrypt.hashSync(String(next), 10), u.id);
  console.log(`[auth] password changed for "${u.email}"`);
}

function verify(token) {
  try { return jwt.verify(token, SECRET); } catch { return null; }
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

module.exports = { login, changePassword, passwordProblem, verify, requireAuth, requireAdmin };
