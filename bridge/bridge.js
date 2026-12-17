/**
 * Tally WhatsApp Bridge: connects Tally on this PC to a Tally WhatsApp Connector running online.
 *
 * Built into one Windows program (TallyWhatsAppBridge.exe, see scripts/build-bridge.js): no Node.js to install.
 * It uses only Node's own modules, so it also runs as `node bridge/bridge.js` for testing.
 *
 *  - Keeps one outgoing secure connection (WebSocket) to the connector. The connector sends Tally XML requests
 *    through it; this app passes them to Tally's XML port on this PC (default http://127.0.0.1:9000) and returns
 *    the answer. Only "Export" (read) requests are let through: nothing can change data in Tally.
 *  - Answers the Tally add-on at http://localhost:3500 (the add-on's default, so F12 needs no change): /tdl calls
 *    are forwarded to the connector with this PC's device token; other pages open on the connector's website.
 *  - http://localhost:3500/bridge is this app's own page: connection code, status, remove.
 *  - After connecting it copies itself to %LOCALAPPDATA%\TallyWhatsAppBridge and starts with Windows.
 *  - Shared servers (Tally on cloud / Remote Desktop, many Windows logins on one server): "localhost" is the same
 *    for every login, but each login has its own Tally and its own Bridge (paired with its own code). Each Bridge
 *    then listens on a private port and lists itself in %ProgramData%\TallyWhatsAppBridge\sessions; whichever Bridge
 *    holds port 3500 looks up which Windows login every call comes from (netstat + tasklist) and passes it to that
 *    login's Bridge, or refuses it. Each Bridge reads only the Tally running in its own login.
 *  - Downloaded from the dashboard, the program carries a one-time connection code at its end (added by the
 *    connector): it connects by itself, with nothing to paste.
 *  - Sets up Tally by itself (one PC, not a shared server): finds TallyPrime, saves the add-on and adds it to tally.ini,
 *    and turns on Tally's XML port there. tally.ini is changed only while Tally is closed (Tally reads it when it
 *    starts), with a copy of the original kept; Windows asks for permission when Tally is in Program Files.
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const VERSION = '1.5.0'; // raise with every change: a newer .exe takes over from the running one
const PORT = Number(process.env.BRIDGE_PORT || 3500);
// shared server (many Windows logins): see the top of this file. BRIDGE_SHARED=1/0 forces it; BRIDGE_TEST=1 lets tests
// say which "login" a call comes from (x-test-session header), as one PC has only one login to test with
const SHARED_ENV = process.env.BRIDGE_SHARED || '';
const TEST = process.env.BRIDGE_TEST === '1';
const REG = process.env.BRIDGE_REG || path.join(process.env.ProgramData || 'C:\\ProgramData', 'TallyWhatsAppBridge', 'sessions');
const ME = `${process.env.USERDOMAIN || os.hostname()}\\${os.userInfo().username}`;
const REG_FILE = path.join(REG, ME.replace(/[^\w.-]+/g, '_') + '.json');
let shared = false; let mySession = null; let ownPort = PORT; let routerSrv = null;
const HOME = process.env.BRIDGE_HOME || path.join(process.env.LOCALAPPDATA || os.homedir(), 'TallyWhatsAppBridge');
const EXE = 'TallyWhatsAppBridge.exe';
const CFG = path.join(HOME, 'bridge.json');
const LOG = path.join(HOME, 'bridge.log');
const PDF = path.join(HOME, 'tally-pdf');
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_NAME = 'TallyWhatsAppBridge';
const BACKGROUND = process.argv.includes('--background');
const WIN = process.platform === 'win32';
let isSea = false;
try { isSea = require('node:sea').isSea(); } catch { /* not built as one program */ }
const autostart = isSea && WIN && !process.env.BRIDGE_NO_AUTOSTART;

fs.mkdirSync(PDF, { recursive: true });

/* ------------------------------------------------------------------ log + settings */
function log(...a) {
  const line = `${new Date().toISOString()} ${a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}\n`;
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 2 * 1024 * 1024) fs.renameSync(LOG, LOG + '.old');
    fs.appendFileSync(LOG, line);
  } catch { /* */ }
  if (!isSea) process.stdout.write(line);
}
let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { /* first run */ }
cfg.tally = cfg.tally || 'http://127.0.0.1:9000';
cfg.name = cfg.name || os.hostname();
const saveCfg = () => fs.writeFileSync(CFG, JSON.stringify(cfg, null, 2));

/** An address on the connector. The server address can carry a path (a workspace: https://host/w/<name>), kept on every call */
const at = (p) => { const s = new URL(cfg.server); return new URL(s.pathname.replace(/\/+$/, '') + p, s.origin); };
const state = { server: cfg.token ? 'connecting' : 'not set up', serverMsg: '', business: '', tally: { ok: false, msg: 'Checking…' }, since: null };

/* ------------------------------------------------------------------ helpers */
function openBrowser(url) {
  if (BACKGROUND && !process.env.BRIDGE_FORCE_OPEN) return;
  try {
    if (WIN) spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch (e) { log('Could not open the browser:', e); }
}
function messageBox(text) {
  log(text);
  if (!WIN || !isSea) return;
  const t = text.replace(/'/g, "''");
  try {
    spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', `Add-Type -AssemblyName PresentationFramework; [void][System.Windows.MessageBox]::Show('${t}', 'Tally WhatsApp Bridge')`],
      { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* */ }
}
const run = (cmd, args) => new Promise((resolve) => execFile(cmd, args, { windowsHide: true }, (err, out) => resolve(err ? null : String(out))));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const newer = (a, b) => { const x = String(a).split('.').map(Number); const y = String(b || '0').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };

/* ------------------------------------------------------------------ shared server: which Windows login is it? */
const portOf = (a) => Number(String(a).split(':').pop());
const LISTEN = /^(0\.0\.0\.0:0|\[::\]:0)$/; // the "foreign address" of a listening port (the state word is translated)
async function netstat() {
  const out = `${(await run('netstat', ['-ano', '-p', 'TCP'])) || ''}\n${(await run('netstat', ['-ano', '-p', 'TCPv6'])) || ''}`;
  return out.split(/\r?\n/).map((l) => l.trim().split(/\s+/)).filter((t) => /^TCP/i.test(t[0]) && t.length >= 4)
    .map((t) => ({ local: t[1], foreign: t[2], pid: Number(t[t.length - 1]) }));
}
const sessCache = new Map();
/** Windows session number (one per login) of a process; null when it cannot be read */
async function sessionOf(pid) {
  if (TEST && pid === process.pid && process.env.BRIDGE_SESSION) return Number(process.env.BRIDGE_SESSION);
  const c = sessCache.get(pid);
  if (c && Date.now() - c.at < 300000) return c.s;
  const out = await run('tasklist', ['/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh']);
  const f = [...String(out || '').matchAll(/"([^"]*)"/g)].map((m) => m[1]); // "image","pid","session name","session#","memory"
  const s = f.length >= 4 && Number(f[1]) === pid && /^\d+$/.test(f[3]) ? Number(f[3]) : null;
  if (s !== null) sessCache.set(pid, { s, at: Date.now() });
  return s;
}
/** the login of the program that made this local connection (Tally, a browser, another Bridge) */
async function callerSession(req) {
  if (TEST && req.headers['x-test-session']) return Number(req.headers['x-test-session']);
  const rp = req.socket.remotePort; const lp = req.socket.localPort;
  const c = (await netstat()).find((x) => portOf(x.local) === rp && portOf(x.foreign) === lp && /^(127\.0\.0\.1|\[::1\]):/.test(x.local));
  return c ? sessionOf(c.pid) : null;
}
// every Bridge on a shared server lists itself (login, session, private port) so the one on port 3500 can find it
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function register() {
  try { fs.mkdirSync(REG, { recursive: true }); fs.writeFileSync(REG_FILE, JSON.stringify({ user: ME, session: mySession, port: ownPort, pid: process.pid, version: VERSION, at: Date.now() })); } catch (e) { log('Could not list this Bridge for the shared server:', e); }
}
function unregister() { try { if (JSON.parse(fs.readFileSync(REG_FILE, 'utf8')).pid === process.pid) fs.rmSync(REG_FILE, { force: true }); } catch { /* */ } }
function bridges() {
  const out = [];
  try {
    for (const f of fs.readdirSync(REG)) {
      try { const d = JSON.parse(fs.readFileSync(path.join(REG, f), 'utf8')); if (d.pid && d.port && Date.now() - d.at < 180000 && alive(d.pid)) out.push(d); } catch { /* */ }
    }
  } catch { /* none yet */ }
  return out;
}
const bridgeFor = (session, notPid) => bridges().filter((b) => b.session === session && b.pid !== notPid).sort((a, b) => b.at - a.at)[0];
async function detectShared() {
  if (SHARED_ENV === '1') return true;
  if (SHARED_ENV === '0' || !WIN) return false;
  const out = (await run('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion'])) || '';
  if (/InstallationType\s+REG_SZ\s+Server/i.test(out) || /ProductName\s+REG_SZ\s+.*(multi-session|Virtual Desktops)/i.test(out)) return true;
  return bridges().some((b) => b.user !== ME); // another login on this PC already runs a Bridge
}

/* ------------------------------------------------------------------ install (copy + start with Windows) */
async function install() {
  if (!autostart) { log('Start with Windows: skipped (not the built program, or BRIDGE_NO_AUTOSTART)'); return; }
  const target = path.join(HOME, EXE);
  if (path.resolve(process.execPath).toLowerCase() !== path.resolve(target).toLowerCase()) {
    for (let i = 0; i < 10; i++) {
      try { fs.copyFileSync(process.execPath, target); break; } catch (e) { if (i === 9) { log('Could not copy the program:', e); return; } await sleep(500); }
    }
  }
  const ok = await run('reg', ['add', RUN_KEY, '/v', RUN_NAME, '/t', 'REG_SZ', '/d', `"${target}" --background`, '/f']);
  log(ok === null ? 'Could not set start with Windows' : `Starts with Windows: ${target}`);
}
let removing = false;
async function uninstall() {
  removing = true;
  clearTimeout(retryTimer);
  if (ws) { try { ws.onclose = null; ws.close(); } catch { /* */ } ws = null; }
  if (WIN) await run('reg', ['delete', RUN_KEY, '/v', RUN_NAME, '/f']);
  if (cfg.token && cfg.server) {
    try { await fetch(at('/bridge/unpair'), { method: 'POST', headers: { 'x-bridge-token': cfg.token }, signal: AbortSignal.timeout(8000) }); } catch { /* offline: the admin removes it in the dashboard */ }
  }
  await unsetupTally();
  log('Removed from this PC');
  unregister();
  try { fs.rmSync(CFG, { force: true }); } catch { /* */ }
  if (WIN && isSea) {
    // the program cannot delete itself while it runs: a hidden helper removes the folder a few seconds later
    spawn('cmd', ['/c', `ping -n 4 127.0.0.1 >nul & rmdir /s /q "${path.resolve(HOME)}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
  }
  setTimeout(() => process.exit(0), 500);
}

/* ------------------------------------------------------------------ Tally on this PC */
// Tally handles one thing at a time: never check on it while it is busy with an add-on call or a read
let busy = 0; let lastUse = 0;
/** Shared server: is the Tally at cfg.tally running in this Bridge's own Windows login? (never read another login's Tally) */
async function tallyMine() {
  if (!shared) return { ok: true };
  if (tallyMine.c && Date.now() - tallyMine.c.at < 60000) return tallyMine.c.r;
  const other = { ok: false, msg: `The Tally at ${cfg.tally} belongs to another Windows login on this server, so it is not read. Give your Tally its own port (Tally: F1 Help > Settings > Connectivity > Client/Server: Both, port e.g. 9001): this Bridge finds it by itself.` };
  let r = { ok: true };
  if (TEST) { if (Number(process.env.BRIDGE_TEST_TALLY_SESSION || mySession) !== mySession) r = other; }
  else {
    let u = null; try { u = new URL(cfg.tally); } catch { /* */ }
    // Tally on another PC (not this server's logins) or nothing listening (the usual "not running" message follows)
    if (u && /^(127\.0\.0\.1|localhost|\[::1\])$/i.test(u.hostname)) {
      const port = Number(u.port || 80);
      const l = (await netstat()).find((x) => portOf(x.local) === port && LISTEN.test(x.foreign));
      if (l) { const s = await sessionOf(l.pid); if (s !== mySession) r = s === null ? { ok: false, msg: 'Could not check whose Tally answers at ' + cfg.tally + ', so it is not read.' } : other; }
    }
  }
  tallyMine.c = { at: Date.now(), r };
  return r;
}
/** Shared server: find the port of the Tally running in this login (each login's Tally needs its own port) */
async function findMyTally() {
  if (!shared || TEST || cfg.tallySet) return;
  const out = await run('tasklist', ['/fi', `SESSION eq ${mySession}`, '/fi', 'IMAGENAME eq tally.exe', '/fo', 'csv', '/nh']);
  const pids = [...String(out || '').matchAll(/^"[^"]*","(\d+)"/gm)].map((m) => Number(m[1]));
  if (!pids.length) return;
  const l = (await netstat()).find((x) => pids.includes(x.pid) && LISTEN.test(x.foreign));
  if (!l) return;
  const url = `http://127.0.0.1:${portOf(l.local)}`;
  if (url !== cfg.tally) { cfg.tally = url; saveCfg(); tallyMine.c = null; log(`Found this login's Tally at ${url}`); }
}
async function tallyRequest(xml) {
  if (!/<TALLYREQUEST>\s*Export\s*<\/TALLYREQUEST>/i.test(xml)) throw Object.assign(new Error('Only reading from Tally is allowed through the Tally Bridge.'), { code: 'BRIDGE_READ_ONLY' });
  const mine = await tallyMine();
  if (!mine.ok) throw Object.assign(new Error(mine.msg), { code: 'BRIDGE_OTHER_LOGIN' });
  busy++;
  try {
    const res = await fetch(cfg.tally, { method: 'POST', headers: { 'Content-Type': 'text/xml' }, body: xml, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`Tally responded ${res.status}`);
    const text = await res.text();
    lastUse = Date.now();
    if (!state.tally.ok) { state.tally = { ok: true, msg: 'Tally is running' }; sendWs({ t: 'status', tally: state.tally }); }
    return text;
  } finally { busy--; }
}
async function checkTally() {
  // a recent read already shows Tally answers; and a check while Tally is busy could disturb it
  if (busy > 0 || Date.now() - lastUse < 90000) return;
  let t;
  try { await findMyTally(); } catch { /* */ }
  const mine = await tallyMine().catch(() => ({ ok: true }));
  if (!mine.ok) t = { ok: false, msg: mine.msg };
  else try {
    const res = await fetch(cfg.tally, { signal: AbortSignal.timeout(5000) });
    const txt = await res.text();
    t = /running/i.test(txt) ? { ok: true, msg: 'Tally is running' } : { ok: false, msg: 'Something else answers at ' + cfg.tally };
  } catch (e) {
    const code = e.cause?.code || e.name;
    t = { ok: false, msg: code === 'ECONNREFUSED' ? "Tally is not running, or its XML port is off (Tally: F1 Help > Settings > Connectivity > Client/Server: Both, port 9000)" : code === 'TimeoutError' ? 'Tally did not answer (busy or a window is open in Tally)' : e.message };
  }
  const changed = t.ok !== state.tally.ok || t.msg !== state.tally.msg;
  state.tally = t;
  if (changed || !checkTally.sent || Date.now() - checkTally.sent > 60000) sendWs({ t: 'status', tally: t }) && (checkTally.sent = Date.now());
}

/* ------------------------------------------------------------------ connection to the connector */
let ws = null; let backoff = 1000; let retryTimer = null;
// A connection attempt can hang for ever (PC woke from sleep, Wi-Fi changed during the handshake), and a connection can
// die without a close (half-open after sleep). So: a time limit to connect, and a heartbeat once connected.
const CONNECT_MS = Number(process.env.BRIDGE_CONNECT_MS || 20000); const PING_MS = Number(process.env.BRIDGE_PING_MS || 25000); const SILENT_MS = Number(process.env.BRIDGE_SILENT_MS || 70000); // env: tests only
let connectTimer = null; let lastHeard = 0; let heartbeat = false;
function sendWs(m) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(m)); return true; } return false; }
/** give up on this socket (no close event will come in time) and try again */
function abandon(why) {
  clearTimeout(connectTimer);
  const s = ws; ws = null;
  if (s) { s.onopen = s.onmessage = s.onclose = s.onerror = null; try { s.close(); } catch { /* */ } }
  if (removing) return;
  log(why);
  state.server = 'offline'; state.serverMsg = why;
  retry();
}
setInterval(() => {
  if (ws && ws.readyState === 1 && heartbeat) {
    if (Date.now() - lastHeard > SILENT_MS) return abandon(`No answer from ${new URL(cfg.server).host} for ${Math.round(SILENT_MS / 1000)} s: connecting again`);
    sendWs({ t: 'ping' });
  }
}, PING_MS).unref();
function connect() {
  clearTimeout(retryTimer); clearTimeout(connectTimer);
  if (!cfg.token || !cfg.server) { state.server = 'not set up'; return; }
  if (ws) { const s = ws; ws = null; s.onopen = s.onmessage = s.onclose = s.onerror = null; try { s.close(); } catch { /* */ } }
  heartbeat = false;
  const u = at('/bridge/ws');
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  state.server = 'connecting';
  let sock;
  try { sock = new WebSocket(u); } catch (e) { state.serverMsg = e.message; retry(); return; }
  ws = sock;
  connectTimer = setTimeout(() => { if (ws === sock && state.server !== 'online') abandon(`Could not connect to ${u.host} within ${CONNECT_MS / 1000} s: trying again`); }, CONNECT_MS);
  sock.onopen = () => sock.send(JSON.stringify({ t: 'hello', token: cfg.token, name: cfg.name, version: VERSION, host: os.hostname() }));
  sock.onmessage = async (ev) => {
    let m;
    try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(await ev.data.arrayBuffer()).toString()); } catch { return; }
    if (ws !== sock) return;
    lastHeard = Date.now();
    if (m.t === 'pong') return;
    if (m.t === 'welcome') {
      clearTimeout(connectTimer);
      heartbeat = !!m.heartbeat; // connectors before 1.2 do not answer pings
      state.latest = m.latest || ''; // newest Bridge the connector offers
      state.server = 'online'; state.serverMsg = ''; state.business = m.business || ''; state.since = new Date().toISOString(); backoff = 1000;
      if (m.name && m.name !== cfg.name) { cfg.name = m.name; saveCfg(); }
      log(`Connected to ${cfg.server}`);
      checkTally.sent = 0; checkTally();
      if (cfg.tdlAuto && !shared) saveAddon().then((ch) => {
        if (ch) log('Tally add-on updated (Tally uses it from its next start)');
        if (needsSwitch()) setupTally('update').catch((e) => log('Tally add-on not switched:', e));
      }).catch((e) => log('Tally add-on not updated:', e));
    } else if (m.t === 'tally') {
      try { sendWs({ t: 'res', id: m.id, ok: true, text: await tallyRequest(String(m.xml || '')) }); } catch (e) {
        sendWs({ t: 'res', id: m.id, ok: false, error: e.name === 'TimeoutError' ? 'Tally did not answer in time' : e.message, code: e.code || e.cause?.code || '' });
      }
    }
  };
  sock.onerror = () => { /* close follows */ };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null; clearTimeout(connectTimer);
    if (removing) return;
    log(`Connection to ${u.host} closed (${ev.code}${ev.reason ? ' ' + ev.reason : ''})`);
    if (ev.code === 4001) {
      log('This PC was removed in the dashboard');
      state.server = 'removed'; state.serverMsg = 'This PC was removed in the dashboard. Enter a new connection code.';
      delete cfg.token; saveCfg();
      return;
    }
    if (ev.code === 4002) { state.server = 'offline'; state.serverMsg = 'Another copy of the Bridge connected with this PC\'s code.'; }
    else { state.server = 'offline'; state.serverMsg = state.since ? 'Connection lost, retrying…' : `Cannot reach ${cfg.server}: check the internet connection.`; }
    retry();
  };
}
function retry() { clearTimeout(retryTimer); retryTimer = setTimeout(connect, backoff); backoff = Math.min(backoff * 2, 30000); }

async function setup(code, name, tally) {
  let s = String(code || '').trim().replace(/\s+/g, '');
  if (!s) throw new Error('Paste the connection code from the dashboard.');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u;
  try { u = new URL(s); } catch { throw new Error('The connection code looks like  tallywhatsapp.example.com/ABCD-2345'); }
  const parts = u.pathname.split('/').filter(Boolean);
  const pairCode = parts.pop();
  if (!pairCode) throw new Error('The connection code looks like  tallywhatsapp.example.com/ABCD-2345');
  const server = u.origin + (parts.length ? '/' + parts.join('/') : '');
  let r;
  try {
    r = await fetch(new URL((parts.length ? '/' + parts.join('/') : '') + '/bridge/pair', u.origin), { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: pairCode, name: String(name || '').trim() || os.hostname(), version: VERSION, host: os.hostname() }), signal: AbortSignal.timeout(15000) });
  } catch (e) { throw new Error(`Cannot reach ${u.host}: check the address and the internet connection.`); }
  let d = {};
  try { d = await r.json(); } catch { /* */ }
  if (!r.ok || !d.token) throw new Error(d.error || `${u.host} did not accept the code (is it the WhatsApp Connector's address?).`);
  if (cfg.token && cfg.server) { try { await fetch(at('/bridge/unpair'), { method: 'POST', headers: { 'x-bridge-token': cfg.token }, signal: AbortSignal.timeout(5000) }); } catch { /* */ } }
  Object.assign(cfg, { server, token: d.token, deviceId: d.id, name: d.name });
  if (tally && String(tally).trim() !== cfg.tally) { cfg.tally = String(tally).trim(); cfg.tallySet = true; tallyMine.c = null; }
  saveCfg();
  log(`Paired with ${server} as "${d.name}"`);
  connect();
  await install();
  setupTally('connected').catch((e) => { state.setup = { status: 'failed', msg: e.message + ' ' + MANUAL }; log('Tally set-up:', e); });
  return { ok: true };
}

/* ------------------------------------------------------------------ PDFs Tally exported (Tally's own print) */
async function uploadPdf(f) {
  const p = /[\\/]/.test(f) ? path.resolve(f) : path.join(PDF, f);
  try {
    if (!p.toLowerCase().endsWith('.pdf') || !fs.existsSync(p)) return '';
    const st = fs.statSync(p);
    const inOurs = p.toLowerCase().startsWith(path.resolve(PDF).toLowerCase() + path.sep);
    if (!st.isFile() || st.size > 25 * 1024 * 1024 || (!inOurs && Date.now() - st.mtimeMs > 5 * 60000)) return '';
    const r = await fetch(at('/tdl/upload?name=' + encodeURIComponent(path.basename(p))), {
      method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-bridge-token': cfg.token }, body: fs.readFileSync(p), signal: AbortSignal.timeout(60000) });
    const d = await r.json();
    return r.ok ? d.file || '' : '';
  } catch (e) { log('PDF upload failed:', e); return ''; }
}
function tidyPdfs() {
  try { for (const f of fs.readdirSync(PDF)) { const p = path.join(PDF, f); if (Date.now() - fs.statSync(p).mtimeMs > 2 * 86400000) fs.rmSync(p, { force: true }); } } catch { /* */ }
}

/* ------------------------------------------------------------------ connection code inside the program */
// The dashboard's download carries a one-time code at the very end of the file (after the program itself, which
// Windows ignores): <<TWB-PAIR>>{"server":"https://host/w/name","code":"ABCD-2345"}<<END>>
function embeddedCode(file = process.env.BRIDGE_EXE || (isSea ? process.execPath : '')) {
  if (!file) return null;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size; const n = Math.min(4096, size); const b = Buffer.alloc(n);
      fs.readSync(fd, b, 0, n, size - n);
      const m = b.toString('latin1').match(/<<TWB-PAIR>>(\{[^<>]{1,1000}\})<<END>>\s*$/);
      if (!m) return null;
      const d = JSON.parse(m[1]);
      return /^https?:\/\//i.test(d.server || '') && /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(d.code || '') ? { server: String(d.server).replace(/\/+$/, ''), code: String(d.code) } : null;
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}
/** not connected yet and this program came with a code: connect with it (once; a used or expired code asks for a new one) */
async function autoPair() {
  const e = embeddedCode();
  if (!e || cfg.token || cfg.triedCode === e.code) return false;
  cfg.triedCode = e.code; saveCfg();
  try { await setup(`${e.server}/${e.code}`, cfg.name); log('Connected with the code inside the download'); return true; } catch (err) {
    state.serverMsg = `The connection code inside this download could not be used (${err.message}). Download the Bridge again from the dashboard, or paste a new code below.`;
    state.server = 'not set up';
    log('Code inside the download not accepted:', err);
    return false;
  }
}

/* ------------------------------------------------------------------ set up Tally (add-on + XML port) */
const TDL_NAME = 'WhatsAppConnector.tdl';
const TCP_NAME = 'WhatsAppConnector.tcp';
// %ProgramData%: a plain path (no user name with special letters) that stays when the Bridge is updated
const TDL_DIR = process.env.BRIDGE_TDL_DIR || path.join(process.env.ProgramData || 'C:\\ProgramData', 'TallyWhatsAppBridge');
const TDL_FILE = path.join(TDL_DIR, TDL_NAME); // the add-on's source: Bridges up to 1.4, or a connector without the .tcp
const TCP_FILE = path.join(TDL_DIR, TCP_NAME); // the add-on compiled by Tally Developer (1.5+)
const OUR_FILES = [TDL_FILE, TCP_FILE];
// the add-on tally.ini loads: the .tcp, unless the connector has only the .tdl (saveAddon decides)
let ADDON_FILE = TCP_FILE;
// every compiled Tally file starts with these bytes
const isTcp = (b) => b.length > 1024 && b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'SDB';
state.setup = { status: 'idle', msg: '' };

/**
 * tally.ini with the add-on and the XML port turned on. Only adds or changes those lines; everything else is kept
 * byte for byte. Returns { text, changes: [what changed], port }.
 */
function patchIni(text, tdlFile, isOurs = sameAddon) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const changes = [];
  const find = (key) => lines.findIndex((l) => new RegExp(`^\\s*${key}\\s*=`, 'i').test(l));
  const val = (i) => lines[i].slice(lines[i].indexOf('=') + 1).trim();
  const head = Math.max(0, lines.findIndex((l) => /^\s*\[TALLY\]\s*$/i.test(l))) + (lines.some((l) => /^\s*\[TALLY\]\s*$/i.test(l)) ? 1 : 0);
  // the add-on
  let ut = find('User TDL');
  if (ut < 0) { lines.splice(head, 0, 'User TDL=Yes'); ut = head; changes.push('User TDL=Yes added'); }
  else if (!/^yes$/i.test(val(ut))) { lines[ut] = 'User TDL=Yes'; changes.push('User TDL set to Yes'); }
  const tdls = lines.map((l, i) => (/^\s*TDL\s*=/i.test(l) ? i : -1)).filter((i) => i >= 0);
  const ours = tdls.find((i) => isOurs(val(i)));
  let tdlAt = ours === undefined ? null : val(ours);
  // our own add-on file, but the other kind (the .tdl of Bridge 1.4 and the .tcp now): load the one given now.
  // A file the user loaded by hand somewhere else is left as it is.
  if (ours !== undefined && path.win32.resolve(tdlAt).toLowerCase() !== path.win32.resolve(tdlFile).toLowerCase()
    && OUR_FILES.some((f) => path.win32.resolve(f).toLowerCase() === path.win32.resolve(tdlAt).toLowerCase())) {
    lines[ours] = `TDL=${tdlFile}`; changes.push(`add-on switched to ${path.win32.basename(tdlFile)} (was ${path.win32.basename(tdlAt)})`); tdlAt = tdlFile;
  }
  if (ours === undefined) {
    const at = tdls.length ? tdls[tdls.length - 1] + 1 : ut + 1;
    lines.splice(at, 0, `TDL=${tdlFile}`); tdlAt = tdlFile; changes.push(`add-on added (${tdlFile})`);
  }
  // Tally's XML port (Client/Server: Both, or Server; port 9000 unless one is set)
  const cs = find('Client Server');
  if (cs < 0) { lines.push('Client Server=Both'); changes.push('XML port turned on (Client Server=Both)'); }
  else if (!/^(both|server)$/i.test(val(cs))) { lines[cs] = 'Client Server=Both'; changes.push('XML port turned on (Client Server=Both)'); }
  let sp = find('ServerPort');
  if (sp < 0 || !/^\d+$/.test(val(sp))) {
    if (sp < 0) { lines.splice(find('Client Server') + 1, 0, 'ServerPort=9000'); sp = find('ServerPort'); } else lines[sp] = 'ServerPort=9000';
    changes.push('port 9000');
  }
  let out = lines.join(eol);
  if (!out.endsWith(eol)) out += eol; // the last added line must end
  if (!changes.length) out = text;
  return { text: out, changes, port: Number(val(sp)), tdl: tdlAt };
}
/** is this TDL line the WhatsApp add-on (ours, or one loaded by hand under any name)? Never load it twice. */
function sameAddon(p) {
  const base = path.win32.basename(p).toLowerCase();
  if (base === TDL_NAME.toLowerCase() || base === TCP_NAME.toLowerCase()) return true;
  try { return /\[Function:\s*WACSendVoucher\]/.test(fs.readFileSync(p, 'latin1')); } catch { return false; }
}
/** remove our add-on line again (Remove from this PC); other lines are kept */
function unpatchIni(text, tdlFile) {
  const eol = /\r\n/.test(text) ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const keep = lines.filter((l) => !(/^\s*TDL\s*=/i.test(l) && l.slice(l.indexOf('=') + 1).trim().toLowerCase() === tdlFile.toLowerCase()));
  return keep.length === lines.length ? text : keep.join(eol);
}
/** write tally.ini, keeping a copy of the original the first time */
function writeIni(ini, text) {
  const bak = ini + '.before-whatsapp';
  if (!fs.existsSync(bak)) fs.copyFileSync(ini, bak);
  fs.writeFileSync(ini, text, 'latin1');
}

/** TallyPrime folders on this PC (the running one first): [{ dir, ini, running }] */
async function tallyInstalls() {
  const dirs = new Map();
  const add = (d, running = false) => {
    if (!d) return;
    const dir = path.resolve(String(d).trim().replace(/^"|"$/g, '').replace(/\\tally\.exe$/i, ''));
    const ini = path.join(dir, 'tally.ini');
    if (!fs.existsSync(ini)) return;
    const k = dir.toLowerCase();
    const was = dirs.get(k);
    dirs.set(k, { dir, ini, running: running || !!was?.running });
  };
  if (process.env.BRIDGE_TALLY_DIRS !== undefined) { // tests
    for (const d of process.env.BRIDGE_TALLY_DIRS.split(';').filter(Boolean)) add(d, fs.existsSync(path.join(d, 'RUNNING')));
    return [...dirs.values()];
  }
  if (!WIN) return [];
  const ps = "$ErrorActionPreference='SilentlyContinue'; Get-Process tally | % { if ($_.Path) { 'R|' + $_.Path } }; " +
    "foreach ($k in 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*') { " +
    "Get-ItemProperty $k | ? { $_.DisplayName -like '*TallyPrime*' } | % { 'I|' + $_.InstallLocation; 'I|' + ($_.DisplayIcon -replace ',\\d+$','') } }";
  const out = (await run('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps])) || '';
  for (const l of out.split(/\r?\n/)) {
    const m = l.match(/^([RI])\|(.+)$/);
    if (m) add(/\.exe$/i.test(m[2]) ? path.dirname(m[2]) : m[2], m[1] === 'R');
  }
  for (const drive of ['C', 'D', 'E', 'F']) {
    for (const p of ['TallyPrime', 'Program Files\\TallyPrime', 'Program Files (x86)\\TallyPrime', 'Tally\\TallyPrime']) add(`${drive}:\\${p}`);
  }
  return [...dirs.values()].sort((a, b) => b.running - a.running);
}
async function tallyRunning(installs) {
  if (process.env.BRIDGE_TALLY_DIRS !== undefined) return installs.some((x) => fs.existsSync(path.join(x.dir, 'RUNNING')));
  const out = (await run('tasklist', ['/fi', 'IMAGENAME eq tally.exe', '/fo', 'csv', '/nh'])) || '';
  return /"tally\.exe"/i.test(out);
}
const MANUAL = 'Set it up by hand in Tally: F1 Help > Settings > Connectivity > Client/Server configuration: Both, port 9000; and F1 Help > TDLs & AddOns > F4 Manage Local TDLs: load the add-on from the dashboard (Settings > Tally connection > Download & install add-on).';
/** save the add-on file from the connector (it calls localhost:3500, which this Bridge answers): the compiled .tcp,
 *  or the .tdl from a connector that has no .tcp. Sets ADDON_FILE; returns true when the file changed. */
async function saveAddon() {
  const get = (u) => fetch(at(u), { headers: { 'x-bridge-token': cfg.token || '' }, signal: AbortSignal.timeout(30000) });
  let r = await get('/download/tcp?bridge=1');
  let file = TCP_FILE, body;
  if (r.ok) {
    body = Buffer.from(await r.arrayBuffer());
    if (!isTcp(body)) throw new Error('the add-on file from the connector looks wrong');
  } else if (r.status === 404) { // a connector without the compiled add-on: the .tdl, as before
    r = await get('/download/tdl?bridge=1');
    if (!r.ok) throw new Error(`the connector did not give the add-on (${r.status})`);
    body = Buffer.from(await r.text(), 'latin1');
    if (!/\[Function:\s*WACSendVoucher\]/.test(body.toString('latin1'))) throw new Error('the add-on file from the connector looks wrong');
    file = TDL_FILE;
  } else throw new Error(`the connector did not give the add-on (${r.status})`);
  fs.mkdirSync(TDL_DIR, { recursive: true });
  let old = null; try { old = fs.readFileSync(file); } catch { /* first time */ }
  const changed = !old || !old.equals(body);
  if (changed) fs.writeFileSync(file, body);
  ADDON_FILE = file;
  return changed;
}
/** tally.ini files this Bridge set up that still load the other add-on file (Bridge 1.4's .tdl): switch them */
function needsSwitch() {
  return (cfg.tallyIni || []).some((ini) => { try { return patchIni(fs.readFileSync(ini, 'latin1'), ADDON_FILE).changes.length > 0; } catch { return false; } });
}
/** edit tally.ini files Windows does not let this program write (Program Files): one permission prompt for all */
async function patchElevated(inis) {
  if (!WIN) throw new Error('not allowed to change ' + inis.join(', '));
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const args = [...(isSea ? [] : [path.resolve(process.argv[1])]), '--patch-ini', ADDON_FILE, ...inis];
  const ps = `try { $p = Start-Process -FilePath ${q(process.execPath)} -ArgumentList @(${args.map((a) => q(`"${a}"`)).join(',')}) -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode } catch { exit 5 }`;
  const ok = await new Promise((resolve) => execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, (err) => resolve(!err || err.code)));
  if (ok === 5) throw new Error('Windows permission was not given');
  if (ok !== true) throw new Error('the change with Windows permission did not work');
}
let setupWatch = null;
/** set up Tally on this PC: add-on and XML port. Waits while Tally is open (it reads tally.ini when it starts). */
async function setupTally(why = 'button') {
  clearInterval(setupWatch); setupWatch = null;
  if (shared) { state.setup = { status: 'manual', msg: 'On a shared server Tally is set up by hand (its settings are shared by every login). ' + MANUAL }; return state.setup; }
  if (!cfg.token) { state.setup = { status: 'idle', msg: '' }; return state.setup; }
  state.setup = { status: 'working', msg: 'Setting up Tally…' };
  const installs = await tallyInstalls();
  if (!installs.length) { state.setup = { status: 'failed', msg: 'TallyPrime was not found on this PC. ' + MANUAL }; log('Tally set-up: TallyPrime not found'); return state.setup; }
  try { await saveAddon(); } catch (e) { state.setup = { status: 'failed', msg: `Could not get the Tally add-on: ${e.message}. Check the internet connection and click Set up Tally again.` }; log('Tally set-up:', e); return state.setup; }
  const todo = installs.map((x) => ({ ...x, p: patchIni(fs.readFileSync(x.ini, 'latin1'), ADDON_FILE) }));
  const port = todo[0].p.port;
  if (port && !cfg.tallySet && cfg.tally !== `http://127.0.0.1:${port}`) { cfg.tally = `http://127.0.0.1:${port}`; saveCfg(); }
  if (!todo.some((x) => x.p.changes.length)) {
    cfg.tdlAuto = todo.some((x) => x.p.tdl && x.p.tdl.toLowerCase() === ADDON_FILE.toLowerCase()); cfg.tallyIni = installs.map((x) => x.ini); saveCfg();
    state.setup = { status: 'done', msg: `Tally is set up (${installs.map((x) => x.dir).join(', ')}): the WhatsApp add-on is loaded and its XML port is on (${port}).` };
    return state.setup;
  }
  if (await tallyRunning(installs)) {
    state.setup = why === 'update'
      ? { status: 'waiting', msg: 'A new Tally add-on is ready. Nothing to do: it is switched on by itself the next time Tally is closed.' }
      : { status: 'waiting', msg: 'Close Tally: the set-up finishes by itself as soon as Tally is closed. Then open Tally again.' };
    log(`Tally set-up (${why}): waiting for Tally to close`);
    setupWatch = setInterval(async () => {
      if (await tallyRunning(installs)) return;
      clearInterval(setupWatch); setupWatch = null;
      await applySetup(todo).catch((e) => { state.setup = { status: 'failed', msg: e.message + ' ' + MANUAL }; });
    }, 1500);
    return state.setup;
  }
  return applySetup(todo);
}
async function applySetup(todo) {
  const denied = [];
  for (const x of todo.filter((t) => t.p.changes.length)) {
    const now = patchIni(fs.readFileSync(x.ini, 'latin1'), ADDON_FILE); // read again: Tally may have written it on closing
    if (!now.changes.length) continue;
    try { writeIni(x.ini, now.text); log(`Tally set-up: ${x.ini}: ${now.changes.join(', ')}`); } catch (e) {
      if (['EPERM', 'EACCES'].includes(e.code)) denied.push(x.ini); else throw e;
    }
  }
  if (denied.length) {
    log(`Tally set-up: asking Windows for permission to change ${denied.join(', ')}`);
    try { await patchElevated(denied); } catch (e) {
      state.setup = { status: 'failed', msg: `Tally's settings file could not be changed (${e.message}). Click Set up Tally again and answer Yes when Windows asks. ` + MANUAL };
      log('Tally set-up:', e); return state.setup;
    }
  }
  // check what is in the files now
  const left = todo.filter((x) => patchIni(fs.readFileSync(x.ini, 'latin1'), ADDON_FILE).changes.length);
  if (left.length) { state.setup = { status: 'failed', msg: `Could not finish the set-up of ${left.map((x) => x.ini).join(', ')}. ` + MANUAL }; return state.setup; }
  cfg.tdlAuto = true; cfg.tallyIni = todo.map((x) => x.ini); saveCfg();
  state.setup = { status: 'done', msg: 'Tally is set up: the WhatsApp add-on and the XML port are on. Open Tally (close and open it again if it was open): Gateway of Tally shows WhatsApp.' };
  return state.setup;
}
/** Remove from this PC: take our add-on line out of tally.ini (without asking Windows; Tally must be closed) */
async function unsetupTally() {
  for (const ini of cfg.tallyIni || []) {
    try { const t = fs.readFileSync(ini, 'latin1'); const u = OUR_FILES.reduce((s, f) => unpatchIni(s, f), t); if (u !== t) { fs.writeFileSync(ini, u, 'latin1'); log(`Add-on removed from ${ini}`); } } catch (e) { log(`Add-on left in ${ini} (${e.code || e.message}): remove it in Tally, F1 Help > TDLs & AddOns`); }
  }
}
/** run with Windows permission by patchElevated: change the given tally.ini files and stop (no Bridge is started) */
function patchMode() {
  const i = process.argv.indexOf('--patch-ini');
  const [tdl, ...inis] = process.argv.slice(i + 1);
  let code = 0;
  for (const ini of inis) {
    try { const now = patchIni(fs.readFileSync(ini, 'latin1'), tdl); if (now.changes.length) writeIni(ini, now.text); } catch { code = 1; }
  }
  process.exit(code);
}

/* ------------------------------------------------------------------ local web server (Tally add-on + own page) */
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function tdlFail(res, msg) {
  res.writeHead(200, { 'Content-Type': 'application/xml' });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><RESULT><STATUS>ERROR</STATUS><MESSAGE>${xmlEsc(msg)}</MESSAGE></RESULT></ENVELOPE>`);
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const readBody = (req, max = 64 * 1024) => new Promise((resolve, reject) => {
  let n = 0; const chunks = [];
  req.on('data', (c) => { n += c.length; if (n > max) { reject(new Error('Too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks).toString()));
  req.on('error', reject);
});
// port 3500, and on a shared server also this Bridge's private port (calls passed on by the Bridge on 3500 keep Host: localhost:3500)
const localHosts = () => [...new Set([PORT, ownPort])].flatMap((p) => [`localhost:${p}`, `127.0.0.1:${p}`, `[::1]:${p}`]);

async function proxyTdl(req, res, u) {
  if (!cfg.token || !cfg.server) return tdlFail(res, `Tally WhatsApp Bridge is not connected yet: open http://localhost:${PORT}/bridge on this PC and paste the connection code from the dashboard.`);
  busy++;
  try { return await forwardTdl(res, u); } finally { busy--; lastUse = Date.now(); }
}
async function forwardTdl(res, u) {
  const q = u.searchParams;
  if (q.get('file')) { const f = await uploadPdf(q.get('file')); if (f) q.set('file', f); else q.delete('file'); }
  const target = at(u.pathname + (q.toString() ? '?' + q.toString() : ''));
  let r;
  try {
    r = await fetch(target, { method: 'GET', headers: { 'x-bridge-token': cfg.token, 'x-bridge-pdfdir': encodeURIComponent(PDF + path.sep) }, signal: AbortSignal.timeout(120000), redirect: 'manual' });
  } catch (e) {
    return tdlFail(res, `Cannot reach the WhatsApp Connector (${new URL(cfg.server).host}): check this PC's internet connection.`);
  }
  const h = { 'Content-Type': r.headers.get('content-type') || 'text/plain' };
  if (r.headers.get('content-disposition')) h['Content-Disposition'] = r.headers.get('content-disposition');
  if (r.status >= 300 && r.status < 400 && r.headers.get('location')) h.Location = (r.headers.get('location').startsWith('/') ? at(r.headers.get('location')) : new URL(r.headers.get('location'), cfg.server)).href;
  res.writeHead(r.status, h);
  res.end(Buffer.from(await r.arrayBuffer()));
}

async function localApi(req, res, u) {
  if (u.pathname === '/bridge/api/state' && req.method === 'GET') {
    return json(res, 200, { version: VERSION, serverUrl: cfg.server || '', name: cfg.name, tallyUrl: cfg.tally, paired: !!cfg.token, ...state, installed: autostart, home: HOME, shared, session: mySession, user: ME });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  // only this app's own page (or a new copy of this app) may change it: no other website
  const origin = req.headers.origin;
  if (origin && !localHosts().map((h) => 'http://' + h).includes(origin)) return json(res, 403, { error: 'Forbidden' });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return json(res, 415, { error: 'JSON only' });
  let body = {};
  try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return json(res, 400, { error: 'Bad request' }); }
  try {
    if (u.pathname === '/bridge/api/setup') return json(res, 200, await setup(body.code, body.name, body.tally));
    if (u.pathname === '/bridge/api/tally') {
      const t = String(body.tally || '').trim();
      if (!/^https?:\/\/[^/]+/i.test(t)) throw new Error('Enter Tally\'s address, e.g. http://127.0.0.1:9000');
      cfg.tally = t; cfg.tallySet = true; tallyMine.c = null; saveCfg(); checkTally(); return json(res, 200, { ok: true });
    }
    if (u.pathname === '/bridge/api/setup-tally') return json(res, 200, await setupTally('button'));
    if (u.pathname === '/bridge/api/uninstall') { json(res, 200, { ok: true }); return uninstall(); }
    if (u.pathname === '/bridge/api/handover' && req.headers['x-bridge-local'] === '1') {
      // a newer copy of this program was started: let it take over
      json(res, 200, { ok: true });
      log('A newer version takes over');
      setTimeout(() => process.exit(0), 300);
      return;
    }
  } catch (e) { return json(res, 400, { error: e.message }); }
  return json(res, 404, { error: 'Not found' });
}

async function handle(req, res) {
  // reject other host names (DNS rebinding) and pages of other websites
  if (!localHosts().includes(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); return res.end('Forbidden'); }
  let u;
  try { u = new URL(req.url, `http://localhost:${PORT}`); } catch { res.writeHead(400); return res.end(); }
  try {
    if (u.pathname === '/bridge/ping') return json(res, 200, { bridge: true, version: VERSION, router: !!routerSrv, session: mySession, paired: !!cfg.token });
    if (u.pathname.startsWith('/bridge/api/')) return await localApi(req, res, u);
    if (u.pathname === '/bridge' || u.pathname === '/bridge/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(PAGE); }
    if (u.pathname.startsWith('/tdl/')) {
      const site = String(req.headers['sec-fetch-site'] || '');
      if (site === 'cross-site' || site === 'same-site') { res.writeHead(403); return res.end('Forbidden'); }
      return await proxyTdl(req, res, u);
    }
    // the dashboard and Tally's pop-up pages (/tally/send, /tally/chat, ...) are on the connector's website
    res.writeHead(302, { Location: cfg.server ? at(u.pathname + u.search).href : '/bridge' });
    res.end();
  } catch (e) {
    log('Request failed:', u.pathname, e);
    if (!res.headersSent) { if (u.pathname.startsWith('/tdl/')) tdlFail(res, e.message); else { res.writeHead(500); res.end(e.message); } }
  }
}

const listen = (srv, port = PORT) => new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(port, '127.0.0.1', () => { srv.removeListener('error', reject); resolve(); }); });
// Tally may call "localhost" as IPv6 (::1): answer there too (only on this PC, never on the network)
function listenV6(fn = handle) {
  const srv6 = http.createServer(fn);
  srv6.on('error', (e) => log(`IPv6 localhost not used (${e.code || e.message})`));
  srv6.listen(PORT, '::1');
}

/* ------------------------------------------------------------------ shared server: port 3500 for every login */
const NOT_RUNNING = 'Not sent: Tally WhatsApp Bridge is not running in your Windows login on this server. Each login runs its own Bridge: start TallyWhatsAppBridge.exe in your login and connect it with a code from the dashboard (Settings > Tally connection > Add a Tally PC).';
function notHere(req, res, msg) {
  if (String(req.url).startsWith('/tdl/')) return tdlFail(res, msg);
  res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><meta charset="utf-8"><title>Tally WhatsApp Bridge</title><body style="font:15px/1.5 Segoe UI,sans-serif;max-width:640px;margin:40px auto;padding:0 16px"><h2>Tally WhatsApp Bridge</h2><p>${xmlEsc(msg)}</p></body>`);
}
/** the Bridge on port 3500: every call goes to the Bridge of the Windows login it came from, never to another login's */
async function routeHandle(req, res) {
  if (!localHosts().includes(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); return res.end('Forbidden'); }
  if (String(req.url).split('?')[0] === '/bridge/ping') return json(res, 200, { bridge: true, version: VERSION, router: true, session: mySession });
  let s = null;
  try { s = await callerSession(req); } catch { /* */ }
  if (s === null) return notHere(req, res, 'Not sent: Tally WhatsApp Bridge could not tell which Windows login this came from, so it was not passed on.');
  if (s === mySession) return handle(req, res);
  const b = bridgeFor(s);
  if (!b) return notHere(req, res, NOT_RUNNING);
  const p = http.request({ host: '127.0.0.1', port: b.port, method: req.method, path: req.url, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  p.on('error', (e) => { if (!res.headersSent) notHere(req, res, `Not sent: the Tally WhatsApp Bridge of your login did not answer (${e.code || e.message}). Start it again.`); else res.end(); });
  req.pipe(p);
}
/** take port 3500 when it is free (the login that held it may have signed out); an older Bridge there must step aside */
async function takeRouter() {
  if (routerSrv) return;
  const srv = http.createServer(routeHandle);
  try { await listen(srv); routerSrv = srv; listenV6(routeHandle); log(`Answering localhost:${PORT} for every Windows login on this server`); return; } catch (e) {
    if (e.code !== 'EADDRINUSE') { log(`Port ${PORT}:`, e); return; }
  }
  let other = null;
  try { other = await (await fetch(`http://127.0.0.1:${PORT}/bridge/ping`, { signal: AbortSignal.timeout(3000) })).json(); } catch { /* not ours */ }
  if (other?.bridge && !other.router) {
    // an older Bridge answers every login with its own connection: not safe on a shared server
    log(`An older Bridge (${other.version}) answers localhost:${PORT} for every login: asking it to stop`);
    try { await fetch(`http://127.0.0.1:${PORT}/bridge/api/handover`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bridge-local': '1' }, body: '{}', signal: AbortSignal.timeout(3000) }); } catch { /* */ }
  } else if (!other?.bridge && !takeRouter.warned) {
    takeRouter.warned = true;
    messageBox(`Port ${PORT} on this server is used by another program, so Tally cannot reach the Bridge. Close that program; the Bridge takes the port by itself.`);
  }
}
async function mainShared() {
  shared = true;
  mySession = await sessionOf(process.pid);
  if (mySession === null) { messageBox('Tally WhatsApp Bridge could not read the number of this Windows login, so it cannot run on this shared server.'); process.exit(1); }
  // a Bridge already runs in this login: show it (or replace it with this newer version)
  const dup = bridgeFor(mySession, process.pid);
  if (dup) {
    if (!(isSea && newer(VERSION, dup.version))) { openBrowser(`http://localhost:${PORT}/bridge`); process.exit(0); }
    try { await fetch(`http://127.0.0.1:${dup.port}/bridge/api/handover`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bridge-local': '1' }, body: '{}', signal: AbortSignal.timeout(3000) }); } catch { /* */ }
    for (let i = 0; i < 20 && alive(dup.pid); i++) await sleep(500);
    log(`Updated from ${dup.version} to ${VERSION}`);
    if (cfg.token) await install();
  }
  const own = http.createServer(handle);
  await listen(own, 0);
  ownPort = own.address().port;
  register();
  setInterval(register, 60000);
  process.on('exit', unregister);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => process.exit(0));
  await takeRouter();
  setInterval(takeRouter, 10000);
  log(`Tally WhatsApp Bridge ${VERSION} (shared server, login ${ME}, session ${mySession}, private port ${ownPort}; Tally: ${cfg.tally})`);
  tidyPdfs(); setInterval(tidyPdfs, 6 * 3600000).unref();
  setInterval(checkTally, 60000);
  checkTally();
  if (cfg.token) connect();
  else await autoPair();
  if (!cfg.token || !BACKGROUND) openBrowser(`http://localhost:${PORT}/bridge`);
}

/* ------------------------------------------------------------------ start */
async function main() {
  process.on('uncaughtException', (e) => log('Unexpected error (the Bridge keeps running):', e));
  process.on('unhandledRejection', (e) => log('Background error (the Bridge keeps running):', e));
  if (await detectShared()) return mainShared();
  const srv = http.createServer(handle);
  try { await listen(srv); } catch (e) {
    if (e.code !== 'EADDRINUSE') { messageBox(`Tally WhatsApp Bridge could not start: ${e.message}`); process.exit(1); }
    let other = null;
    try { other = await (await fetch(`http://127.0.0.1:${PORT}/bridge/ping`, { signal: AbortSignal.timeout(3000) })).json(); } catch { /* not ours */ }
    // port 3500 is answered for several logins (shared server): run as this login's own Bridge
    if (other?.router && other.session !== (await sessionOf(process.pid))) return mainShared();
    if (!other?.bridge) {
      messageBox(`Port ${PORT} on this PC is used by another program (for example the WhatsApp Connector installed with Node.js). Close it, then start Tally WhatsApp Bridge again.`);
      process.exit(1);
    }
    if (!(isSea && newer(VERSION, other.version))) {
      // the running Bridge is not connected yet: give it the code inside this download
      const e = embeddedCode();
      if (e && other.paired === false) {
        try { await fetch(`http://127.0.0.1:${PORT}/bridge/api/setup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: `${e.server}/${e.code}` }), signal: AbortSignal.timeout(20000) }); } catch { /* the page asks for the code */ }
      }
      openBrowser(`http://localhost:${PORT}/bridge`); process.exit(0);
    }
    // a newer version: ask the running one to stop, then take its place
    try { await fetch(`http://127.0.0.1:${PORT}/bridge/api/handover`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bridge-local': '1' }, body: '{}' }); } catch { /* */ }
    let ok = false;
    for (let i = 0; i < 20 && !ok; i++) { await sleep(500); try { await listen(srv); ok = true; } catch { /* still closing */ } }
    if (!ok) { messageBox('Tally WhatsApp Bridge could not replace the running version. Restart the PC and try again.'); process.exit(1); }
    log(`Updated from ${other.version} to ${VERSION}`);
    if (cfg.token) await install();
  }
  listenV6();
  log(`Tally WhatsApp Bridge ${VERSION} on http://localhost:${PORT} (Tally: ${cfg.tally})`);
  tidyPdfs(); setInterval(tidyPdfs, 6 * 3600000).unref();
  setInterval(checkTally, 60000);
  checkTally();
  if (cfg.token) connect();
  else await autoPair();
  if (!cfg.token || !BACKGROUND) openBrowser(`http://localhost:${PORT}/bridge`);
}

/* ------------------------------------------------------------------ this app's page */
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tally WhatsApp Bridge</title><style>
*{box-sizing:border-box}body{margin:0;font:15px/1.5 "Segoe UI",system-ui,sans-serif;background:#f3f6f4;color:#1d2b24}
.wrap{max-width:640px;margin:32px auto;padding:0 16px}h1{font-size:22px;margin:0 0 4px}.mut{color:#5f6f67}
.card{background:#fff;border-radius:12px;padding:20px;margin:16px 0;box-shadow:0 1px 3px rgba(0,0,0,.08)}
label{display:block;font-weight:600;margin:14px 0 4px}input{width:100%;padding:10px 12px;border:1px solid #cfd8d3;border-radius:8px;font:inherit}
button{padding:10px 16px;border:0;border-radius:8px;background:#1f9d55;color:#fff;font:inherit;font-weight:600;cursor:pointer;margin:14px 8px 0 0}
button.sec{background:#fff;color:#1d2b24;border:1px solid #cfd8d3}button.red{background:#fff;color:#c53030;border:1px solid #f1c0c0}
.row{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-top:1px solid #edf1ef}.row:first-child{border-top:0}
.dot{width:10px;height:10px;border-radius:50%;margin-top:7px;flex:none;background:#c53030}.dot.ok{background:#1f9d55}.dot.wait{background:#d69e2e}
.err{color:#c53030;margin-top:10px}.hint{font-size:13px;color:#5f6f67}code{background:#edf1ef;padding:1px 6px;border-radius:4px}
details{margin-top:10px}summary{cursor:pointer;color:#5f6f67}
</style></head><body><div class="wrap"><h1>Tally WhatsApp Bridge</h1><div class="mut">Connects Tally on this PC to your WhatsApp Connector online. <span id="ver"></span></div><div id="app"></div></div>
<script>
const $ = (s) => document.querySelector(s);
const newer = ${newer.toString()};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function post(p, body) { const r = await fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Failed'); return d; }
let st = null, editing = false;
function setupForm(msg) {
  editing = true;
  $('#app').innerHTML = '<div class="card">' + (msg ? '<div class="err" style="margin:0 0 8px">' + esc(msg) + '</div>' : '') +
    '<b>Connect this PC</b><div class="hint" style="margin-top:6px">The Bridge downloaded from the dashboard (<b>Settings &gt; Tally connection &gt; Download the Bridge app</b>) connects by itself. Or paste a code: in the dashboard, <b>Settings &gt; Tally connection &gt; Add a Tally PC</b>, copy the connection code and paste it here.</div>' +
    '<label>Connection code</label><input id="code" placeholder="tallywhatsapp.example.com/ABCD-2345" autofocus>' +
    '<label>Name of this PC</label><input id="name" value="' + esc(st?.name || '') + '">' +
    '<details><summary>Advanced: Tally address</summary><label>Tally XML address on this PC</label><input id="tally" value="' + esc(st?.tallyUrl || 'http://127.0.0.1:9000') + '"><div class="hint">Change only if Tally uses another port, or runs on another PC of this office.</div></details>' +
    '<div id="err" class="err"></div><button id="go">Connect</button>' + (st?.paired ? '<button class="sec" id="cancel">Cancel</button>' : '') + '</div>';
  $('#go').onclick = async () => { $('#go').disabled = true; $('#err').textContent = ''; try { await post('/bridge/api/setup', { code: $('#code').value, name: $('#name').value, tally: $('#tally').value }); editing = false; load(); } catch (e) { $('#err').textContent = e.message; $('#go').disabled = false; } };
  if ($('#cancel')) $('#cancel').onclick = () => { editing = false; load(); };
}
function setupRow() {
  const x = st.setup || { status: 'idle' };
  const dot = x.status === 'done' ? 'ok' : ['failed', 'manual'].includes(x.status) ? '' : 'wait';
  const text = x.msg || 'Adds the WhatsApp buttons to Tally and turns on its XML port.';
  const btn = ['working', 'waiting', 'manual'].includes(x.status) ? '' : '<button class="sec" id="st" style="margin-top:8px">' + (x.status === 'done' ? 'Check again' : 'Set up Tally') + '</button>';
  return '<div class="row"><span class="dot ' + dot + '"></span><div><b>Tally set-up</b><div class="hint">' + esc(text) + '</div>' + btn + '</div></div>';
}
function view() {
  const host = (() => { try { return new URL(st.serverUrl).host; } catch { return ''; } })();
  const s1 = st.server === 'online' ? ['ok', 'Connected to <b>' + esc(host) + '</b>' + (st.business ? ' (' + esc(st.business) + ')' : '')] : st.server === 'connecting' ? ['wait', 'Connecting to <b>' + esc(host) + '</b>…'] : ['', esc(st.serverMsg || 'Not connected')];
  const s2 = st.tally.ok ? ['ok', 'Tally is running on this PC'] : ['', esc(st.tally.msg)];
  $('#app').innerHTML = '<div class="card"><div class="row"><span class="dot ' + s1[0] + '"></span><div><b>WhatsApp Connector</b><div class="hint">' + s1[1] + '</div></div></div>' +
    '<div class="row"><span class="dot ' + s2[0] + '"></span><div><b>Tally</b><div class="hint">' + s2[1] + ' <span class="mut">(' + esc(st.tallyUrl) + ')</span></div></div></div>' +
    setupRow() +
    (st.latest && newer(st.latest, st.version) ? '<div class="row"><span class="dot wait"></span><div><b>Update available</b><div class="hint">Version ' + esc(st.latest) + ' of this app is available. Download it from the dashboard (<b>Settings &gt; Tally connection &gt; Download the Bridge app</b>) and open it: it replaces this one and keeps the connection.</div></div></div>' : '') +
    (st.shared ? '<div class="row"><span class="dot ok"></span><div><b>Shared server</b><div class="hint">This Bridge works only for your Windows login (<code>' + esc(st.user) + '</code>, session ' + esc(st.session) + ') and reads only the Tally open in your login. Everyone else who uses Tally on this server runs their own Bridge in their own login.</div></div></div>' : '') +
    '<div class="row"><span class="dot ' + (st.installed ? 'ok' : 'wait') + '"></span><div><b>' + esc(st.name) + '</b><div class="hint">' + (st.installed ? 'Starts with Windows. You can close this page.' : 'Test copy: does not start with Windows.') + '</div></div></div>' +
    '<button id="dash">Open the dashboard</button><button class="sec" id="re">Change connection</button><button class="red" id="rm">Remove from this PC</button></div>';
  $('#dash').onclick = () => window.open(st.serverUrl, '_blank');
  if ($('#st')) $('#st').onclick = async () => { $('#st').disabled = true; try { await post('/bridge/api/setup-tally'); } catch (e) { alert(e.message); } load(); };
  $('#re').onclick = () => setupForm();
  $('#rm').onclick = async () => { if (!confirm('Remove Tally WhatsApp Bridge from this PC? Tally stops working with WhatsApp here until it is connected again.')) return; await post('/bridge/api/uninstall'); $('#app').innerHTML = '<div class="card">Removed. You can close this page.</div>'; clearInterval(timer); };
}
async function load() {
  try { st = await (await fetch('/bridge/api/state')).json(); } catch { $('#app').innerHTML = '<div class="card err">The Bridge is not running.</div>'; return; }
  $('#ver').textContent = 'Version ' + st.version;
  if (editing) return;
  if (!st.paired) return setupForm(st.serverMsg || '');
  view();
}
const timer = setInterval(load, 3000); load();
</script></body></html>`;

if (process.argv.includes('--patch-ini')) patchMode(); else main();
