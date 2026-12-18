/**
 * WhatsApp sessions using the customer's own WhatsApp accounts (linked devices via QR scan or pairing code).
 *
 * Several numbers can be linked (see accounts.js): a Company number or a team member's own number. Each has its own
 * session (number 1 keeps the original folder data/wa-auth, others use data/wa-auth-<id>), its own sending queue and
 * its own sending limits. Everything that does not name a number (Tally, automation, reminders) uses the number of the
 * Tally company it works for (Settings > Companies), else the main number. One plan per Tally serial, priced per WhatsApp number (numbers beyond the paid ones are paused).
 *
 * Chats include groups (one chat per group, messages show who wrote them) and messages sent from the phone itself.
 * Right after linking, WhatsApp shares recent chats; they are imported so the inbox starts with the existing chats.
 */
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const pino = require('pino');
const config = require('./config');
const inbox = require('./inbox');
const db = require('./db');
const accounts = require('./accounts');

let baileys;
const STATUS = { 0: 'failed', 1: 'pending', 2: 'sent', 3: 'delivered', 4: 'read', 5: 'read' };
const DEMO = String(process.env.WA_MOCK).toLowerCase() === 'true';
// history imported when a number is linked: every chat and group with all its messages (WhatsApp sends it in batches)
const HISTORY_PER_CHAT = Infinity; const HISTORY_MAX = 200000; // per batch

/* ---------------------------------------------------------------- sessions */
const sessions = new Map(); // accountId -> session
/** No number named: the number of the Tally company being worked on (Tally, automation run per company), else the main one */
const companyAccount = () => accounts.forCompany(require('./tally').currentCompany());
function session(id) {
  id = id && accounts.exists(id) ? Number(id) : companyAccount();
  if (!sessions.has(id)) {
    sessions.set(id, { id, sock: null, state: { status: 'disconnected', qr: null, me: null }, suspended: false, gen: 0,
      chain: Promise.resolve(), lastSentAt: 0, groups: new Map(), authDir: path.join(config.dataDir, id === 1 ? 'wa-auth' : `wa-auth-${id}`) });
  }
  return sessions.get(id);
}
const publicState = (s, withQr) => ({ ...s.state, qr: withQr ? s.state.qr : null, accountId: s.id, isDefault: s.id === accounts.defaultId() });
function setState(s, patch) {
  s.state = { ...s.state, ...patch };
  // the QR code links a phone to this number: only those who may link it receive it
  inbox.emitTo([`mgr:${s.id}`], 'wa-state', publicState(s, true));
  inbox.emitTo(inbox.accRooms(s.id), 'wa-state', publicState(s, false), `mgr:${s.id}`);
}

function demoSock(s) {
  // Simulated WhatsApp for demos/tests: messages "send" instantly and get delivered/read receipts
  const num = `91900000${String(s.id).padStart(4, '0')}`;
  return {
    user: { id: `${num}:1@s.whatsapp.net`, name: accounts.get(s.id)?.name || 'Demo Business' },
    onWhatsApp: async () => [{ exists: true }],
    logout: async () => {},
    groupMetadata: async (jid) => ({ id: jid, subject: `Demo group ${jid.split('@')[0].slice(-4)}` }),
    sendMessage: async () => {
      const id = 'DEMO' + Date.now() + Math.random().toString(36).slice(2, 7);
      setTimeout(() => inbox.updateStatusByWaId(id, 'delivered'), 1500);
      setTimeout(() => inbox.updateStatusByWaId(id, 'read'), 4000);
      return { key: { id } };
    },
  };
}

/* ---- Subscription: one plan per Tally serial number, one number included, more as an add-on (numbers beyond the paid ones pause) */
function pausedReason(accountId) {
  const licence = require('./licence');
  const lic = licence.status();
  if (!lic.active) return lic.message || 'Subscription ended';
  return accountId === undefined ? null : licence.numberLimit(accountId);
}
function pause(s, reason) {
  if (s.suspended) { if (s.state.error !== reason) setState(s, { error: reason }); return; }
  s.suspended = true; s.gen++;
  try { if (s.sock && !DEMO) s.sock.end?.(undefined); } catch { /* ignore */ }
  setState(s, { status: 'expired', qr: null, error: reason });
}
// linked = a phone scanned the code (creds.json exists from the first QR code on, but has the account "me" only after linking)
const linked = (s) => { if (DEMO) return true; try { return !!JSON.parse(fs.readFileSync(path.join(s.authDir, 'creds.json'), 'utf8')).me; } catch { return false; } };
function unpause(s) {
  if (!s.suspended) return;
  s.suspended = false;
  // a number nobody has linked yet waits for "Link this number" (no QR codes running in the background)
  if (s.id !== accounts.defaultId() && !linked(s)) { setState(s, { status: 'disconnected', qr: null, error: null }); return; }
  setState(s, { status: 'connecting', error: null });
  startAccount(s.id).catch((e) => console.error('WhatsApp start failed:', e.message));
}
/** Pause / resume each number according to the subscription */
function syncSeats() {
  for (const a of accounts.list()) {
    const s = session(a.id); const why = pausedReason(a.id);
    if (why) pause(s, why); else unpause(s);
  }
}
const suspend = (reason) => { for (const a of accounts.list()) pause(session(a.id), reason || 'Subscription ended'); };
const resume = () => syncSeats();

/* ---------------------------------------------------------------- connect */
async function start() {
  for (const a of accounts.list()) {
    const s = session(a.id);
    const why = pausedReason(a.id);
    if (why) { pause(s, why); continue; }
    // numbers other than the main one start only once linked (no QR codes for numbers nobody is linking)
    if (a.id !== accounts.defaultId() && !linked(s)) continue;
    startAccount(a.id).catch((e) => console.error(`WhatsApp ${a.name} start failed:`, e.message));
  }
}

/**
 * The WhatsApp Web version to announce. WhatsApp refuses old ones (the copy inside Baileys soon is), so: the current one
 * from Baileys' list on GitHub, else from web.whatsapp.com itself, else the last one that worked (kept in data/).
 */
const VERSION_FILE = path.join(config.dataDir, 'wa-version.json');
// looked up at most every 6 hours: every connection attempt (each QR code, each reconnect) used to wait for two lookups
// of up to 10 s each, which made linking and reconnecting slow on a slow network
let versionCache = null; // { v, at }
let versionLookup = null;
async function waVersion(b) {
  if (versionCache && Date.now() - versionCache.at < 6 * 3600000) return versionCache.v;
  // a version known from before: use it now, refresh in the background
  if (!versionCache) { try { const v = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8')); if (Array.isArray(v) && v.length === 3) { versionCache = { v, at: 0 }; versionLookup ||= lookupVersion(b).finally(() => { versionLookup = null; }); return v; } } catch { /* none yet */ } }
  if (versionCache) { versionLookup ||= lookupVersion(b).finally(() => { versionLookup = null; }); return versionCache.v; }
  versionLookup ||= lookupVersion(b).finally(() => { versionLookup = null; });
  return versionLookup;
}
async function lookupVersion(b) {
  for (const fetchIt of [b.fetchLatestBaileysVersion, b.fetchLatestWaWebVersion]) {
    try {
      const r = fetchIt && await fetchIt({ timeout: 10000 });
      if (r?.isLatest && Array.isArray(r.version)) { try { fs.writeFileSync(VERSION_FILE, JSON.stringify(r.version)); } catch { /* read-only */ } versionCache = { v: r.version, at: Date.now() }; return r.version; }
      if (r?.error) console.warn('[whatsapp] version lookup failed:', r.error.message || r.error);
    } catch (e) { console.warn('[whatsapp] version lookup failed:', e.message); }
  }
  try { const v = JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8')); if (Array.isArray(v) && v.length === 3) { versionCache = { v, at: Date.now() - 5 * 3600000 }; return v; } } catch { /* none yet */ }
  versionCache = { v: undefined, at: Date.now() - 5 * 3600000 }; // try again in an hour; Baileys' own meanwhile
  return undefined; // Baileys' own
}

async function startAccount(id) {
  const s = session(id);
  if (s.suspended) return;
  const gen = ++s.gen; // a newer start / stop makes this socket's events stale
  if (DEMO) {
    s.sock = demoSock(s);
    numberLinked(s, s.sock.user.id.split(':')[0]);
    setState(s, { status: 'connected', qr: null, error: null, me: { id: s.sock.user.id, name: s.sock.user.name } });
    return;
  }
  baileys = baileys || require('./walib').load(); // Baileys 6.7, or 7 with WA_BAILEYS=7
  const makeWASocket = baileys.default || baileys.makeWASocket;
  const { useMultiFileAuthState, DisconnectReason } = baileys;
  const { state: auth, saveCreds } = await useMultiFileAuthState(s.authDir);
  const version = await waVersion(baileys);
  if (gen !== s.gen) return;
  setState(s, { status: 'connecting', qr: null });
  if (s.sock) { const old = s.sock; s.sock = null; try { old.ev?.removeAllListeners?.(); old.end?.(undefined); } catch { /* already closed */ } }
  const sock = makeWASocket({
    auth, ...(version ? { version } : {}),
    logger: pino({ level: 'silent' }),
    ...require('./wa-options').socketOptions(), // browser name, full history (see wa-options.js)
  });
  s.sock = sock;
  const live = () => gen === s.gen;
  let openedAt = 0; // how long this connection stayed up tells a refused session from a connection cut later
  let qrShown = false; // a 408 is an unscanned QR code only when one was shown (no network also gives 408)
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (!live()) return;
    if (qr) { qrShown = true; setState(s, { status: 'qr', qr: await QRCode.toDataURL(qr), error: null, qrExpired: false }); }
    if (connection === 'open') {
      openedAt = Date.now();
      numberLinked(s, String(sock.user?.id || '').split(/[:@]/)[0]);
      setState(s, { status: 'connected', qr: null, error: null, fails: 0, restarts: 0, qrCycles: 0, qrExpired: false, notice: null, linked: true, me: { id: sock.user?.id, name: sock.user?.name } });
      console.log(`WhatsApp (${accounts.get(s.id)?.name || s.id}) connected as`, sock.user?.id);
      if (s.id === accounts.defaultId()) setTimeout(() => require('./tdl').worker(), 5000); // documents queued while offline go out now
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      if (s.suspended) return; // paused on purpose (subscription): stay off until resumed
      const upFor = openedAt ? Math.round((Date.now() - openedAt) / 1000) : 0;
      const msg = lastDisconnect?.error?.message ? lastDisconnect.error.message + (code ? ' · ' + code : '') + (upFor ? ` · after ${upFor < 120 ? upFor + ' s' : Math.round(upFor / 60) + ' min'} connected` : ' · before connecting') : null;
      if (msg) console.warn(`[whatsapp] ${accounts.get(s.id)?.name || s.id}: connection closed: ${msg}`);
      if (!accounts.exists(s.id)) return; // number removed
      const again = (ms) => setTimeout(() => { if (live()) startAccount(s.id).catch(console.error); }, ms);

      // The QR code was not scanned in time (WhatsApp ends it after about a minute): not a fault. Show a new code at
      // once; after 3 unscanned codes stop and wait for "Show a new QR code" (no endless reconnecting, no long waits)
      if (code === DisconnectReason.timedOut && qrShown && !openedAt && !auth.creds?.me) {
        const qrCycles = (s.state.qrCycles || 0) + 1;
        if (s.id === accounts.defaultId() && qrCycles < 3) { setState(s, { status: 'connecting', qr: null, error: null, qrCycles }); return again(800); }
        s.sock = null;
        return setState(s, { status: 'disconnected', qr: null, me: null, error: null, qrExpired: true, qrCycles, fails: 0 });
      }

      // "Restart required" (515): WhatsApp asks for it once right after a phone links. Reconnect at once. Many in a row
      // without ever connecting means the saved session is broken: start a fresh session (new QR code; chats are kept)
      if (code === DisconnectReason.restartRequired && !openedAt) {
        const restarts = (s.state.restarts || 0) + 1;
        if (restarts >= 4 && auth.creds?.me) {
          console.warn(`[whatsapp] ${accounts.get(s.id)?.name || s.id}: WhatsApp refused the saved session ${restarts} times; starting a fresh session (scan the new QR code)`);
          fs.rmSync(s.authDir, { recursive: true, force: true });
          setState(s, { status: 'connecting', qr: null, me: null, error: null, restarts: 0, fails: 0, linked: false, qrCycles: 0,
            notice: 'The saved WhatsApp session stopped working, so a new QR code is shown. On the phone, remove the old "Tally Connector" from Linked devices, then scan it. Chats are kept.' });
          return again(1000);
        }
        setState(s, { status: 'connecting', qr: null, error: null, restarts });
        return again(500);
      }

      const fails = (s.state.fails || 0) + 1;
      setState(s, { status: 'disconnected', qr: null, me: null, error: msg, fails, restarts: 0, linked: !!auth.creds?.me });
      if (loggedOut) fs.rmSync(s.authDir, { recursive: true, force: true });
      // an extra number whose QR code was not scanned in time: stop until someone presses "Link this number" again
      // (after a successful scan WhatsApp also closes once, to restart: by then the session has its account, creds.me)
      if (s.id !== accounts.defaultId() && !auth.creds?.me) { s.sock = null; setState(s, { status: 'disconnected', qr: null, error: null }); return; }
      again(loggedOut ? 1000 : Math.min(3000 * fails, 30000));
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (!live() || (type !== 'notify' && type !== 'append')) return;
    for (const m of messages) {
      try { handleMessage(s, m, { live: type === 'notify' }); } catch (e) { console.error('[whatsapp] message', e.message); }
    }
  });

  sock.ev.on('messages.update', (updates) => {
    if (!live()) return;
    for (const { key, update } of updates) {
      if (key.fromMe && update.status !== undefined) inbox.updateStatusByWaId(key.id, STATUS[update.status] || 'sent');
      try {
        // "Delete for everyone" (REVOKE stub) or an edit: the connector keeps the original and only notes the change
        if (update.messageStubType === 1 || (update.message === null && 'messageStubType' in update)) {
          inbox.markWaChange(s.id, key.id, { deleted: true, by: key.fromMe ? 'phone' : 'contact' });
        } else if (update.message?.editedMessage) {
          const e = update.message.editedMessage.message || {};
          const text = e.protocolMessage?.editedMessage ? parse({ message: e.protocolMessage.editedMessage }).text : parse({ message: e }).text;
          inbox.markWaChange(s.id, key.id, { edited: text });
        }
      } catch (e) { console.error('[whatsapp] update', e.message); }
    }
  });
  // 'messages.delete' and 'chats.delete' (clearing or deleting a chat on the phone) are deliberately not
  // handled: chats and messages kept by the connector are never removed because of what happens on WhatsApp.

  // recent chats WhatsApp shares right after linking
  // Baileys 7: each hidden id <-> phone number pair WhatsApp tells it
  sock.ev.on('lid-mapping.update', (x) => { if (live()) for (const m of [].concat(x || [])) if (/@lid$/.test(m?.lid || '') && m?.pn) inbox.realPhone(m.lid, String(m.pn).split('@')[0]); });
  // the phone's contacts: real numbers behind hidden ids ("...@lid") and saved names
  sock.ev.on('contacts.upsert', (list) => { if (live()) try { inbox.learnContacts(list); } catch (e) { console.error('[whatsapp] contacts', e.message); } });
  sock.ev.on('contacts.update', (list) => { if (live()) try { inbox.learnContacts(list); } catch (e) { console.error('[whatsapp] contacts', e.message); } });
  sock.ev.on('messaging-history.set', ({ chats = [], messages = [], contacts = [] }) => {
    if (!live()) return;
    try { const n = inbox.learnContacts(contacts); if (n) console.log(`[whatsapp] ${accounts.get(s.id)?.name || s.id}: real numbers of ${n} hidden contact(s) from the phone`); } catch (e) { console.error('[whatsapp] contacts', e.message); }
    try { importHistory(s, chats, messages); } catch (e) { console.error('[whatsapp] history', e.message); }
  });
  sock.ev.on('groups.update', (list) => {
    for (const g of list || []) if (g.id && g.subject) renameGroup(s, g.id, g.subject);
  });
}

/* ---------------------------------------------------------------- incoming */
function parse(m) {
  const msg = m.message?.ephemeralMessage?.message || m.message?.viewOnceMessage?.message || m.message || {};
  const text = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption
    || msg.documentMessage?.caption || msg.videoMessage?.caption || msg.documentWithCaptionMessage?.message?.documentMessage?.caption || '';
  let kind = 'text', fileName = null;
  const doc = msg.documentMessage || msg.documentWithCaptionMessage?.message?.documentMessage;
  if (doc) { kind = 'document'; fileName = doc.fileName; }
  else if (msg.imageMessage) kind = 'image';
  else if (msg.audioMessage) kind = 'audio';
  else if (msg.videoMessage) kind = 'video';
  else if (msg.stickerMessage) kind = 'sticker';
  else if (msg.contactMessage) kind = 'contact';
  else if (msg.locationMessage) kind = 'location';
  return { text, kind, fileName };
}
const tsOf = (m) => Number(m.messageTimestamp?.low ?? m.messageTimestamp ?? 0) || 0;
const sqlTime = (sec) => new Date(sec * 1000).toISOString().replace('T', ' ').slice(0, 19);
const known = (s, waId) => !!db.prepare('SELECT 1 FROM messages m JOIN conversations cv ON cv.id=m.conversation_id WHERE m.wa_id=? AND cv.account_id=?').get(waId, s.id);

async function groupName(s, jid) {
  if (s.groups.has(jid)) return s.groups.get(jid);
  let name = null;
  try { name = (await s.sock?.groupMetadata?.(jid))?.subject || null; } catch { /* not a member any more */ }
  s.groups.set(jid, name);
  return name;
}
function renameGroup(s, jid, subject) {
  s.groups.set(jid, subject);
  db.prepare('UPDATE contacts SET name=? WHERE jid=?').run(subject, jid);
}

function handleMessage(s, m, { live }) {
  const jid = m.key?.remoteJid;
  // WhatsApp shows some people by a hidden id ("...@lid"); when it also tells the real number, keep it for the Inbox
  // (Baileys 6.7 names it senderPn, Baileys 7 remoteJidAlt)
  const pnJid = [m.key?.senderPn, m.key?.remoteJidAlt].find((x) => /@s\.whatsapp\.net$/.test(x || ''));
  if (jid && /@lid$/.test(jid) && pnJid) setImmediate(() => inbox.realPhone(jid, pnJid.split('@')[0])); // after the chat is saved
  if (!jid || jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) return;
  const { text, kind, fileName } = parse(m);
  if (!text && kind === 'text') return; // reactions, receipts, protocol messages
  const group = inbox.isGroup(jid);
  const body = text || `[${kind}]`;

  if (m.key.fromMe) {
    // sent from the phone (or by the connector itself: those are already recorded, the id is saved a moment later)
    const ts = tsOf(m);
    if (ts && Date.now() / 1000 - ts > 600) return; // old message replayed on reconnect
    setTimeout(() => {
      if (known(s, m.key.id)) return;
      const { conversation } = inbox.upsertContact(jid, {}, s.id);
      inbox.addMessage({ conversationId: conversation.id, waId: m.key.id, direction: 'out', kind, body, fileName, status: 'sent', meta: { source: 'phone' } });
      if (group) groupName(s, jid).then((n) => n && renameGroup(s, jid, n));
    }, 4000);
    return;
  }
  if (!live || known(s, m.key.id)) return;
  const author = group ? (m.pushName || String(m.key.participant || '').split('@')[0] || null) : null;
  const finish = (gname) => {
    const { conversation } = inbox.upsertContact(jid, { name: group ? gname : m.pushName }, s.id);
    inbox.addMessage({ conversationId: conversation.id, waId: m.key.id, direction: 'in', kind, body, fileName, author });
    if (!group) { try { require('./campaigns').handleIncoming(jid, text); } catch (e) { console.error('[opt-out]', e.message); } } // STOP / START
    const who = group ? `${author || 'Someone'} in ${gname || 'a group'}` : (m.pushName || jid.split('@')[0]);
    if (conversation.assigned_to) inbox.notify(conversation.assigned_to, `New message from ${who}`, body, conversation.id, { chat: true });
    else inbox.notify(null, `New message from ${who}`, body, conversation.id, { chat: true });
  };
  if (group) groupName(s, jid).then(finish).catch((e) => console.error('[whatsapp] group', e.message));
  else finish();
}

/** Recent chats shared by WhatsApp when a number is linked: kept as history (no unread counts, no notifications) */
function importHistory(s, chats, messages) {
  for (const c of chats) {
    if (c.id && inbox.isGroup(c.id) && c.name) s.groups.set(c.id, c.name);
  }
  const byChat = new Map();
  for (const m of messages) {
    const jid = m.key?.remoteJid;
    if (!jid || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')) continue;
    if (!byChat.has(jid)) byChat.set(jid, []);
    byChat.get(jid).push(m);
  }
  let n = 0;
  db.transaction(() => {
    for (const [jid, list] of byChat) {
      if (n >= HISTORY_MAX) break;
      list.sort((a, b) => tsOf(a) - tsOf(b));
      const group = inbox.isGroup(jid);
      const chatName = chats.find((c) => c.id === jid)?.name || null;
      let conv = null;
      for (const m of list.slice(-HISTORY_PER_CHAT)) {
        const { text, kind, fileName } = parse(m);
        if ((!text && kind === 'text') || !m.key?.id || known(s, m.key.id)) continue;
        if (!conv) conv = inbox.upsertContact(jid, { name: group ? chatName || s.groups.get(jid) : (!m.key.fromMe && m.pushName) || chatName }, s.id).conversation;
        const ts = tsOf(m);
        inbox.addMessage({ conversationId: conv.id, waId: m.key.id, direction: m.key.fromMe ? 'out' : 'in', kind, body: text || `[${kind}]`, fileName,
          status: m.key.fromMe ? 'sent' : 'received', author: group && !m.key.fromMe ? (m.pushName || String(m.key.participant || '').split('@')[0]) : null,
          at: ts ? sqlTime(ts) : null, silent: true, meta: m.key.fromMe ? { source: 'phone' } : null });
        n++;
      }
    }
  })();
  if (n) {
    console.log(`WhatsApp (${s.id}): imported ${n} message(s) from chat history`);
    inbox.emitTo(inbox.accRooms(s.id), 'conversation', { accountId: s.id, reload: true });
  }
}

/* ---------------------------------------------------------------- link / unlink */
/** Link with phone number instead of QR: returns an 8-character code to enter on the phone */
async function pair(phone, accountId) {
  const s = session(accountId);
  const num = String(phone || '').replace(/[^0-9]/g, '');
  if (num.length < 11) throw new Error('Enter the WhatsApp number with country code, e.g. 919876543210');
  if (s.state.status === 'connected') throw new Error('WhatsApp is already linked');
  if (DEMO) return 'DEMO-CODE';
  if (!s.sock && !s.suspended) startAccount(s.id).catch(() => {});
  for (let i = 0; i < 20 && s.state.status !== 'qr'; i++) await new Promise((r) => setTimeout(r, 500));
  if (s.state.status !== 'qr' || !s.sock?.requestPairingCode) throw new Error('WhatsApp is not ready yet. Check the internet connection and try again.');
  const code = await s.sock.requestPairingCode(num);
  return String(code).replace(/-/g, '').match(/.{1,4}/g).join('-');
}
/** Show a QR code for a number that is not linked yet */
function link(accountId) {
  const s = session(accountId);
  const why = pausedReason(s.id);
  if (why) throw new Error(why);
  if (s.state.status === 'connected') return publicState(s, true);
  if (!s.sock || s.state.status === 'disconnected') { s.state.qrCycles = 0; s.state.qrExpired = false; startAccount(s.id).catch((e) => console.error('WhatsApp start failed:', e.message)); }
  return publicState(s, true);
}

/** Deletes the chats the connector kept for this number and tells open Inbox screens to reload */
function clearChats(s, why) {
  const n = accounts.clearChats(s.id);
  console.log(`[whatsapp] ${accounts.get(s.id)?.name || s.id}: ${why}: deleted ${n} chat${n === 1 ? '' : 's'} kept for this number`);
  inbox.emitTo(inbox.accRooms(s.id), 'conversation', { cleared: s.id });
  return n;
}
/** A phone has just linked: if it is a different number than the one linked before, the old chats belong to someone else */
function numberLinked(s, phone) {
  const before = accounts.get(s.id)?.phone;
  if (phone && before && before !== phone) clearChats(s, `another number linked (+${phone} replaced +${before})`);
  accounts.setPhone(s.id, phone);
}

/**
 * Logs the number out of the connector. clearChats: also delete the chats kept for it ("Disconnect" / "Switch number");
 * "Link again" (repairing the same phone's session) keeps them.
 */
async function logout(accountId, { clearChats: clear = false } = {}) {
  const s = session(accountId);
  if (clear) { clearChats(s, 'logged out'); accounts.setPhone(s.id, null); }
  if (DEMO) { setState(s, { status: 'disconnected', qr: null, me: null }); s.sock = null; return; }
  s.gen++;
  try { await s.sock?.logout(); } catch { /* ignore */ }
  try { s.sock?.end?.(undefined); } catch { /* ignore */ }
  s.sock = null;
  fs.rmSync(s.authDir, { recursive: true, force: true });
  setState(s, { status: 'disconnected', qr: null, me: null, error: null, fails: 0, linked: false });
}
/** Number removed from the connector: disconnect and forget its session */
async function removeAccount(accountId) {
  const s = sessions.get(Number(accountId)); if (!s) return;
  await logout(s.id).catch(() => {});
  sessions.delete(s.id);
}

async function checkNumber(s, jid) {
  if (inbox.isGroup(jid)) return true;
  // a hidden number (WhatsApp's own id, "...@lid", e.g. a chat that came from the phone): it is on WhatsApp by definition,
  // and the lookup below only understands phone numbers (it answered "not on WhatsApp")
  if (/@(lid|newsletter|broadcast)$/.test(jid)) return true;
  try { const [r] = await s.sock.onWhatsApp(jid); return !!r?.exists; } catch { return true; }
}

/* ---- Sending limits per number, following Meta's WhatsApp messaging limits (see limits.js) */
const limitStatus = (accountId) => require('./limits').status(session(accountId).id);
const checkLimit = (accountId, jid) => require('./limits').check(session(accountId).id, jid);

/**
 * Send a message and record it in the inbox. One message at a time per number, with a pause between messages.
 * opts: { accountId, phone|jid, text, document: {buffer, fileName, docType, docRef}, photo, image, contactName, ledger, userId }
 */
function send(opts) {
  const s = session(opts.accountId);
  const run = s.chain.then(async () => {
    const gap = Math.max(0, Number(require('./settings').get('limits').gapSeconds) || 0) * 1000;
    const wait = s.lastSentAt + gap - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try { return await sendNow(s, opts); } finally { s.lastSentAt = Date.now(); }
  });
  s.chain = run.catch(() => {});
  return run;
}

async function sendNow(s, opts) {
  require('./licence').assertActive();
  const why = pausedReason(s.id);
  if (why) throw Object.assign(new Error(`WhatsApp is paused: ${why}`), { code: 'LICENSE' });
  if (s.state.status !== 'connected' || !s.sock) throw Object.assign(new Error(`WhatsApp${sessions.size > 1 ? ` (${accounts.get(s.id)?.name || 'number ' + s.id})` : ''} is not connected. Link it (dashboard or Tally > WhatsApp > Alt+L), or check the phone and internet.`), { code: 'OFFLINE' });
  const jid = opts.jid || inbox.jidFromPhone(opts.phone);
  if (!jid) throw new Error('Invalid phone number');
  checkLimit(s.id, jid);
  const kind = opts.document ? 'document' : opts.photo ? 'image' : 'text';
  if (!(await checkNumber(s, jid))) throw new Error(`${jid.split('@')[0]} is not on WhatsApp`);

  const { conversation } = inbox.upsertContact(jid, { name: opts.contactName, ledger: opts.ledger, type: opts.contactType }, s.id);
  const msg = inbox.addMessage({
    conversationId: conversation.id, direction: 'out', kind, body: opts.text || '',
    fileName: opts.document?.fileName, docType: opts.document?.docType || opts.docType, docRef: opts.document?.docRef || opts.docRef, docVtype: opts.docVtype,
    sentBy: opts.userId, meta: opts.meta, party: opts.party,
  });
  try {
    let res;
    if (opts.document) {
      res = await s.sock.sendMessage(jid, {
        document: opts.document.buffer, mimetype: 'application/pdf',
        fileName: opts.document.fileName, caption: opts.text || '',
      });
    } else if (opts.photo) {
      res = await s.sock.sendMessage(jid, { image: opts.photo.buffer, mimetype: opts.photo.mime, caption: opts.text || '' });
    } else {
      res = await s.sock.sendMessage(jid, { text: opts.text });
    }
    if (opts.image) await s.sock.sendMessage(jid, { image: opts.image, caption: opts.imageCaption || '' });
    db.prepare('UPDATE messages SET wa_id=?, status=?, company=? WHERE id=?').run(res.key.id, 'sent', require('./tally').currentCompany() || null, msg.id);
    inbox.emitConv(msg.conversation_id, 'status', { id: msg.id, conversation_id: msg.conversation_id, status: 'sent' }, msg);
    return { ...msg, wa_id: res.key.id, status: 'sent' };
  } catch (e) {
    // WhatsApp's own refusal ("bad-request", "not-acceptable"...) carries the node it refused: log it to find the cause
    const detail = e?.data ? (() => { try { return JSON.stringify(e.data.attrs || e.data).slice(0, 400); } catch { return ''; } })() : '';
    db.prepare("UPDATE messages SET status='failed', error=? WHERE id=?").run(`${String(e?.message || e)}${e?.output?.statusCode ? ` (${e.output.statusCode})` : ''}`.slice(0, 300), msg.id);
    console.warn(`[whatsapp] not sent to ${jid.split('@')[0]} (${kind}): ${e?.message || e}${e?.output?.statusCode ? ` · ${e.output.statusCode}` : ''}${detail ? ` · ${detail}` : ''}${e?.stack ? ` · at ${String(e.stack).split('\n')[1]?.trim()}` : ''}`);
    inbox.emitConv(msg.conversation_id, 'status', { id: msg.id, conversation_id: msg.conversation_id, status: 'failed' }, msg);
    throw e;
  }
}

/** Safe mode only: pretend a message arrived (tests of groups and several numbers without a phone) */
function demoIncoming({ accountId, phone, group, name, author, text }) {
  if (!DEMO) throw new Error('Only in safe mode');
  const s = session(accountId);
  const jid = group ? `${String(group).replace(/[^0-9]/g, '') || '120363000000000'}@g.us` : inbox.jidFromPhone(phone);
  handleMessage(s, { key: { remoteJid: jid, id: 'DEMOIN' + Date.now() + Math.random().toString(36).slice(2, 6), fromMe: false, participant: group ? inbox.jidFromPhone(phone) : undefined },
    pushName: group ? author || name : name, message: { conversation: String(text || 'Hello') } }, { live: true });
}

/** SQL condition that leaves out messages simulated in safe mode (ids start with DEMO) unless we are in safe mode */
const realOnly = (col = 'wa_id') => (DEMO ? '1=1' : `(${col} IS NULL OR ${col} NOT LIKE 'DEMO%')`);

/** States of every number (for those allowed to see them) */
function states(user) {
  const vis = user ? accounts.forUser(user) : accounts.list().map((a) => ({ id: a.id, manage: true }));
  return vis.map((v) => publicState(session(v.id), v.manage));
}

/** Shutting down: close every socket without logging out (the numbers stay linked for the next start) */
function stopAll() {
  for (const s of sessions.values()) {
    s.gen++; // events of the old sockets are ignored from now on
    const sock = s.sock; s.sock = null;
    try { sock?.ev?.removeAllListeners?.(); sock?.end?.(undefined); } catch { /* already closed */ }
  }
}

module.exports = {
  start, startAccount, stopAll, suspend, resume, syncSeats, isSuspended: (id) => session(id).suspended, logout, removeAccount, pair, link, send, realOnly,
  checkLimit, limitStatus, demoIncoming, states, pausedReason,
  getState: (id) => publicState(session(id), true), isConnected: (id) => session(id).state.status === 'connected',
};
