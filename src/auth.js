const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('./db');
const settings = require('./settings');
const mailer = require('./mailer');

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
  // per-user plan: members beyond the users the plan pays for cannot sign in. An admin always can (else nobody
  // could add users or free a place), but only into Subscription, Team and Support (see requireAuth)
  const seat = require('./licence').userLimit(u.id);
  if (seat && u.role !== 'admin') throw Object.assign(new Error(seat), { status: 403 });
  db.prepare("UPDATE users SET last_login=datetime('now') WHERE id=?").run(u.id);
  const mustChange = !!u.must_change || isDefaultPassword(u.password);
  // the server holds this session to "change your password" only (requireAuth), not just the dashboard
  if (mustChange && !u.must_change) db.prepare('UPDATE users SET must_change=1 WHERE id=?').run(u.id);
  return { token: sign(u), user: { id: u.id, name: u.name, email: u.email, role: u.role, overPlan: !!seat }, mustChange };
}

/** Change one's own password (needs the current one) */
function changePassword(userId, current, next) {
  const u = db.prepare('SELECT * FROM users WHERE id=? AND active=1').get(userId);
  if (!u || !bcrypt.compareSync(String(current || ''), u.password)) throw Object.assign(new Error('Your current password is not correct.'), { status: 400 });
  if (String(next) === String(current)) throw Object.assign(new Error('Choose a password different from the current one.'), { status: 400 });
  const bad = passwordProblem(next, u.email);
  if (bad) throw Object.assign(new Error(bad), { status: 400 });
  setPassword(u.id, next, { mustChange: false });
  console.log(`[auth] password changed for "${u.email}"`);
  notifyChanged(u);
  return sign(u); // a fresh session: sessions from before the change no longer work
}

/** Store a new password; sessions signed in before this moment stop working */
function setPassword(userId, password, { mustChange = false } = {}) {
  db.prepare("UPDATE users SET password=?, must_change=?, pw_changed_at=datetime('now') WHERE id=?")
    .run(bcrypt.hashSync(String(password), 10), mustChange ? 1 : 0, userId);
}
function notifyChanged(u) {
  if (!mailer.configured()) return;
  mailer.send({
    to: u.email, subject: 'Your password was changed',
    text: `The password of your Tally WhatsApp Connector account (${u.email}) was just changed.

If you did not do this, ask your administrator to reset your password straight away.`,
    html: mailer.layout({ heading: 'Your password was changed', paras: [`The password of your Tally WhatsApp Connector account (${u.email}) was just changed.`, 'If you did not do this, ask your administrator to reset your password straight away.'] }),
  }).catch((e) => console.error('[auth] could not send the password changed email:', e.message));
}

/* ---- Forgot password: one-time link by email. Only a hash of the link's token is stored; 30 minutes; one use. */
const RESET_MIN = 30;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const asked = new Map(); // limit reset emails: 3 per email and 10 per address an hour
function tooMany(key, max) { const a = (asked.get(key) || []).filter((t) => Date.now() - t < 3600000); asked.set(key, [...a, Date.now()]); return a.length >= max; }
async function requestReset(email, ip, baseUrl) {
  email = String(email || '').trim().toLowerCase();
  if (!mailer.configured()) throw Object.assign(new Error('Email is not set up on this connector. Ask your administrator to reset your password.'), { status: 400 });
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw Object.assign(new Error('Enter a valid email address.'), { status: 400 });
  // the same answer whether or not the account exists, so the page does not reveal who has an account
  if (tooMany('e:' + email, 3) | tooMany('ip:' + ip, 10)) { console.warn(`[auth] reset requests limited for "${email}" from ${ip}`); return; }
  const u = db.prepare('SELECT * FROM users WHERE lower(email)=? AND active=1').get(email);
  if (!u) { console.warn(`[auth] reset requested for unknown "${email}" from ${ip}`); return; }
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare("UPDATE password_resets SET used_at=datetime('now') WHERE user_id=? AND used_at IS NULL").run(u.id); // older links stop working
  db.prepare(`INSERT INTO password_resets (user_id, token_hash, expires_at, ip) VALUES (?,?,datetime('now','+${RESET_MIN} minutes'),?)`).run(u.id, sha(token), ip);
  const url = `${String(baseUrl).replace(/\/+$/, '')}/#reset=${token}`;
  await mailer.send({
    to: u.email, subject: 'Reset your password',
    text: `Hello ${u.name || ''},

We received a request to reset the password of your Tally WhatsApp Connector account (${u.email}).

Open this link to choose a new password (valid for ${RESET_MIN} minutes, works once):
${url}

If you did not ask for this, ignore this email: your password stays the same.`,
    html: mailer.layout({
      heading: 'Reset your password',
      paras: [`Hello ${u.name || ''},`, `We received a request to reset the password of your Tally WhatsApp Connector account (${u.email}).`, `Choose a new password with the button below. The link is valid for ${RESET_MIN} minutes and works once.`],
      button: { label: 'Choose a new password', url },
      foot: 'If you did not ask for this, ignore this email: your password stays the same.',
    }),
  });
  console.log(`[auth] reset link sent to "${u.email}" (asked from ${ip})`);
}
function resetRow(token) {
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(String(token || ''))) return null;
  return db.prepare(`SELECT r.id, r.user_id, u.email, u.name FROM password_resets r JOIN users u ON u.id=r.user_id
    WHERE r.token_hash=? AND r.used_at IS NULL AND r.expires_at > datetime('now') AND u.active=1`).get(sha(token));
}
const maskEmail = (e) => String(e).replace(/^(.{2})[^@]*(@.*)$/, (m, a, b) => a + '•••' + b);
function checkReset(token) { const r = resetRow(token); return r ? { valid: true, email: maskEmail(r.email) } : { valid: false }; }
function resetWithToken(token, password) {
  const r = resetRow(token);
  if (!r) throw Object.assign(new Error('This reset link is not valid any more (links work once, for 30 minutes). Request a new one.'), { status: 400 });
  const bad = passwordProblem(password, r.email);
  if (bad) throw Object.assign(new Error(bad), { status: 400 });
  setPassword(r.user_id, password, { mustChange: false });
  db.prepare("UPDATE password_resets SET used_at=datetime('now') WHERE user_id=? AND used_at IS NULL").run(r.user_id);
  for (const k of fails.keys()) if (k.startsWith(`e:${r.email.toLowerCase()}|`)) fails.delete(k); // lift a wrong-password lock
  console.log(`[auth] password reset by email link for "${r.email}"`);
  notifyChanged(r);
}

/** A signed session that is still valid: the user is active and has not changed password since signing in */
function verify(token) {
  try {
    const p = jwt.verify(token, SECRET);
    const u = db.prepare('SELECT active, role, pw_changed_at, must_change FROM users WHERE id=?').get(p.id);
    if (!u || !u.active) return null;
    const over = !!require('./licence').userLimit(p.id); // beyond the paid users (plan reduced)
    if (over && u.role !== 'admin') return null; // a member is signed out; an admin keeps a limited session
    if (u.pw_changed_at && p.iat < Math.floor(Date.parse(u.pw_changed_at.replace(' ', 'T') + 'Z') / 1000)) return null;
    return { ...p, mustChange: !!u.must_change, overPlan: over };
  } catch { return null; }
}

// a user who must set their own password (default admin123, or a password an admin gave them) may do only that
const MUST_CHANGE_OK = new Set(['POST /auth/change-password', 'GET /me']);
// an admin beyond the paid users may only fix that: the plan, the team (disable a member to take their place), support
const OVER_PLAN_OK = [/^GET \/me$/, /^POST \/auth\/change-password$/, /^(GET|POST) \/license(\/[a-z]+)?$/, /^GET \/users$/, /^PATCH \/users\/\d+$/,
  /^(GET|POST) \/support\/tickets(\/\d+\/(reply|retry))?$/, /^(GET|POST) \/notifications(\/read)?$/];
function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  const user = token && verify(token);
  if (!user) return res.status(401).json({ error: 'Unauthorized' });
  if (user.mustChange && !MUST_CHANGE_OK.has(`${req.method} ${req.path}`)) return res.status(403).json({ error: 'Set your own password first.', mustChange: true });
  if (user.overPlan && !OVER_PLAN_OK.some((re) => re.test(`${req.method} ${req.path}`))) {
    return res.status(403).json({ error: require('./licence').userLimit(user.id) || 'Your login is beyond the users your plan pays for.', overPlan: true });
  }
  req.user = user;
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  next();
}

module.exports = { login, changePassword, setPassword, passwordProblem, requestReset, checkReset, resetWithToken, emailReady: mailer.configured, sign, verify, requireAuth, requireAdmin };
