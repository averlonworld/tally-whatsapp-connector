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

const err = (message, status) => Object.assign(new Error(message), { status });
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sign in. Returns { token, user, mustChange }, or { mfaRequired, mfaToken } when Licentic asks for a code; throws { status, message }.
 *  The email and password of a dashboard user, or else of the Licentic account the licence was issued to (licenceSignIn). */
async function login(email, password, ip = '', { code, mfaToken } = {}) {
  email = String(email || '').trim().toLowerCase();
  if (mfaToken) return licenceSignIn({ code, mfaToken }, ip); // second step of a Licentic sign-in
  const wait = lockedFor(email, ip);
  if (wait) throw err(`Too many attempts. Try again in ${wait} minute${wait === 1 ? '' : 's'}.`, 429);
  const u = email && db.prepare('SELECT * FROM users WHERE lower(email)=? AND active=1').get(email);
  const ok = bcrypt.compareSync(String(password || ''), u ? u.password : DUMMY);
  if (!u || !ok) {
    const lic = {}; // what Licentic said, when it was asked
    const route = password ? licenceRoute(email) : null;
    if (route) {
      const r = await licenceSignIn({ email, password }, ip, { quiet: true, hasLocal: !!u, why: lic });
      if (r) return r;
    }
    noteFail(email, ip);
    const disabled = !u && db.prepare('SELECT 1 FROM users WHERE lower(email)=? AND active=0').get(email);
    const why = u ? 'wrong password' : disabled ? 'this user is disabled (Team > Enable)'
      : lic.licentic ? `no dashboard user with this email, and Licentic refused the password (${lic.licentic})`
      : lic.refused ? `no dashboard user with this email; ${lic.refusedWhy}`
      : 'no dashboard user with this email (add them under Team, or assign them this connector\'s licence in Licentic)';
    console.warn(`[auth] failed sign-in for "${email}" from ${ip || '?'}: ${why}`);
    // a wrong password of an existing user stays "incorrect"; otherwise say what to do, so nobody is left guessing
    if (u) throw err('Incorrect email or password.', 401);
    if (disabled) throw err('This account is switched off. Ask your admin to enable it under Team.', 401);
    const portal = require('./licence').portal();
    if (lic.licentic) throw err(`Licentic did not accept this email and password ("${lic.licentic}"). Use your Licentic account's password. If the licence was just assigned to you, first set your password from the email Licentic sent you, or use "Forgot password" at ${portal}.`, 401);
    if (lic.refused) throw err(lic.refused, 403);
    throw err('There is no account for this email on this connector. Team members: ask your admin to add you under Team. Bought your own licence? Sign in at your own connector address (your provider sends it to you), not on another company\'s connector.', 401);
  }
  fails.delete(`e:${email}|${ip}`);
  return finish(u);
}

/** The session for a user whose password (or Licentic account) was checked */
function finish(u, { viaLicence = false } = {}) {
  // per-user plan: members beyond the users the plan pays for cannot sign in. An admin always can (else nobody
  // could add users or free a place), but only into Subscription, Team and Support (see requireAuth)
  const seat = require('./licence').userLimit(u.id);
  if (seat && u.role !== 'admin') throw err(seat, 403);
  db.prepare("UPDATE users SET last_login=datetime('now') WHERE id=?").run(u.id);
  const mustChange = !viaLicence && (!!u.must_change || isDefaultPassword(u.password));
  // the server holds this session to "change your password" only (requireAuth), not just the dashboard
  if (mustChange && !u.must_change) db.prepare('UPDATE users SET must_change=1 WHERE id=?').run(u.id);
  return { token: sign(u), user: { id: u.id, name: u.name, email: u.email, role: u.role, overPlan: !!seat }, mustChange };
}

/* ---- Sign in with a Licentic account (its email and password), so nobody has to create accounts by hand:
   - 'owner': the licence owner (the Licentic account this connector is linked to, or LICENCE_OWNER in .env, set by
     the seller per connector) always gets in as an admin: their dashboard user is made, re-enabled or made admin.
   - 'claim': a new connector (no admin has set their own password yet, no owner): the first Licentic account with an
     active plan for this product becomes the owner, and the default admin with the printed password is switched off.
   - 'member': anyone whose Licentic account holds the very licence this connector uses (same licence key, e.g. a
     user the seller assigned to it) gets in as a team member, within the users the plan pays for. */
const freshInstall = () => !db.prepare("SELECT 1 FROM users WHERE role='admin' AND active=1 AND must_change=0").get();
function licenceRoute(email) {
  const lic = require('./licence');
  if (!lic.configured() || !EMAIL_RE.test(String(email || ''))) return null;
  const e = String(email).trim().toLowerCase();
  const owner = lic.owner();
  if (owner === e || lic.envOwners().includes(e)) return 'owner';
  // a new connector can be claimed only when nobody is named: with LICENCE_OWNER set, only that owner gets in as admin
  if (!owner && !lic.envOwners().length && freshInstall()) return 'claim';
  if (lic.linkedKey()) return 'member';
  return null;
}
const licenceSignInAllowed = (email) => !!licenceRoute(email);
const mask = (e) => String(e || '').replace(/^(.{2})[^@]*(@.*)$/, (m, a, b) => a + '•••' + b);
async function licenceSignIn(creds, ip, { quiet = false, hasLocal = false, why = {} } = {}) {
  const lic = require('./licence');
  const key = creds.email ? `e:${creds.email}|${ip}` : `ip:${ip}`;
  let sess;
  try { sess = await lic.verifyCustomer(creds); } catch (e) {
    if (e.status) { why.licentic = e.message; if (quiet) return null; noteFail(creds.email || '', ip); throw err(creds.mfaToken ? 'The code is not correct or has expired. Sign in again.' : 'Incorrect email or password.', 401); }
    // Licentic cannot be reached: a dashboard user with a wrong password just gets "incorrect"
    if (quiet && hasLocal) return null;
    throw err(`Could not check your Licentic account: ${e.message}`, 503);
  }
  if (sess.mfaRequired) return { mfaRequired: true, mfaToken: sess.mfaToken };
  return admit(sess, ip, { quiet, why, key });
}

/** A verified Licentic session (password checked here, or by the portal): let it in as owner, claimer or member, or refuse */
async function admit(sess, ip, { quiet = false, why = {}, key = '' } = {}) {
  const lic = require('./licence');
  const route = licenceRoute(sess.email);
  const refuse = (reason, msg) => { console.warn(`[auth] Licentic account "${sess.email}" not let in from ${ip || '?'}: ${reason}`); why.refused = msg; why.refusedWhy = reason; if (quiet) return null; throw err(msg, 403); };
  if (!route) {
    const owner = lic.owner();
    return refuse('not the licence owner and this connector has no plan yet', owner ? `This connector belongs to another Licentic account (${mask(owner)}). Sign in with that account, or with the email and password your admin gave you.`
      : 'This connector is already set up. Sign in with the email and password your admin gave you.');
  }
  if (route === 'member') {
    const licKey = lic.linkedKey();
    if (!sess.licences.some((l) => lic.usable(l) && l.licenseKey && l.licenseKey === licKey)) {
      return refuse(sess.licenceError ? `licences could not be read (${sess.licenceError})` : 'their Licentic account does not hold this connector\'s licence',
        'Your Licentic password is right, but this connector belongs to another company\'s licence. Bought your own licence? Sign in at your own connector address (your provider sends it to you). Team member of this company? Ask your admin to add you under Team.');
    }
    fails.delete(key);
    const u = memberUser(sess.email, sess.name); // throws when every paid user place is taken
    console.log(`[auth] "${sess.email}" signed in with their Licentic account (holds this connector's licence) from ${ip || '?'}`);
    return finish(u, { viaLicence: true });
  }
  if (route === 'claim' && !sess.usable) {
    if (quiet) console.warn(`[auth] Licentic account "${sess.email}" has no active plan for this product`);
    throw err(sess.licenceError ? `Signed in to Licentic, but your plan could not be read: ${sess.licenceError}`
      : 'Your Licentic account has no active plan for Tally WhatsApp Connector yet. Buy a plan (or ask your provider to assign one to this email), then sign in again.', 403);
  }
  fails.delete(key);
  await lic.adopt(sess); // link the connector to this account and read the plan (users, numbers, end date)
  const u = ownerUser(sess.email, sess.name);
  console.log(`[auth] licence owner "${sess.email}" signed in with their Licentic account from ${ip || '?'}`);
  return finish(u, { viaLicence: true });
}
/** Sign-in handed over by the workspace portal (gateway.js): the portal checked the Licentic password */
async function handoff(token, ip) {
  if (!process.env.WORKSPACE || !process.env.GATEWAY_SECRET) throw err('Not available on this connector.', 404);
  const d = require('./handoff').open(process.env.GATEWAY_SECRET, token);
  if (d.ws !== process.env.WORKSPACE) throw err('This sign-in link is for another workspace. Open the portal again.', 401);
  const api = require('./licentic-api');
  const sess = { email: api.lower(d.email), name: d.name || '', token: d.lt, refreshToken: d.lr || '', licences: [] };
  try { sess.licences = (await api.fetchLicences(d.lt)).all; } catch (e) { sess.licenceError = e.message; }
  sess.usable = sess.licences.some(api.usable);
  console.log(`[auth] "${sess.email}" came in from the portal (${ip || '?'})`);
  return admit(sess, ip, {});
}

/** A team member who holds this connector's licence in Licentic: made (agent) within the paid users; a member an admin switched off stays off */
function memberUser(email, name) {
  const lic = require('./licence');
  let u = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(email);
  if (!u) {
    lic.assertUserSeat();
    const id = db.prepare('INSERT INTO users (name,email,password,role,must_change) VALUES (?,?,?,?,0)')
      .run(String(name || email.split('@')[0]).trim().slice(0, 80), email, bcrypt.hashSync(crypto.randomBytes(24).toString('base64url'), 10), 'agent').lastInsertRowid;
    require('./accounts').setAccess(require('./accounts').defaultId(), [{ userId: id, level: 'assigned' }]);
    console.log(`[auth] team member "${email}" added (holds this connector's licence in Licentic)`);
    u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  } else if (!u.active) {
    // switched off by an admin under Team: holding the licence in Licentic does not switch them back on
    console.warn(`[auth] "${email}" holds this connector's licence in Licentic but is switched off under Team: not let in`);
    throw err('This account is switched off. Ask your admin to enable it under Team.', 403);
  } else if (u.must_change) {
    db.prepare('UPDATE users SET must_change=0 WHERE id=?').run(u.id); // the Licentic password was checked
    u = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
  }
  require('./inbox').syncRooms?.();
  return u;
}
/** The licence owner's dashboard user: made, re-enabled and made admin when needed */
function ownerUser(email, name) {
  let u = db.prepare('SELECT * FROM users WHERE lower(email)=?').get(email);
  if (!u) {
    const id = db.prepare('INSERT INTO users (name,email,password,role,must_change) VALUES (?,?,?,?,0)')
      .run(String(name || email.split('@')[0]).trim().slice(0, 80), email, bcrypt.hashSync(crypto.randomBytes(24).toString('base64url'), 10), 'admin').lastInsertRowid;
    console.log(`[auth] admin account made for the licence owner "${email}"`);
    u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  } else if (!u.active || u.role !== 'admin' || u.must_change) {
    db.prepare('UPDATE users SET active=1, role=?, must_change=0 WHERE id=?').run('admin', u.id);
    u = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
  }
  // the default admin (printed password, never changed) is not needed any more: switch it off
  const config = require('./config');
  const def = db.prepare("SELECT id, password FROM users WHERE lower(email)=lower(?) AND role='admin' AND active=1 AND must_change=1 AND id!=?").get(config.adminEmail, u.id);
  if (def) { db.prepare('UPDATE users SET active=0 WHERE id=?').run(def.id); console.log(`[auth] default admin "${config.adminEmail}" switched off (the licence owner is the admin now)`); }
  require('./inbox').syncRooms?.();
  return u;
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
    // the role in force now, not the one written in the session when it was made (a demoted admin loses admin at once)
    return { ...p, role: u.role, mustChange: !!u.must_change, overPlan: over };
  } catch { return null; }
}

// a user who must set their own password (default admin123, or a password an admin gave them) may do only that
const MUST_CHANGE_OK = new Set(['POST /auth/change-password', 'GET /me']);
// an admin beyond the paid users may only fix that: the plan, the team (disable a member to take their place), support
const OVER_PLAN_OK = [/^GET \/me$/, /^POST \/auth\/change-password$/, /^(GET|POST) \/license(\/[a-z]+)?$/, /^(GET|POST) \/license\/extras(\/(order|verify))?$/, /^GET \/users$/, /^PATCH \/users\/\d+$/,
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

module.exports = { login, handoff, licenceSignInAllowed, licenceRoute, freshInstall, changePassword, setPassword, passwordProblem, requestReset, checkReset, resetWithToken, emailReady: mailer.configured, sign, verify, requireAuth, requireAdmin };
