const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const config = require('./config');
const auth = require('./auth');
const inbox = require('./inbox');
const wa = require('./whatsapp');

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api', require('./api'));
// Entry point used by the Tally TDL add-on buttons (Alt+W) — opens the quick-send screen
app.get('/tally/send', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'send.html')));
app.use(express.static(path.join(__dirname, '..', 'public')));

const server = http.createServer(app);
const io = new Server(server);
io.use((socket, next) => (auth.verify(socket.handshake.auth?.token) ? next() : next(new Error('Unauthorized'))));
io.on('connection', (s) => s.emit('wa-state', wa.getState()));
inbox.setIO(io);

server.listen(config.port, () => {
  console.log(`Tally WhatsApp Connector running at http://localhost:${config.port}`);
  console.log(`Tally: ${config.tally.mock ? 'MOCK data mode' : config.tally.url}`);
  wa.start().catch((e) => console.error('WhatsApp start failed:', e.message));
});
