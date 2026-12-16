/**
 * Tally Bridge: lets a connector on an online server work with Tally on the client's own PC.
 *
 * The small "Tally WhatsApp Bridge" app (bridge/bridge.js, built into a Windows .exe) runs on the Tally PC and keeps
 * one outgoing WebSocket open to this server (/bridge/ws). Through it:
 *  - this server reads Tally (the XML requests of tally.js go to the bridge, which passes them to Tally's port 9000
 *    on that PC; the bridge only lets "Export" requests through, so nothing can change data in Tally), and
 *  - the Tally add-on keeps calling http://localhost:3500: the bridge answers there and forwards the calls to
 *    this server's /tdl routes with its device token (header X-Bridge-Token).
 *
 * A PC is added with a one-time connection code made in the dashboard (Settings > Tally connection). Once any PC
 * is paired, Tally is read only through bridges; removing every PC goes back to the Tally address in Settings.
 */
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');
const db = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS bridge_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, last_seen TEXT, last_ip TEXT, version TEXT, host TEXT
)`);

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const CODE_MINUTES = 30;
const codes = new Map(); // code -> expiry (ms)
const live = new Map(); // device id -> { ws, pending, tally, since, used, version }
const ctx = new AsyncLocalStorage();
let seq = 0;

const offlineError = () => new Error('Tally Bridge is offline: start "Tally WhatsApp Bridge" on the Tally PC (it starts with Windows) and check its internet connection.');

/* ------------------------------------------------------------------ the Bridge app offered for download */
// bridge-dist/: built with the image (scripts/build-bridge.js). A code-signed copy (TallyWhatsAppBridge.exe and its
// version.json) put in data/bridge-signed/ (or BRIDGE_SIGNED_DIR) is offered instead, unless the built one is newer.
const path = require('path'); const fs = require('fs');
const BUILT_DIR = path.join(__dirname, '..', 'bridge-dist');
const SIGNED_DIR = process.env.BRIDGE_SIGNED_DIR ? path.resolve(process.env.BRIDGE_SIGNED_DIR) : path.join(__dirname, '..', 'data', 'bridge-signed');
const verOf = (dir) => { try { return String(JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).version || ''); } catch { return ''; } };
const sourceVersion = () => { try { return (fs.readFileSync(path.join(__dirname, '..', 'bridge', 'bridge.js'), 'utf8').match(/const VERSION = '([\d.]+)'/) || [])[1] || ''; } catch { return ''; } };
const olderThan = (a, b) => { const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0); } return false; };
/** { file, version, signed } of the Bridge to offer, or null when none is built */
function bridgeApp() {
  const built = fs.existsSync(path.join(BUILT_DIR, 'TallyWhatsAppBridge.exe')) ? { file: path.join(BUILT_DIR, 'TallyWhatsAppBridge.exe'), version: verOf(BUILT_DIR) || sourceVersion(), signed: false } : null;
  const sv = verOf(SIGNED_DIR); const sf = path.join(SIGNED_DIR, 'TallyWhatsAppBridge.exe');
  if (sv && fs.existsSync(sf) && !(built && built.version && olderThan(sv, built.version))) return { file: sf, version: sv, signed: true };
  return built;
}
/** Version of the Bridge app this server offers for download */
function latestVersion() {
  const a = bridgeApp(); return a?.version || sourceVersion();
}

/* ------------------------------------------------------------------ pairing */
function newCode() {
  const now = Date.now();
  for (const [c, exp] of codes) if (exp < now) codes.delete(c);
  let code = '';
  for (let i = 0; i < 8; i++) code += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  codes.set(code, now + CODE_MINUTES * 60000);
  return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: new Date(now + CODE_MINUTES * 60000).toISOString() };
}

/** a code made here that is still unused and not expired (the dashboard's download puts it inside the Bridge app) */
function codeValid(code) {
  const exp = codes.get(String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
  return !!exp && exp > Date.now();
}

const tries = new Map(); // ip -> [timestamps]: slows down guessing codes
function pair({ code, name, version, host } = {}, ip = '') {
  const now = Date.now();
  const t = (tries.get(ip) || []).filter((x) => now - x < 10 * 60000);
  if (t.length >= 20) throw new Error('Too many attempts. Wait 10 minutes and try again.');
  t.push(now); tries.set(ip, t);
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const exp = codes.get(c);
  if (!exp || exp < now) throw new Error('This connection code is wrong or has expired. Make a new one in the dashboard: Settings > Tally connection > Add a Tally PC.');
  codes.delete(c);
  const token = crypto.randomBytes(32).toString('base64url');
  const nm = String(name || host || 'Tally PC').trim().slice(0, 60) || 'Tally PC';
  const id = db.prepare('INSERT INTO bridge_devices (name, token_hash, version, host, last_ip) VALUES (?,?,?,?,?)')
    .run(nm, sha(token), String(version || '').slice(0, 20), String(host || '').slice(0, 60), ip).lastInsertRowid;
  return { id: Number(id), token, name: nm };
}

const deviceByToken = (token) => (token ? db.prepare('SELECT * FROM bridge_devices WHERE token_hash=?').get(sha(token)) || null : null);
const paired = () => !!db.prepare('SELECT 1 FROM bridge_devices LIMIT 1').get();

function list() {
  return db.prepare('SELECT id, name, created_at, last_seen, last_ip, version, host FROM bridge_devices ORDER BY id').all().map((d) => {
    const c = live.get(d.id);
    return { ...d, online: !!c, since: c ? new Date(c.since).toISOString() : null, tally: c?.tally || null, version: c?.version || d.version };
  });
}

function remove(id) {
  id = Number(id);
  const c = live.get(id);
  db.prepare('DELETE FROM bridge_devices WHERE id=?').run(id);
  if (c) { try { c.ws.close(4001, 'removed'); } catch { /* */ } }
}

function rename(id, name) {
  const nm = String(name || '').trim().slice(0, 60);
  if (!nm) throw new Error('Enter a name.');
  db.prepare('UPDATE bridge_devices SET name=? WHERE id=?').run(nm, Number(id));
}

/* ------------------------------------------------------------------ Tally through a bridge */
/** Run fn with Tally requests going to this device first (the PC whose Tally made the add-on call) */
const run = (deviceId, fn) => ctx.run({ device: deviceId || null }, fn);

function pick() {
  const want = ctx.getStore()?.device;
  if (want && live.has(want)) return live.get(want);
  let best = null;
  for (const c of live.values()) if (!best || Math.max(c.used, c.since) > Math.max(best.used, best.since)) best = c;
  return best;
}

/** One XML request to Tally through a bridge; resolves with Tally's reply text */
function tally(xml) {
  const c = pick();
  if (!c) return Promise.reject(offlineError());
  c.used = Date.now();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { c.pending.delete(id); const e = new Error('Tally did not answer through the Tally Bridge in time'); e.name = 'AbortError'; reject(e); }, 25000);
    c.pending.set(id, { resolve, reject, timer });
    try { c.ws.send(JSON.stringify({ t: 'tally', id, xml })); } catch (e) { clearTimeout(timer); c.pending.delete(id); reject(offlineError()); }
  });
}

/** Short status for the dashboard and ping() */
function summary() {
  const devs = list();
  const on = devs.filter((d) => d.online);
  return { paired: devs.length > 0, online: on.length, names: on.map((d) => d.name) };
}

/* ------------------------------------------------------------------ WebSocket endpoint */
function attach(server) {
  const { WebSocketServer } = require('ws');
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    let p = '';
    try { p = new URL(req.url, 'http://x').pathname; } catch { /* */ }
    if (p !== '/bridge/ws') return; // socket.io handles its own path
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req));
  });
  // heartbeat: drop bridges that stopped answering (sleeping PC, lost network)
  setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.alive === false) { ws.terminate(); continue; }
      ws.alive = false;
      try { ws.ping(); } catch { /* */ }
    }
  }, 25000).unref();
}

function onConnection(ws, req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  let dev = null;
  const helloTimer = setTimeout(() => { if (!dev) ws.close(4000, 'no hello'); }, 10000);
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (!dev) {
      if (m.t !== 'hello') return;
      const d = deviceByToken(m.token);
      if (!d) { ws.close(4001, 'unknown device'); return; }
      clearTimeout(helloTimer);
      dev = d;
      const old = live.get(d.id);
      if (old && old.ws !== ws) { try { old.ws.close(4002, 'replaced'); } catch { /* */ } }
      live.set(d.id, { ws, pending: new Map(), tally: null, since: Date.now(), used: 0, version: String(m.version || '') });
      db.prepare("UPDATE bridge_devices SET last_seen=datetime('now'), last_ip=?, version=?, host=? WHERE id=?")
        .run(ip, String(m.version || '').slice(0, 20), String(m.host || '').slice(0, 60), d.id);
      const biz = require('./settings').get('business')?.name || '';
      // heartbeat: Bridge 1.2+ pings and reconnects when the answers stop; latest: the Bridge this server offers
      ws.send(JSON.stringify({ t: 'welcome', id: d.id, name: d.name, business: biz, heartbeat: true, latest: latestVersion() }));
      console.log(`Tally Bridge connected: ${d.name} (${ip})`);
      return;
    }
    const c = live.get(dev.id);
    if (!c || c.ws !== ws) return;
    if (m.t === 'ping') { try { ws.send('{"t":"pong"}'); } catch { /* closing */ } return; }
    if (m.t === 'res') {
      const p = c.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer); c.pending.delete(m.id);
      if (m.ok) p.resolve(String(m.text ?? ''));
      else { const e = new Error(m.error || 'Tally Bridge could not reach Tally'); if (m.code) e.cause = { code: m.code }; p.reject(e); }
    } else if (m.t === 'status') {
      c.tally = { ok: !!m.tally?.ok, msg: String(m.tally?.msg || '').slice(0, 200), at: new Date().toISOString() };
      db.prepare("UPDATE bridge_devices SET last_seen=datetime('now') WHERE id=?").run(dev.id);
    }
  });
  ws.on('close', () => {
    clearTimeout(helloTimer);
    if (!dev) return;
    const c = live.get(dev.id);
    if (!c || c.ws !== ws) return;
    live.delete(dev.id);
    for (const p of c.pending.values()) { clearTimeout(p.timer); p.reject(offlineError()); }
    try { db.prepare("UPDATE bridge_devices SET last_seen=datetime('now') WHERE id=?").run(dev.id); } catch { /* removed */ }
    console.log(`Tally Bridge disconnected: ${dev.name}`);
  });
  ws.on('error', () => { /* close follows */ });
}

module.exports = { latestVersion, bridgeApp, attach, newCode, codeValid, pair, deviceByToken, paired, list, remove, rename, run, tally, summary, CODE_MINUTES };
