/**
 * Workspaces: one address for every customer company (MULTI_WORKSPACE=true).
 *
 * The gateway is the front door (port 3500). Its portal (/portal) is where a buyer signs in with their Licentic
 * account, buys the plan (Licentic checkout) and creates a workspace for their licence; team members go to their
 * company's workspace from there. Each workspace is a complete connector of its own: its own process, database,
 * WhatsApp numbers, Tally Bridges and backups (data/workspaces/<name>), so no company can see another's data.
 *
 * Requests reach a workspace by, in this order:
 *   1. its address  /w/<name>/...  (links from the portal, the Bridge's connection code, reset links): a page opened
 *      this way remembers the workspace in a cookie and continues at the normal address
 *   2. its own sub-domain  <name>.<WORKSPACE_DOMAIN>  (when WORKSPACE_DOMAIN is set and DNS/certificate allow it)
 *   3. the workspace cookie set by 1. (the dashboard's own requests, live updates)
 *   4. requests of the add-on / Bridge without a workspace (older Bridges), and pages without a cookie when only the
 *      connector from before workspaces exists: the "main" workspace (that earlier connector, kept as it was)
 *
 * The portal checks the Licentic password once, then hands the sign-in to the workspace (handoff.js), so the owner
 * lands in their dashboard as admin. Licentic remains where licences, users and WhatsApp numbers are bought.
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const Database = require('better-sqlite3');
const config = require('./config');
const lapi = require('./licentic-api');
const handoff = require('./handoff');

const PORT = config.port;
const ROOT = config.dataDir; // the data folder: the earlier connector's files stay here ("main")
const GW_DIR = path.join(ROOT, 'gateway');
const WS_DIR = path.join(ROOT, 'workspaces');
const PORT_BASE = Number(process.env.WORKSPACE_PORT_BASE) || 4100;
const DOMAIN = String(process.env.WORKSPACE_DOMAIN || '').trim().toLowerCase().replace(/^\.+/, ''); // sub-domain routing (optional)
const PUBLIC = String(process.env.APP_URL || '').replace(/\/+$/, ''); // e.g. https://tallywhatsapp.averlonworld.org
const RESERVED = new Set(['www', 'api', 'app', 'portal', 'gw', 'w', 'admin', 'static', 'assets', 'download', 'downloads', 'tdl', 'bridge', 'tally',
  'socket', 'mail', 'support', 'help', 'status', 'healthz', 'login', 'signin', 'signup', 'register', 'billing', 'licentic', 'test', 'demo']);
const SESSION_H = 12;

fs.mkdirSync(GW_DIR, { recursive: true });
fs.mkdirSync(WS_DIR, { recursive: true });
const db = new Database(path.join(GW_DIR, 'gateway.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS workspaces (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL, owner_email TEXT NOT NULL DEFAULT '', licence_key TEXT NOT NULL DEFAULT '',
  port INTEGER UNIQUE NOT NULL, secret TEXT NOT NULL, data_dir TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ws_licence ON workspaces(licence_key) WHERE licence_key != '';
CREATE TABLE IF NOT EXISTS portal_sessions (
  id_hash TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT, token TEXT, refresh TEXT, expires_at INTEGER NOT NULL
);
`);
const lower = lapi.lower;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const all = () => db.prepare('SELECT * FROM workspaces ORDER BY created_at').all();
const bySlug = (slug) => (slug ? db.prepare('SELECT * FROM workspaces WHERE slug=?').get(String(slug).toLowerCase()) : null);
const freePort = () => { const used = new Set(all().map((w) => w.port)); let p = PORT_BASE; while (used.has(p) || p === PORT) p++; return p; };

// the connector from before workspaces (data/connector.db) becomes the "main" workspace, unchanged
if (!bySlug('main') && fs.existsSync(path.join(ROOT, 'connector.db'))) {
  db.prepare('INSERT INTO workspaces (slug, name, port, secret, data_dir) VALUES (?,?,?,?,?)').run('main', process.env.MAIN_WORKSPACE_NAME || 'Main', freePort(), crypto.randomBytes(32).toString('base64url'), ROOT);
  console.log('[gateway] the existing connector is the "main" workspace');
}

/* ---------------------------------------------------------------- workspace processes */
const procs = new Map(); // slug -> { child, ready, restarts, stopping }
function envFor(w) {
  const env = { ...process.env, MULTI_WORKSPACE: '', WORKSPACE: w.slug, WORKSPACE_NAME: w.name, DATA_DIR: w.data_dir, PORT: String(w.port),
    GATEWAY_SECRET: w.secret, APP_URL: PUBLIC ? `${PUBLIC}/w/${w.slug}` : '' };
  if (w.slug !== 'main') {
    // a portal workspace: its owner and its own licence; no default admin (the owner comes in from the portal)
    env.LICENCE_OWNER = w.owner_email; env.LICENCE_KEY = w.licence_key; env.NO_DEFAULT_ADMIN = '1';
  }
  return env;
}
function startWs(w) {
  const cur = procs.get(w.slug);
  if (cur?.child && !cur.child.killed && cur.child.exitCode === null) return;
  const st = cur || { restarts: 0, ready: false, stopping: false };
  st.ready = false; st.stopping = false;
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env: envFor(w), stdio: ['ignore', 'pipe', 'pipe'] });
  st.child = child; st.startedAt = Date.now();
  procs.set(w.slug, st);
  const tag = `[${w.slug}]`;
  const lines = (stream, out) => { let buf = ''; stream.on('data', (d) => { buf += d; const parts = buf.split('\n'); buf = parts.pop(); for (const l of parts) if (l.trim()) out(`${tag} ${l}`); }); };
  lines(child.stdout, console.log); lines(child.stderr, console.error);
  child.on('exit', (code, sig) => {
    st.ready = false;
    if (st.stopping || stopping) return;
    // a crash: start it again, waiting longer each time it fails soon after starting
    st.restarts = Date.now() - st.startedAt < 60000 ? st.restarts + 1 : 0;
    const wait = Math.min(1000 * 2 ** st.restarts, 60000);
    console.error(`[gateway] workspace ${w.slug} stopped (${sig || code}); starting again in ${Math.round(wait / 1000)} s`);
    setTimeout(() => { if (bySlug(w.slug)) startWs(bySlug(w.slug)); }, wait).unref();
  });
}
/** Wait until a workspace answers (after creating or restarting it) */
async function whenReady(w, ms = 40000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    // restarting (new licence): the old process may still answer for a moment; wait for the new one
    if (procs.get(w.slug)?.stopping) { await new Promise((r) => setTimeout(r, 300)); continue; }
    try { const r = await fetch(`http://127.0.0.1:${w.port}/healthz`, { signal: AbortSignal.timeout(2000) }); if (r.ok) { procs.get(w.slug).ready = true; return true; } } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

/* ---------------------------------------------------------------- portal sessions (Licentic sign-in) */
const cookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const secure = (req) => String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || !!req.socket.encrypted;
const cookie = (req, name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax${secure(req) ? '; Secure' : ''}${maxAge !== undefined ? `; Max-Age=${maxAge}` : ''}`;
function portalSession(req) {
  const id = cookies(req).twc_portal;
  if (!id) return null;
  const s = db.prepare('SELECT * FROM portal_sessions WHERE id_hash=?').get(sha(id));
  if (!s || s.expires_at < Date.now()) return null;
  return s;
}
setInterval(() => db.prepare('DELETE FROM portal_sessions WHERE expires_at < ?').run(Date.now()), 3600000).unref();

/** A workspace whose licence ended (a free trial, or a plan replaced in Licentic) moves to the owner's new active licence
 *  that no workspace uses yet (the latest ending), and restarts with it: buying the paid plan after the trial just works */
function moveToNewLicence(s, licences) {
  const usedKeys = new Set(all().map((w) => w.licence_key).filter(Boolean));
  const moved = [];
  for (const w of all().filter((x) => x.owner_email === s.email && x.licence_key)) {
    const cur = licences.find((l) => l.licenseKey === w.licence_key);
    if (cur && lapi.usable(cur)) continue;
    const next = licences.filter((l) => l.licenseKey && lapi.usable(l) && !usedKeys.has(l.licenseKey)).sort((a, b) => new Date(b.endDate) - new Date(a.endDate))[0];
    if (!next) continue;
    db.prepare('UPDATE workspaces SET licence_key=? WHERE slug=?').run(next.licenseKey, w.slug);
    usedKeys.add(next.licenseKey);
    console.log(`[portal] workspace "${w.slug}" moved from licence ${maskKey(w.licence_key)} (${cur ? cur.status : 'gone'}) to ${maskKey(next.licenseKey)} (${next.licenseType || 'plan'})`);
    restartWs(bySlug(w.slug));
    moved.push(w.slug);
  }
  return moved;
}
function restartWs(w) {
  const st = procs.get(w.slug);
  if (!st?.child || st.child.exitCode !== null) return startWs(w);
  st.stopping = true; st.ready = false;
  st.child.once('exit', () => startWs(bySlug(w.slug)));
  try { st.child.kill('SIGTERM'); } catch { startWs(w); }
}

/** The signed-in customer's licences of this product (renews the Licentic sign-in once when it expired) */
async function licencesOf(s) {
  try { return (await lapi.fetchLicences(s.token)).all; } catch (e) {
    if (e.status !== 401 || !s.refresh) throw e;
    const r = await lapi.call('POST', '/api/user/refresh', { refreshToken: s.refresh });
    db.prepare('UPDATE portal_sessions SET token=?, refresh=? WHERE id_hash=?').run(r.token, r._refreshToken || s.refresh, s.id_hash);
    s.token = r.token; s.refresh = r._refreshToken || s.refresh;
    return (await lapi.fetchLicences(s.token)).all;
  }
}

// sign-in limits: 8 tries per email and 40 per address in 15 minutes
const tries = new Map();
function limited(key, max) { const now = Date.now(); const a = (tries.get(key) || []).filter((t) => now - t < 900000); tries.set(key, a); return a.length >= max; }
const noteTry = (key) => tries.get(key)?.push(Date.now()) ?? tries.set(key, [Date.now()]);
setInterval(() => { for (const [k, a] of tries) if (!a.some((t) => Date.now() - t < 900000)) tries.delete(k); }, 900000).unref();

const slugify = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').replace(/[\s_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
const validSlug = (s) => /^[a-z0-9]([a-z0-9-]{1,28}[a-z0-9])$/.test(s) && !RESERVED.has(s);
const maskKey = (k) => (k ? String(k).replace(/.(?=.{4})/g, '•') : '');
const wsUrl = (req, slug, frag = '') => {
  const base = DOMAIN ? `${secure(req) ? 'https' : 'http'}://${slug}.${DOMAIN}/` : `/w/${slug}/`;
  return base + frag;
};

/* ---------------------------------------------------------------- the gateway's own API (/gw/api) */
async function readJson(req) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 64 * 1024) throw Object.assign(new Error('Too large'), { status: 413 }); chunks.push(c); }
  try { return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { throw Object.assign(new Error('Bad request'), { status: 400 }); }
}
const send = (res, status, obj, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
// The visitor's own address, for the sign-in and sign-up limits. X-Forwarded-For is read from the right, and only as far as
// the hops are proxies we trust (this machine, nginx/Docker, Cloudflare, TRUSTED_PROXIES): its leftmost entries are typed
// by the visitor, so taking the first one let anyone dodge the limits with a made-up header.
const { trusted } = require('./proxies');
function clientIp(req) {
  let ip = String(req.socket.remoteAddress || '');
  const hops = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  while (hops.length && trusted(ip)) ip = hops.pop();
  return ip.startsWith('::ffff:') ? ip.slice(7) : ip;
}

async function gwApi(req, res, p) {
  const s = portalSession(req);
  if (p === '/gw/api/me' && req.method === 'GET') {
    const main = bySlug('main');
    const freePlan = lapi.FREE_PLAN ? { name: lapi.FREE_PLAN } : null;
    if (!s) return send(res, 200, { signedIn: false, main: !!main, portal: lapi.URL_, numberPrice: lapi.NUMBER_PRICE, userPrice: lapi.USER_PRICE, freePlan });
    let licences = []; let licenceError = '';
    try { licences = await licencesOf(s); } catch (e) { licenceError = e.message; }
    const moved = licences.length ? moveToNewLicence(s, licences) : [];
    const used = new Map(all().filter((w) => w.licence_key).map((w) => [w.licence_key, w]));
    const mine = all().filter((w) => w.owner_email === s.email || (w.licence_key && licences.some((l) => l.licenseKey === w.licence_key)));
    return send(res, 200, {
      signedIn: true, email: s.email, name: s.name, main: !!main, portal: lapi.URL_, numberPrice: lapi.NUMBER_PRICE, userPrice: lapi.USER_PRICE, licenceError, freePlan, moved,
      workspaces: mine.map((w) => ({ slug: w.slug, name: w.name, url: wsUrl(req, w.slug), owner: w.owner_email === s.email, running: !!procs.get(w.slug)?.ready })),
      licences: licences.map((l) => ({ key: maskKey(l.licenseKey), id: l.licenseKey ? sha(l.licenseKey).slice(0, 16) : '', plan: l.licenseType || '', status: l.status, endDate: l.endDate,
        usable: lapi.usable(l), numbers: lapi.numbersOf(l), users: lapi.usersOf(l), workspace: used.get(l.licenseKey)?.slug || null })),
    });
  }
  if (p === '/gw/api/plans' && req.method === 'GET') {
    try { return send(res, 200, { plans: await lapi.plans(), numberPrice: lapi.NUMBER_PRICE, userPrice: lapi.USER_PRICE }); } catch (e) { return send(res, 200, { plans: [], error: e.message, numberPrice: lapi.NUMBER_PRICE, userPrice: lapi.USER_PRICE }); }
  }
  if (p === '/gw/api/login' && req.method === 'POST') {
    const b = await readJson(req); const ip = clientIp(req); const email = lower(b.email);
    if (limited(`ip:${ip}`, 40) || (email && limited(`e:${email}`, 8))) return send(res, 429, { error: 'Too many attempts. Try again in 15 minutes.' });
    if (!b.mfaToken && (!email || !b.password)) return send(res, 400, { error: 'Enter your Licentic email and password.' });
    let sess;
    try { sess = await lapi.customerLogin({ email, password: b.password, code: b.code, mfaToken: b.mfaToken }); } catch (e) {
      noteTry(`ip:${ip}`); if (email) noteTry(`e:${email}`);
      console.warn(`[portal] sign-in refused for "${email || '(code)'}" from ${ip}: ${e.message}`);
      return send(res, e.status ? 401 : 503, { error: e.status ? `Licentic did not accept this email and password ("${e.message}"). If your licence was just assigned, set your password from Licentic's email first, or use "Forgot password".` : `Cannot reach Licentic right now: ${e.message}` });
    }
    if (sess.mfaRequired) return send(res, 200, { mfaRequired: true, mfaToken: sess.mfaToken });
    const id = crypto.randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO portal_sessions (id_hash, email, name, token, refresh, expires_at) VALUES (?,?,?,?,?,?)').run(sha(id), sess.email, sess.name, sess.token, sess.refreshToken, Date.now() + SESSION_H * 3600000);
    console.log(`[portal] "${sess.email}" signed in from ${ip} (${sess.licences.length} licence(s) of this product)`);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, 'twc_portal', id, SESSION_H * 3600) });
  }
  if (p === '/gw/api/trial' && req.method === 'POST') { // new customer: Licentic account + free 1-month licence, password link by email
    const b = await readJson(req); const ip = clientIp(req); const email = lower(b.email);
    if (!lapi.FREE_PLAN) return send(res, 400, { error: 'There is no free trial at the moment. Buy a plan below.' });
    if (limited(`trial:${ip}`, 5)) return send(res, 429, { error: 'Too many sign-ups from here. Try again in 15 minutes.' });
    const name = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 30); const mobile = String(b.mobile || '').replace(/[\s()-]/g, '');
    if (name.length < 3) return send(res, 400, { error: 'Enter your name (at least 3 letters).' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email address.' });
    if (mobile && !/^\+?[0-9]{7,15}$/.test(mobile)) return send(res, 400, { error: 'Enter a valid mobile number.' });
    noteTry(`trial:${ip}`);
    try {
      const r = await lapi.registerFree({ name, mobile, email });
      console.log(`[portal] free trial started for "${email}" from ${ip}`);
      return send(res, 200, { ok: true, message: r.message });
    } catch (e) {
      console.warn(`[portal] free trial refused for "${email}": ${e.message}`);
      const exists = e.code === 'USER_EXISTS' || /already exists/i.test(e.message);
      return send(res, e.status && e.status < 500 ? (exists ? 409 : 400) : 503, { error: exists
        ? 'You already have a Licentic account. Sign in with it on the left (use "Forgot your Licentic password?" if needed). A free trial can be started once per account.'
        : e.status ? e.message : `Cannot reach Licentic right now: ${e.message}` });
    }
  }
  if (p === '/gw/api/logout' && req.method === 'POST') {
    if (s) db.prepare('DELETE FROM portal_sessions WHERE id_hash=?').run(s.id_hash);
    return send(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, 'twc_portal', '', 0) });
  }
  if (p === '/gw/api/slug' && req.method === 'GET') { // is this workspace address free? (while typing the company name)
    const q = new URL(req.url, 'http://x').searchParams; const slug = slugify(q.get('name') || q.get('slug'));
    return send(res, 200, { slug, ok: validSlug(slug) && !bySlug(slug) });
  }
  if (p === '/gw/api/find' && req.method === 'GET') { // team members: does this workspace exist?
    const slug = slugify(new URL(req.url, 'http://x').searchParams.get('slug'));
    return send(res, 200, { exists: !!bySlug(slug), slug, url: bySlug(slug) ? wsUrl(req, slug) : null });
  }
  if (!s) return send(res, 401, { error: 'Sign in with your Licentic account first.' });

  if (p === '/gw/api/workspaces' && req.method === 'POST') {
    const b = await readJson(req);
    const name = String(b.name || '').trim().slice(0, 80);
    if (name.length < 2) return send(res, 400, { error: 'Enter your company name.' });
    const slug = slugify(b.slug || name);
    if (!validSlug(slug)) return send(res, 400, { error: 'Choose another address: 3 to 30 letters, digits or dashes (some words are reserved).' });
    if (bySlug(slug)) return send(res, 409, { error: `The address "${slug}" is taken. Choose another.` });
    let licences;
    try { licences = await licencesOf(s); } catch (e) { return send(res, 503, { error: `Your licences could not be read from Licentic: ${e.message}` }); }
    const lic = licences.find((l) => l.licenseKey && sha(l.licenseKey).slice(0, 16) === b.licence && lapi.usable(l));
    if (!lic) return send(res, 400, { error: 'Choose an active licence of yours for this workspace. No licence yet? Buy the plan below, then press Check again.' });
    if (db.prepare('SELECT 1 FROM workspaces WHERE licence_key=?').get(lic.licenseKey)) return send(res, 409, { error: 'This licence already has a workspace. Open it from the list, or buy another licence for a second company.' });
    const w = { slug, name, owner_email: s.email, licence_key: lic.licenseKey, port: freePort(), secret: crypto.randomBytes(32).toString('base64url'), data_dir: path.join(WS_DIR, slug) };
    fs.mkdirSync(w.data_dir, { recursive: true });
    db.prepare('INSERT INTO workspaces (slug, name, owner_email, licence_key, port, secret, data_dir) VALUES (?,?,?,?,?,?,?)').run(w.slug, w.name, w.owner_email, w.licence_key, w.port, w.secret, w.data_dir);
    console.log(`[portal] workspace "${slug}" (${name}) made by "${s.email}" for licence ${maskKey(lic.licenseKey)}`);
    startWs(w);
    const ok = await whenReady(w);
    if (!ok) return send(res, 202, { slug, starting: true, message: 'Your workspace is being prepared. Open it again in a minute.' });
    return send(res, 200, { slug, url: wsUrl(req, slug, `#handoff=${handoff.seal(w.secret, { email: s.email, name: s.name, lt: s.token, lr: s.refresh, ws: slug })}`) });
  }
  const m = /^\/gw\/api\/workspaces\/([a-z0-9-]+)\/open$/.exec(p);
  if (m && req.method === 'POST') {
    const w = bySlug(m[1]);
    if (!w) return send(res, 404, { error: 'Workspace not found' });
    // the owner, or anyone whose Licentic account holds this workspace's licence (the workspace decides their role)
    let licences = [];
    try { licences = await licencesOf(s); } catch { /* the owner can still go in */ }
    if (w.owner_email === s.email && licences.length) moveToNewLicence(s, licences); // the trial ended and a paid plan was bought
    const allowed = w.owner_email === s.email || (w.licence_key && licences.some((l) => l.licenseKey === bySlug(w.slug).licence_key));
    if (!allowed) return send(res, 403, { error: 'This workspace belongs to another account. Team members sign in at the workspace with the email and password their admin gave them.' });
    if (!procs.get(w.slug)?.ready && !(await whenReady(w, 15000))) return send(res, 503, { error: 'This workspace is starting. Try again in a minute.' });
    return send(res, 200, { url: wsUrl(req, w.slug, `#handoff=${handoff.seal(w.secret, { email: s.email, name: s.name, lt: s.token, lr: s.refresh, ws: w.slug })}`) });
  }
  return send(res, 404, { error: 'Not found' });
}

/* ---------------------------------------------------------------- routing */
const ADDON = /^\/(tdl|bridge)(\/|$)/; // the Tally add-on and the Bridge app (never a browser page)
/** Which workspace a request is for, and the address inside it */
function route(req) {
  const u = new URL(req.url, 'http://x');
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  const m = /^\/w\/([a-z0-9-]+)(\/.*)?$/.exec(u.pathname);
  if (m) { const w = bySlug(m[1]); return w ? { w, url: (m[2] || '/') + u.search, viaPath: true } : { missing: m[1] }; }
  if (DOMAIN && host.endsWith('.' + DOMAIN)) { const w = bySlug(host.slice(0, -DOMAIN.length - 1)); return w ? { w, url: req.url } : { missing: host }; }
  const c = bySlug(cookies(req).twc_ws);
  if (c) return { w: c, url: req.url };
  const main = bySlug('main');
  if (main && (ADDON.test(u.pathname) || (u.pathname !== '/' && !u.pathname.startsWith('/portal')))) return { w: main, url: req.url };
  if (main && u.pathname === '/' && all().length === 1) return { w: main, url: req.url }; // only the earlier connector: as before
  return null;
}

function headersFor(req) {
  const h = { ...req.headers };
  const peer = req.socket.remoteAddress || '';
  h['x-forwarded-for'] = h['x-forwarded-for'] ? `${h['x-forwarded-for']}, ${peer}` : peer;
  h['x-forwarded-proto'] = h['x-forwarded-proto'] || (req.socket.encrypted ? 'https' : 'http');
  h['x-forwarded-host'] = h['x-forwarded-host'] || h.host || '';
  return h;
}
async function proxy(req, res, w, url, setCookie = null) {
  // a workspace still starting (just made, restarted, or the gateway just started): wait for it briefly
  const st = procs.get(w.slug);
  if (st && !st.ready && !stopping) await whenReady(w, 20000);
  const p = http.request({ host: '127.0.0.1', port: w.port, method: req.method, path: url, headers: headersFor(req) }, (r) => {
    const h = { ...r.headers };
    if (setCookie) h['set-cookie'] = [...[].concat(h['set-cookie'] || []), setCookie];
    res.writeHead(r.statusCode, h); r.pipe(res);
  });
  p.on('error', () => {
    if (!res.headersSent) {
      if (ADDON.test(url)) { res.writeHead(503, { 'Content-Type': 'text/plain' }); return res.end('The workspace is starting. Try again in a minute.'); }
      res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '10' });
      return res.end(page('Starting…', '<h2>Your workspace is starting</h2><p>This takes a few seconds. <a href="">Try again</a>.</p>'));
    }
    res.destroy();
  });
  req.pipe(p);
}

const SEC = {
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};
const page = (title, body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:560px;margin:80px auto;padding:0 20px;color:#1f2937">${body}</body>`;
const pub = path.join(__dirname, '..', 'public');

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    if (p === '/healthz') return send(res, 200, { ok: true, gateway: true, workspaces: all().length, running: [...procs.values()].filter((x) => x.ready).length });
    if (p.startsWith('/gw/api/')) { for (const [k, v] of Object.entries(SEC)) res.setHeader(k, v); return await gwApi(req, res, p); }
    if (p === '/portal' || p === '/portal/') {
      res.writeHead(200, { ...SEC, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(pub, 'portal.html')));
    }
    if (p === '/portal/styles.css') { res.writeHead(200, { 'Content-Type': 'text/css', 'Cache-Control': 'no-cache' }); return res.end(fs.readFileSync(path.join(pub, 'styles.css'))); }
    // a workspace typed without the /w/ (…/testing/): send it to its real address
    const alias = req.method === 'GET' && /^\/([a-z0-9-]+)(\/.*)?$/.exec(p);
    if (alias && bySlug(alias[1]) && !RESERVED.has(alias[1])) { res.writeHead(302, { Location: `/w/${alias[1]}${alias[2] || '/'}${u.search}` }); return res.end(); }
    const r = route(req);
    if (r?.missing) {
      if (ADDON.test(p.replace(/^\/w\/[^/]+/, ''))) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('This workspace does not exist. Check the connection code in the dashboard.'); }
      res.writeHead(404, { ...SEC, 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(page('Not found', '<h2>No workspace at this address</h2><p>Check the address with your admin, or <a href="/portal">open the portal</a>.</p>'));
    }
    if (!r) { res.writeHead(302, { Location: '/portal' }); return res.end(); }
    // a page opened at /w/<name>/... (portal link, reset link, Bridge pop-up, bookmark): served there, and the workspace
    // is remembered in a cookie, so the dashboard's own requests (/api, /socket.io, /app.js) reach the same workspace.
    // The address bar keeps /w/<name>/ (a reload or bookmark opens the same workspace).
    const isPage = req.method === 'GET' && /text\/html/.test(String(req.headers.accept || '')) && !ADDON.test(r.url) && !/^\/(api|socket\.io|download)\//.test(r.url);
    return proxy(req, res, r.w, r.url, r.viaPath && isPage ? cookie(req, 'twc_ws', r.w.slug, 30 * 86400) : null);
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Something went wrong.' });
    if (!e.status) console.error('[gateway]', e);
  }
});

// WebSockets: the dashboard's live updates (/socket.io/) and the Bridge (/bridge/ws), passed through as they are
server.on('upgrade', (req, socket, head) => {
  const r = route(req);
  if (!r?.w) return socket.destroy();
  const st = procs.get(r.w.slug);
  (st && !st.ready ? whenReady(r.w, 20000) : Promise.resolve()).then(() => upgradeTo(r, req, socket, head));
});
function upgradeTo(r, req, socket, head) {
  const h = headersFor(req);
  const conn = net.connect(r.w.port, '127.0.0.1', () => {
    conn.write(`${req.method} ${r.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\r\n')}\r\n\r\n`);
    if (head?.length) conn.write(head);
    socket.pipe(conn).pipe(socket);
  });
  conn.on('error', () => socket.destroy());
  socket.on('error', () => conn.destroy());
}

/* ---------------------------------------------------------------- start / stop */
let stopping = false;
function shutdown(sig) {
  if (stopping) return; stopping = true;
  console.log(`\n  ${sig}: stopping the gateway and ${procs.size} workspace(s)…`);
  server.close();
  for (const st of procs.values()) { st.stopping = true; try { st.child.kill('SIGTERM'); } catch { /* */ } }
  const t = setInterval(() => { if ([...procs.values()].every((st) => st.child.exitCode !== null || st.child.signalCode)) { clearInterval(t); try { db.close(); } catch { /* */ } process.exit(0); } }, 200);
  setTimeout(() => process.exit(0), 12000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => console.error('[gateway] background error:', e?.message || e));

server.listen(PORT, () => {
  console.log(`\n  Tally WhatsApp Connector (workspaces) → http://localhost:${PORT}/portal\n`);
  all().forEach((w, i) => setTimeout(() => { startWs(w); whenReady(w).catch(() => {}); }, i * 700));
});

module.exports = { route, slugify, validSlug };
