/**
 * WhatsApp session using the user's own WhatsApp account (linked device via QR scan).
 */
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const pino = require('pino');
const config = require('./config');
const inbox = require('./inbox');
const wallet = require('./wallet');

let baileys;
let sock = null;
let state = { status: 'disconnected', qr: null, me: null };
const authDir = path.join(config.dataDir, 'wa-auth');
const STATUS = { 0: 'failed', 1: 'pending', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' };

function setState(patch) {
  state = { ...state, ...patch };
  inbox.emit('wa-state', state);
}

const DEMO = String(process.env.WA_MOCK).toLowerCase() === 'true';
function demoSock() {
  // Simulated WhatsApp for demos/tests: messages "send" instantly and get delivered/read receipts
  return {
    user: { id: '919000000000:1@s.whatsapp.net', name: 'Demo Business' },
    onWhatsApp: async () => [{ exists: true }],
    logout: async () => {},
    sendMessage: async () => {
      const id = 'DEMO' + Date.now() + Math.random().toString(36).slice(2, 7);
      setTimeout(() => inbox.updateStatusByWaId(id, 'delivered'), 1500);
      setTimeout(() => inbox.updateStatusByWaId(id, 'read'), 4000);
      return { key: { id } };
    },
  };
}

let suspended = false; // subscription ended: WhatsApp paused (session kept, no new QR needed later)
function suspend(reason) {
  if (suspended) return;
  suspended = true;
  try { if (sock && !DEMO) sock.end?.(undefined); } catch { /* ignore */ }
  setState({ status: 'expired', qr: null, error: reason || 'Subscription ended' });
}
function resume() {
  if (!suspended) return;
  suspended = false;
  setState({ status: 'connecting', error: null });
  start().catch((e) => console.error('WhatsApp start failed:', e.message));
}

async function start() {
  if (suspended) return;
  if (DEMO) {
    sock = demoSock();
    setState({ status: 'connected', qr: null, error: null, me: { id: sock.user.id, name: sock.user.name } });
    return;
  }
  baileys = baileys || require('@whiskeysockets/baileys');
  const makeWASocket = baileys.default || baileys.makeWASocket;
  const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, Browsers } = baileys;
  const { state: auth, saveCreds } = await useMultiFileAuthState(authDir);
  let version;
  try { ({ version } = await fetchLatestBaileysVersion()); } catch { /* use bundled */ }
  setState({ status: 'connecting', qr: null });
  sock = makeWASocket({
    auth, version, printQRInTerminal: false,
    logger: pino({ level: 'silent' }),
    browser: Browsers ? Browsers.windows('Tally Connector') : ['Tally Connector', 'Chrome', '1.0'],
    markOnlineOnConnect: false,
  });
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) setState({ status: 'qr', qr: await QRCode.toDataURL(qr) });
    if (connection === 'open') {
      setState({ status: 'connected', qr: null, error: null, me: { id: sock.user?.id, name: sock.user?.name } });
      console.log('WhatsApp connected as', sock.user?.id);
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      if (suspended) return; // paused on purpose (subscription): stay off until resumed
      setState({ status: 'disconnected', qr: null, me: null, error: lastDisconnect?.error?.message || null });
      if (loggedOut) { fs.rmSync(authDir, { recursive: true, force: true }); }
      setTimeout(() => start().catch(console.error), loggedOut ? 1000 : 3000);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      const jid = m.key.remoteJid;
      if (!jid || m.key.fromMe || jid.endsWith('@g.us') || jid === 'status@broadcast') continue;
      const msg = m.message || {};
      const text = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption
        || msg.documentMessage?.caption || msg.videoMessage?.caption || '';
      let kind = 'text', fileName = null;
      if (msg.documentMessage) { kind = 'document'; fileName = msg.documentMessage.fileName; }
      else if (msg.imageMessage) kind = 'image';
      else if (msg.audioMessage) kind = 'audio';
      else if (msg.videoMessage) kind = 'video';
      if (!text && kind === 'text') continue;
      const { conversation } = inbox.upsertContact(jid, { name: m.pushName });
      inbox.addMessage({ conversationId: conversation.id, waId: m.key.id, direction: 'in', kind, body: text || `[${kind}]`, fileName });
      inbox.notify(conversation.assigned_to, `New message from ${m.pushName || jid.split('@')[0]}`, text || `[${kind}]`);
    }
  });

  sock.ev.on('messages.update', (updates) => {
    for (const { key, update } of updates) {
      if (key.fromMe && update.status !== undefined) inbox.updateStatusByWaId(key.id, STATUS[update.status] || 'sent');
    }
  });
}

/** Link with phone number instead of QR: returns an 8-character code to enter on the phone */
async function pair(phone) {
  const num = String(phone || '').replace(/[^0-9]/g, '');
  if (num.length < 11) throw new Error('Enter the WhatsApp number with country code, e.g. 919876543210');
  if (state.status === 'connected') throw new Error('WhatsApp is already linked');
  if (DEMO) return 'DEMO-CODE';
  for (let i = 0; i < 20 && state.status !== 'qr'; i++) await new Promise((r) => setTimeout(r, 500));
  if (state.status !== 'qr' || !sock?.requestPairingCode) throw new Error('WhatsApp is not ready yet. Check the internet connection and try again.');
  const code = await sock.requestPairingCode(num);
  return String(code).replace(/-/g, '').match(/.{1,4}/g).join('-');
}

async function logout() {
  if (DEMO) return;
  try { await sock?.logout(); } catch { /* ignore */ }
  fs.rmSync(authDir, { recursive: true, force: true });
  setState({ status: 'disconnected', qr: null, me: null });
}

async function checkNumber(jid) {
  try { const [r] = await sock.onWhatsApp(jid); return !!r?.exists; } catch { return true; }
}

/**
 * Send a message and record it in the inbox + wallet.
 * opts: { phone|jid, text, document: {buffer, fileName, docType, docRef}, image: Buffer, contactName, ledger, userId }
 */
/* ---- Sending limits: protect the linked number from being flagged for bulk sending ----
 * gapSeconds: minimum pause between two messages; perHour / perDay: caps (0 = no cap). */
function limitStatus() {
  const l = require('./settings').get('limits');
  const count = (since) => require('./db').prepare(`SELECT COUNT(*) n FROM messages WHERE direction='out' AND status!='failed'
    AND created_at >= datetime('now', ?) AND ${realOnly()}`).get(since).n;
  return { ...l, hour: count('-1 hour'), day: count('-1 day') };
}
function checkLimit() {
  const s = limitStatus();
  const err = (msg) => Object.assign(new Error(msg), { code: 'LIMIT' });
  if (Number(s.perDay) > 0 && s.day >= Number(s.perDay)) throw err(`Daily WhatsApp limit reached: ${s.day} of ${s.perDay} messages in the last 24 hours. Sending continues automatically once the limit resets (change it in dashboard > Automation > Sending limits).`);
  if (Number(s.perHour) > 0 && s.hour >= Number(s.perHour)) throw err(`Hourly WhatsApp limit reached: ${s.hour} of ${s.perHour} messages in the last hour. The rest are sent automatically after a short wait.`);
  return s;
}

// one message at a time, with a pause between messages
let chain = Promise.resolve();
let lastSentAt = 0;
function send(opts) {
  const run = chain.then(async () => {
    const gap = Math.max(0, Number(require('./settings').get('limits').gapSeconds) || 0) * 1000;
    const wait = lastSentAt + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try { return await sendNow(opts); } finally { lastSentAt = Date.now(); }
  });
  chain = run.catch(() => {});
  return run;
}

async function sendNow(opts) {
  const licence = require('./licence');
  licence.assertActive();
  if (state.status !== 'connected' || !sock) throw new Error('WhatsApp is not connected. Scan the QR code first.');
  checkLimit();
  const jid = opts.jid || inbox.jidFromPhone(opts.phone);
  if (!jid) throw new Error('Invalid phone number');
  const kind = opts.document ? 'document' : 'text';
  const sub = licence.enabled(); // subscription instead of the prepaid wallet
  if (!sub && !wallet.canAfford(kind)) throw new Error(`Insufficient wallet balance (₹${wallet.balance().toFixed(2)}). Please recharge.`);
  if (!(await checkNumber(jid))) throw new Error(`${jid.split('@')[0]} is not on WhatsApp`);

  const { conversation } = inbox.upsertContact(jid, { name: opts.contactName, ledger: opts.ledger, type: opts.contactType });
  const msg = inbox.addMessage({
    conversationId: conversation.id, direction: 'out', kind, body: opts.text || '',
    fileName: opts.document?.fileName, docType: opts.document?.docType || opts.docType, docRef: opts.document?.docRef || opts.docRef,
    sentBy: opts.userId, meta: opts.meta, party: opts.party,
  });
  try {
    let res;
    if (opts.document) {
      res = await sock.sendMessage(jid, {
        document: opts.document.buffer, mimetype: 'application/pdf',
        fileName: opts.document.fileName, caption: opts.text || '',
      });
    } else {
      res = await sock.sendMessage(jid, { text: opts.text });
    }
    if (opts.image) await sock.sendMessage(jid, { image: opts.image, caption: opts.imageCaption || '' });
    require('./db').prepare('UPDATE messages SET wa_id=?, status=?, company=? WHERE id=?').run(res.key.id, 'sent', require('./tally').currentCompany() || null, msg.id);
    const w = sub ? { amount: 0, balance: null, low: false } : wallet.debit(kind, msg.id, opts.userId);
    inbox.emit('status', { id: msg.id, conversation_id: msg.conversation_id, status: 'sent' });
    if (!sub) inbox.emit('wallet', { balance: w.balance });
    if (w.low) inbox.notify(null, 'Low wallet balance', `Balance is ₹${w.balance}. Recharge to keep sending.`);
    return { ...msg, wa_id: res.key.id, status: 'sent', cost: w.amount, balance: w.balance };
  } catch (e) {
    require('./db').prepare("UPDATE messages SET status='failed' WHERE id=?").run(msg.id);
    inbox.emit('status', { id: msg.id, conversation_id: msg.conversation_id, status: 'failed' });
    throw e;
  }
}

/** SQL condition that leaves out messages simulated in safe mode (ids start with DEMO) unless we are in safe mode */
const realOnly = (col = 'wa_id') => (DEMO ? '1=1' : `(${col} IS NULL OR ${col} NOT LIKE 'DEMO%')`);

module.exports = { start, suspend, resume, isSuspended: () => suspended, logout, pair, send, realOnly, checkLimit, limitStatus, getState: () => state, isConnected: () => state.status === 'connected' };
