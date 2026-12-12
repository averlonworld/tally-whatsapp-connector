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
  next();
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
app.post('/bridge/pair', (req, res) => {
  try { res.json(bridge.pair(req.body || {}, req.ip)); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/bridge/unpair', (req, res) => {
  const d = bridge.deviceByToken(req.get('x-bridge-token'));
  if (d) bridge.remove(d.id);
  res.json({ ok: true });
});
// the Windows app (built by scripts/build-bridge.js; the Docker image builds it into bridge-dist/)
const bridgeExe = path.join(__dirname, '..', 'bridge-dist', 'TallyWhatsAppBridge.exe');
app.get('/download/bridge', (req, res) => {
  if (!fs.existsSync(bridgeExe)) return res.status(404).type('text/plain').send('The Tally Bridge app is not built on this server yet (see INSTALL.md: npm run build:bridge).');
  res.download(bridgeExe, 'TallyWhatsAppBridge.exe');
});

// Entry points used by the Tally TDL add-on buttons (Alt+W)
app.get('/tally/send', page('send.html'));
app.get('/tally/chat', (req, res) => res.redirect('/#inbox?ledger=' + encodeURIComponent(req.query.ledger || '')));
app.get('/tally/outstanding', (req, res) => res.redirect('/#send?tab=outstanding'));

// Download the TDL add-on pre-configured with this connector's address
app.get('/download/tdl', (req, res) => {
  const tdl = fs.readFileSync(path.join(__dirname, '..', 'tdl', 'WhatsAppConnector.tdl'), 'utf8')
    .replace(/localhost:3500/g, `localhost:${config.port}`)
    .replace(/(vWACPort\s*:\s*)"3500"/, `$1"${config.port}"`);
  settings.setRaw('tdlDownloaded', 'true');
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="WhatsAppConnector.tdl"');
  res.send(tdl);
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
