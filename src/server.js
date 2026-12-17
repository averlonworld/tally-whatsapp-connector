// MULTI_WORKSPACE=true: the front door with the portal and one connector per company (gateway.js); each of those
// connectors runs this same file with WORKSPACE set
require('dotenv').config(); // .env can switch it on too
if (String(process.env.MULTI_WORKSPACE).toLowerCase() === 'true' && !process.env.WORKSPACE) { require('./gateway'); return; }
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const config = require('./config');
const auth = require('./auth');
const inbox = require('./inbox');
const wa = require('./whatsapp');
const settings = require('./settings');
const automation = require('./automation');

const app = express();
// behind a reverse proxy (nginx / Docker network) and Cloudflare, req.ip is the visitor's address from X-Forwarded-For:
// proxies on this machine or network and Cloudflare's own servers are trusted, the first address before them is the
// visitor's. (Trusting only local proxies made every visitor look like a Cloudflare server (172.64.0.0/13...), so
// wrong-password limits hit whole offices at once.) The Tally add-on check uses the direct socket address.
app.set('trust proxy', require('./proxies').trusted);
app.disable('x-powered-by');
// basic browser protections on every page and file (nginx may add HSTS on top)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN'); // no other website can show the dashboard inside its own page
  res.setHeader('Referrer-Policy', 'same-origin');
  // pages load scripts, styles and data only from this server (PDF previews are blob: frames, QR codes data: images),
  // so injected markup cannot load code from or send data to another site
  // Razorpay Checkout (buying users / numbers in Subscription and Team) loads its script and opens its window from razorpay.com
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.razorpay.com; "
    + "media-src 'self' data: blob:; font-src 'self' data:; frame-src 'self' blob: https://api.razorpay.com https://checkout.razorpay.com; connect-src 'self' https://*.razorpay.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  next();
});
// for load balancers and monitoring: the process answers and the database works (no sign-in, no details)
app.get('/healthz', (req, res) => {
  try { require('./db').prepare('SELECT 1').get(); res.json({ ok: true, version: require('../package.json').version, uptime: Math.round(process.uptime()) }); }
  catch (e) { res.status(503).json({ ok: false }); }
});
const pub = path.join(__dirname, '..', 'public');
/* Pages name their script and styles with a version stamp (/app.js?v=...), so after an update browsers load the
   new files at once. Without it a proxy cache (Cloudflare keeps .js/.css for 4 hours) shows the old screens. */
const ASSET_V = crypto.createHash('sha1').update(['app.js', 'styles.css'].map((f) => fs.readFileSync(path.join(pub, f))).join('')).digest('hex').slice(0, 10);
const page = (file) => (req, res) => {
  const html = fs.readFileSync(path.join(pub, file), 'utf8').replace(/(href|src)="\/(app\.js|styles\.css)"/g, `$1="/$2?v=${ASSET_V}"`);
  res.setHeader('Cache-Control', 'no-cache');
  res.type('html').send(html);
};
app.use(express.json({ limit: '8mb' }));
app.use('/api', require('./api'));
app.use('/tdl', require('./tdl')); // called from inside Tally by the TDL add-on

// Tally Bridge (Tally on the client's PC, connector online): pairing with a one-time code from the dashboard
const bridge = require('./bridge');
const exetag = require('./exetag');
app.post('/bridge/pair', (req, res) => {
  try { res.json(bridge.pair(req.body || {}, req.ip)); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/bridge/unpair', (req, res) => {
  const d = bridge.deviceByToken(req.get('x-bridge-token'));
  if (d) bridge.remove(d.id);
  res.json({ ok: true });
});
// the Windows app (built by scripts/build-bridge.js; the Docker image builds it into bridge-dist/; a code-signed copy
// in data/bridge-signed/ is offered instead, see src/bridge.js)
app.get('/download/bridge', (req, res) => {
  const exe = bridge.bridgeApp();
  if (!exe) return res.status(404).type('text/plain').send('The Tally Bridge app is not built on this server yet (see INSTALL.md: npm run build:bridge).');
  if (!req.query.code) return res.download(exe.file, 'TallyWhatsAppBridge.exe');
  // with a connection code made in the dashboard: the code and this connector's own address go at the end of the
  // program, so it connects by itself. Only a code made here, and only this connector's address (never one from the link).
  if (!bridge.codeValid(req.query.code)) return res.status(410).type('text/plain').send('This download link has expired. Open the dashboard again (Settings > Tally connection) and click Download the Bridge app.');
  const ws = process.env.WORKSPACE;
  const server = (process.env.APP_URL || `${req.protocol}://${req.get('host')}${ws && !String(req.hostname).startsWith(ws + '.') ? '/w/' + ws : ''}`).replace(/\/+$/, '');
  const code = String(req.query.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const tail = Buffer.from(`\n<<TWB-PAIR>>${JSON.stringify({ server, code: code.slice(0, 4) + '-' + code.slice(4) })}<<END>>\n`, 'latin1');
  let out;
  try { out = exetag.withTail(exe.file, tail); } catch { return res.status(500).type('text/plain').send('The Tally Bridge app could not be read on this server.'); }
  res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
  res.setHeader('Content-Disposition', 'attachment; filename="TallyWhatsAppBridge.exe"');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', out.length);
  exetag.send(exe.file, out.parts, res);
});

// Entry points used by the Tally TDL add-on buttons (Alt+W)
app.get('/tally/send', page('send.html'));
app.get('/tally/chat', (req, res) => res.redirect('/#inbox?ledger=' + encodeURIComponent(req.query.ledger || '')));
app.get('/tally/outstanding', (req, res) => res.redirect('/#send?tab=outstanding'));

// Download the TDL add-on (source) pre-configured with this connector's address. Bridges up to 1.4 fetch it
// (?bridge=1); the dashboard and Bridge 1.5+ use the compiled add-on (/download/tcp) when the connector has it.
app.get('/download/tdl', (req, res) => {
  // Tally calls localhost:3500: the Tally Bridge answers there (a workspace, or the Bridge setting Tally up); a connector
  // installed on the Tally PC itself answers on its own port
  let tdl = fs.readFileSync(path.join(__dirname, '..', 'tdl', 'WhatsAppConnector.tdl'), 'utf8');
  if (!process.env.WORKSPACE && !req.query.bridge) tdl = tdl.replace(/localhost:3500/g, `localhost:${config.port}`).replace(/(vWACPort\s*:\s*)"3500"/, `$1"${config.port}"`);
  settings.setRaw('tdlDownloaded', 'true');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="WhatsAppConnector.tdl"');
  res.send(tdl);
});
// The add-on compiled by Tally Developer (src/addon.js): what the dashboard and Bridge 1.5+ install. It cannot be
// changed per connector, so it always calls localhost:3500 (a connector on another port: F12 > Port in Tally).
app.get('/download/tcp', (req, res) => {
  const b = require('./addon').tcp();
  if (!b) return res.status(404).type('text/plain').send('This connector has no compiled Tally add-on (WhatsAppConnector.tcp): use /download/tdl.');
  settings.setRaw('tdlDownloaded', 'true');
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', 'attachment; filename="WhatsAppConnector.tcp"');
  res.setHeader('Cache-Control', 'no-store');
  res.send(b);
});
app.get('/download/tdl-extras', (req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="WhatsAppConnector-Extras.tdl"');
  res.sendFile(path.join(__dirname, '..', 'tdl', 'WhatsAppConnector-Extras.tdl'));
});
app.get(['/', '/index.html'], page('index.html'));
app.get('/send.html', page('send.html'));
// versioned files can be kept for a year; anything else is checked again on each load
app.use(express.static(pub, { index: false, setHeaders: (res, file, stat) => res.setHeader('Cache-Control', /\.(js|css)$/.test(file) && res.req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache') }));

// unknown API addresses and errors (e.g. a malformed JSON body) answer in JSON, never with a stack trace
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(`[http] ${req.method} ${req.path}:`, err.message);
  res.status(status).json({ error: status === 413 ? 'The upload is too large.' : status < 500 ? (err.expose ? err.message : 'Bad request') : 'Something went wrong on the server.' });
});

const server = http.createServer(app);
// destroyUpgrade off: /bridge/ws upgrades are handled by bridge.attach, not socket.io
const io = new Server(server, { destroyUpgrade: false });
bridge.attach(server);
io.use((socket, next) => {
  const u = auth.verify(socket.handshake.auth?.token);
  if (!u || u.mustChange || u.overPlan) return next(new Error('Unauthorized')); // over-plan admin: no live chats
  socket.data.user = { id: u.id, role: u.role, name: u.name };
  next();
});
// each browser receives only the WhatsApp numbers and chats its user may see (rooms: see inbox.js)
io.on('connection', (s) => {
  inbox.joinRooms(s);
  const user = require('./db').prepare('SELECT id, role, name FROM users WHERE id=?').get(s.data.user.id) || s.data.user;
  for (const st of wa.states(user)) s.emit('wa-state', st);
});
inbox.setIO(io);

// A dropped WhatsApp/Tally connection (e.g. a network timeout inside the WhatsApp library) must never stop the
// connector: log it and keep running. The WhatsApp session reconnects on its own.
// where it came from (a few stack lines), e.g. a WhatsApp reply the library does not handle (bad-request)
const NL = String.fromCharCode(10);
const where = (e) => (e?.stack ? NL + '  ' + String(e.stack).split(NL).slice(1, 4).map((l) => l.trim()).join(NL + '  ') : '') + (e?.data?.attrs ? NL + '  ' + JSON.stringify(e.data.attrs) : '');
process.on('unhandledRejection', (e) => console.error('Background error (connector keeps running):', (e?.message || e) + where(e)));
process.on('uncaughtException', (e) => console.error('Unexpected error (connector keeps running):', (e?.message || e) + where(e)));

/* Stopping (docker stop, Ctrl+C, Windows service): stop taking requests, close WhatsApp sockets and the database
   cleanly so nothing half-written is left; forced after 10 s */
let stopping = false;
function shutdown(sig) {
  if (stopping) return; stopping = true;
  console.log(`\n  ${sig}: stopping the connector…`);
  setTimeout(() => process.exit(0), 10000).unref();
  server.close();
  io.close();
  try { wa.stopAll?.(); } catch (e) { console.error('[shutdown] WhatsApp:', e.message); }
  setTimeout(() => { try { require('./db').close(); } catch { /* */ } process.exit(0); }, 1500).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(config.port, () => {
  console.log(`\n  Tally WhatsApp Connector is running → http://localhost:${config.port}\n`);
  console.log(`  Tally: ${config.tally.mock ? 'DEMO data mode' : settings.get('tally').url}`);
  require('./licence').start(); // subscription (Licentic): pauses WhatsApp when the plan has ended
  wa.start().catch((e) => console.error('WhatsApp start failed:', e.message));
  automation.start();
  require('./campaigns').start(); // broadcast campaigns continue after a restart
  require('./limits').start(); // Meta-style tiers: raise / lower each number's daily limit from its record
  require('./backup').start(); // daily copy of the database in data/backups
});
