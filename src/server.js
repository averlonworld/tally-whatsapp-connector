const fs = require('fs');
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
// behind a reverse proxy (nginx / Docker network) req.ip is the visitor's address from X-Forwarded-For;
// the Tally add-on check uses the direct socket address and is not affected
app.set('trust proxy', 'loopback, linklocal, uniquelocal');
app.disable('x-powered-by');
const pub = path.join(__dirname, '..', 'public');
app.use(express.json({ limit: '8mb' }));
app.use('/api', require('./api'));
app.use('/tdl', require('./tdl')); // called from inside Tally by the TDL add-on

// Entry points used by the Tally TDL add-on buttons (Alt+W)
app.get('/tally/send', (req, res) => res.sendFile(path.join(pub, 'send.html')));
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
app.use(express.static(pub));

const server = http.createServer(app);
const io = new Server(server);
io.use((socket, next) => (auth.verify(socket.handshake.auth?.token) ? next() : next(new Error('Unauthorized'))));
io.on('connection', (s) => s.emit('wa-state', wa.getState()));
inbox.setIO(io);

// A dropped WhatsApp/Tally connection (e.g. a network timeout inside the WhatsApp library) must never stop the
// connector: log it and keep running. The WhatsApp session reconnects on its own.
process.on('unhandledRejection', (e) => console.error('Background error (connector keeps running):', e?.message || e));
process.on('uncaughtException', (e) => console.error('Unexpected error (connector keeps running):', e?.message || e));

server.listen(config.port, () => {
  console.log(`\n  Tally WhatsApp Connector is running → http://localhost:${config.port}\n`);
  console.log(`  Tally: ${config.tally.mock ? 'DEMO data mode' : settings.get('tally').url}`);
  require('./licence').start(); // subscription (Licentic): pauses WhatsApp when the plan has ended
  wa.start().catch((e) => console.error('WhatsApp start failed:', e.message));
  automation.start();
});
