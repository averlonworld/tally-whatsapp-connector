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
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');

const VERSION = '1.0.0'; // raise with every change: a newer .exe takes over from the running one
const PORT = Number(process.env.BRIDGE_PORT || 3500);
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
    try { await fetch(new URL('/bridge/unpair', cfg.server), { method: 'POST', headers: { 'x-bridge-token': cfg.token }, signal: AbortSignal.timeout(8000) }); } catch { /* offline: the admin removes it in the dashboard */ }
  }
  log('Removed from this PC');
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
async function tallyRequest(xml) {
  if (!/<TALLYREQUEST>\s*Export\s*<\/TALLYREQUEST>/i.test(xml)) throw Object.assign(new Error('Only reading from Tally is allowed through the Tally Bridge.'), { code: 'BRIDGE_READ_ONLY' });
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
  try {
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
function sendWs(m) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(m)); return true; } return false; }
function connect() {
  clearTimeout(retryTimer);
  if (!cfg.token || !cfg.server) { state.server = 'not set up'; return; }
  if (ws) { try { ws.onclose = null; ws.close(); } catch { /* */ } ws = null; }
  const u = new URL('/bridge/ws', cfg.server);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  state.server = 'connecting';
  let sock;
  try { sock = new WebSocket(u); } catch (e) { state.serverMsg = e.message; retry(); return; }
  ws = sock;
  sock.onopen = () => sock.send(JSON.stringify({ t: 'hello', token: cfg.token, name: cfg.name, version: VERSION, host: os.hostname() }));
  sock.onmessage = async (ev) => {
    let m;
    try { m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(await ev.data.arrayBuffer()).toString()); } catch { return; }
    if (m.t === 'welcome') {
      state.server = 'online'; state.serverMsg = ''; state.business = m.business || ''; state.since = new Date().toISOString(); backoff = 1000;
      if (m.name && m.name !== cfg.name) { cfg.name = m.name; saveCfg(); }
      log(`Connected to ${cfg.server}`);
      checkTally.sent = 0; checkTally();
    } else if (m.t === 'tally') {
      try { sendWs({ t: 'res', id: m.id, ok: true, text: await tallyRequest(String(m.xml || '')) }); } catch (e) {
        sendWs({ t: 'res', id: m.id, ok: false, error: e.name === 'TimeoutError' ? 'Tally did not answer in time' : e.message, code: e.code || e.cause?.code || '' });
      }
    }
  };
  sock.onerror = () => { /* close follows */ };
  sock.onclose = (ev) => {
    if (ws !== sock) return;
    ws = null;
    if (removing) return;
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
  if (cfg.token && cfg.server) { try { await fetch(new URL('/bridge/unpair', cfg.server), { method: 'POST', headers: { 'x-bridge-token': cfg.token }, signal: AbortSignal.timeout(5000) }); } catch { /* */ } }
  Object.assign(cfg, { server, token: d.token, deviceId: d.id, name: d.name });
  if (tally) cfg.tally = String(tally).trim();
  saveCfg();
  log(`Paired with ${server} as "${d.name}"`);
  connect();
  await install();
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
    const r = await fetch(new URL('/tdl/upload?name=' + encodeURIComponent(path.basename(p)), cfg.server), {
      method: 'POST', headers: { 'Content-Type': 'application/pdf', 'x-bridge-token': cfg.token }, body: fs.readFileSync(p), signal: AbortSignal.timeout(60000) });
    const d = await r.json();
    return r.ok ? d.file || '' : '';
  } catch (e) { log('PDF upload failed:', e); return ''; }
}
function tidyPdfs() {
  try { for (const f of fs.readdirSync(PDF)) { const p = path.join(PDF, f); if (Date.now() - fs.statSync(p).mtimeMs > 2 * 86400000) fs.rmSync(p, { force: true }); } } catch { /* */ }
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
const LOCAL_HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`, `[::1]:${PORT}`];

async function proxyTdl(req, res, u) {
  if (!cfg.token || !cfg.server) return tdlFail(res, `Tally WhatsApp Bridge is not connected yet: open http://localhost:${PORT}/bridge on this PC and paste the connection code from the dashboard.`);
  busy++;
  try { return await forwardTdl(res, u); } finally { busy--; lastUse = Date.now(); }
}
async function forwardTdl(res, u) {
  const q = u.searchParams;
  if (q.get('file')) { const f = await uploadPdf(q.get('file')); if (f) q.set('file', f); else q.delete('file'); }
  const target = new URL(u.pathname + (q.toString() ? '?' + q.toString() : ''), cfg.server);
  let r;
  try {
    r = await fetch(target, { method: 'GET', headers: { 'x-bridge-token': cfg.token, 'x-bridge-pdfdir': encodeURIComponent(PDF + path.sep) }, signal: AbortSignal.timeout(120000), redirect: 'manual' });
  } catch (e) {
    return tdlFail(res, `Cannot reach the WhatsApp Connector (${new URL(cfg.server).host}): check this PC's internet connection.`);
  }
  const h = { 'Content-Type': r.headers.get('content-type') || 'text/plain' };
  if (r.headers.get('content-disposition')) h['Content-Disposition'] = r.headers.get('content-disposition');
  if (r.status >= 300 && r.status < 400 && r.headers.get('location')) h.Location = new URL(r.headers.get('location'), cfg.server).href;
  res.writeHead(r.status, h);
  res.end(Buffer.from(await r.arrayBuffer()));
}

async function localApi(req, res, u) {
  if (u.pathname === '/bridge/api/state' && req.method === 'GET') {
    return json(res, 200, { version: VERSION, serverUrl: cfg.server || '', name: cfg.name, tallyUrl: cfg.tally, paired: !!cfg.token, ...state, installed: autostart, home: HOME });
  }
  if (req.method !== 'POST') return json(res, 405, { error: 'Method not allowed' });
  // only this app's own page (or a new copy of this app) may change it: no other website
  const origin = req.headers.origin;
  if (origin && !LOCAL_HOSTS.map((h) => 'http://' + h).includes(origin)) return json(res, 403, { error: 'Forbidden' });
  if (!String(req.headers['content-type'] || '').includes('application/json')) return json(res, 415, { error: 'JSON only' });
  let body = {};
  try { body = JSON.parse((await readBody(req)) || '{}'); } catch { return json(res, 400, { error: 'Bad request' }); }
  try {
    if (u.pathname === '/bridge/api/setup') return json(res, 200, await setup(body.code, body.name, body.tally));
    if (u.pathname === '/bridge/api/tally') {
      const t = String(body.tally || '').trim();
      if (!/^https?:\/\/[^/]+/i.test(t)) throw new Error('Enter Tally\'s address, e.g. http://127.0.0.1:9000');
      cfg.tally = t; saveCfg(); checkTally(); return json(res, 200, { ok: true });
    }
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
  if (!LOCAL_HOSTS.includes(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); return res.end('Forbidden'); }
  let u;
  try { u = new URL(req.url, `http://localhost:${PORT}`); } catch { res.writeHead(400); return res.end(); }
  try {
    if (u.pathname === '/bridge/ping') return json(res, 200, { bridge: true, version: VERSION });
    if (u.pathname.startsWith('/bridge/api/')) return await localApi(req, res, u);
    if (u.pathname === '/bridge' || u.pathname === '/bridge/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(PAGE); }
    if (u.pathname.startsWith('/tdl/')) {
      const site = String(req.headers['sec-fetch-site'] || '');
      if (site === 'cross-site' || site === 'same-site') { res.writeHead(403); return res.end('Forbidden'); }
      return await proxyTdl(req, res, u);
    }
    // the dashboard and Tally's pop-up pages (/tally/send, /tally/chat, ...) are on the connector's website
    res.writeHead(302, { Location: cfg.server ? new URL(u.pathname + u.search, cfg.server).href : '/bridge' });
    res.end();
  } catch (e) {
    log('Request failed:', u.pathname, e);
    if (!res.headersSent) { if (u.pathname.startsWith('/tdl/')) tdlFail(res, e.message); else { res.writeHead(500); res.end(e.message); } }
  }
}

const listen = (srv) => new Promise((resolve, reject) => { srv.once('error', reject); srv.listen(PORT, '127.0.0.1', () => { srv.removeListener('error', reject); resolve(); }); });
// Tally may call "localhost" as IPv6 (::1): answer there too (only on this PC, never on the network)
function listenV6() {
  const srv6 = http.createServer(handle);
  srv6.on('error', (e) => log(`IPv6 localhost not used (${e.code || e.message})`));
  srv6.listen(PORT, '::1');
}

/* ------------------------------------------------------------------ start */
async function main() {
  process.on('uncaughtException', (e) => log('Unexpected error (the Bridge keeps running):', e));
  process.on('unhandledRejection', (e) => log('Background error (the Bridge keeps running):', e));
  const srv = http.createServer(handle);
  try { await listen(srv); } catch (e) {
    if (e.code !== 'EADDRINUSE') { messageBox(`Tally WhatsApp Bridge could not start: ${e.message}`); process.exit(1); }
    let other = null;
    try { other = await (await fetch(`http://127.0.0.1:${PORT}/bridge/ping`, { signal: AbortSignal.timeout(3000) })).json(); } catch { /* not ours */ }
    if (!other?.bridge) {
      messageBox(`Port ${PORT} on this PC is used by another program (for example the WhatsApp Connector installed with Node.js). Close it, then start Tally WhatsApp Bridge again.`);
      process.exit(1);
    }
    if (!(isSea && newer(VERSION, other.version))) { openBrowser(`http://localhost:${PORT}/bridge`); process.exit(0); }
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
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
async function post(p, body) { const r = await fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Failed'); return d; }
let st = null, editing = false;
function setupForm(msg) {
  editing = true;
  $('#app').innerHTML = '<div class="card">' + (msg ? '<div class="err" style="margin:0 0 8px">' + esc(msg) + '</div>' : '') +
    '<b>Connect this PC</b><ol class="hint" style="padding-left:18px;margin:6px 0 0"><li>In the WhatsApp Connector dashboard: <b>Settings &gt; Tally connection &gt; Add a Tally PC</b>.</li><li>Copy the connection code and paste it here.</li></ol>' +
    '<label>Connection code</label><input id="code" placeholder="tallywhatsapp.example.com/ABCD-2345" autofocus>' +
    '<label>Name of this PC</label><input id="name" value="' + esc(st?.name || '') + '">' +
    '<details><summary>Advanced: Tally address</summary><label>Tally XML address on this PC</label><input id="tally" value="' + esc(st?.tallyUrl || 'http://127.0.0.1:9000') + '"><div class="hint">Change only if Tally uses another port, or runs on another PC of this office.</div></details>' +
    '<div id="err" class="err"></div><button id="go">Connect</button>' + (st?.paired ? '<button class="sec" id="cancel">Cancel</button>' : '') + '</div>';
  $('#go').onclick = async () => { $('#go').disabled = true; $('#err').textContent = ''; try { await post('/bridge/api/setup', { code: $('#code').value, name: $('#name').value, tally: $('#tally').value }); editing = false; load(); } catch (e) { $('#err').textContent = e.message; $('#go').disabled = false; } };
  if ($('#cancel')) $('#cancel').onclick = () => { editing = false; load(); };
}
function view() {
  const host = (() => { try { return new URL(st.serverUrl).host; } catch { return ''; } })();
  const s1 = st.server === 'online' ? ['ok', 'Connected to <b>' + esc(host) + '</b>' + (st.business ? ' (' + esc(st.business) + ')' : '')] : st.server === 'connecting' ? ['wait', 'Connecting to <b>' + esc(host) + '</b>…'] : ['', esc(st.serverMsg || 'Not connected')];
  const s2 = st.tally.ok ? ['ok', 'Tally is running on this PC'] : ['', esc(st.tally.msg)];
  $('#app').innerHTML = '<div class="card"><div class="row"><span class="dot ' + s1[0] + '"></span><div><b>WhatsApp Connector</b><div class="hint">' + s1[1] + '</div></div></div>' +
    '<div class="row"><span class="dot ' + s2[0] + '"></span><div><b>Tally</b><div class="hint">' + s2[1] + ' <span class="mut">(' + esc(st.tallyUrl) + ')</span></div></div></div>' +
    '<div class="row"><span class="dot ok"></span><div><b>Tally add-on</b><div class="hint">Keep F12 on host <code>localhost</code>, port <code>3500</code>: this Bridge answers there.</div></div></div>' +
    '<div class="row"><span class="dot ' + (st.installed ? 'ok' : 'wait') + '"></span><div><b>' + esc(st.name) + '</b><div class="hint">' + (st.installed ? 'Starts with Windows. You can close this page.' : 'Test copy: does not start with Windows.') + '</div></div></div>' +
    '<button id="dash">Open the dashboard</button><button class="sec" id="re">Change connection</button><button class="red" id="rm">Remove from this PC</button></div>';
  $('#dash').onclick = () => window.open(st.serverUrl, '_blank');
  $('#re').onclick = () => setupForm();
  $('#rm').onclick = async () => { if (!confirm('Remove Tally WhatsApp Bridge from this PC? Tally stops working with WhatsApp here until it is connected again.')) return; await post('/bridge/api/uninstall'); $('#app').innerHTML = '<div class="card">Removed. You can close this page.</div>'; clearInterval(timer); };
}
async function load() {
  try { st = await (await fetch('/bridge/api/state')).json(); } catch { $('#app').innerHTML = '<div class="card err">The Bridge is not running.</div>'; return; }
  $('#ver').textContent = 'Version ' + st.version;
  if (editing) return;
  if (!st.paired) return setupForm(st.server === 'removed' ? st.serverMsg : '');
  view();
}
const timer = setInterval(load, 3000); load();
</script></body></html>`;

main();
