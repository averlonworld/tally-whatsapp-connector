const db = require('./db');
let io = null;
let accounts = null; // loaded lazily (accounts needs db only, but keep the require order simple)
const acc = () => (accounts = accounts || require('./accounts'));

/* ---- Live updates (socket.io). Each browser joins rooms for what its user may see:
 *   user:<id>   that user          admins     every admin
 *   acc:<n>     every chat of number n  (admins, the owner, level 'all')
 *   accA:<n>    unassigned chats of number n (level 'assigned'; their own chats come through user:<id>)
 *   mgr:<n>     may link / unlink number n (sees its QR code)
 *   accT:<n> / accTA:<n>  the same as acc / accA for members who see Tally messages only: they get chat events,
 *               but messages only when they came from Tally                                               */
function roomsFor(user) {
  const rooms = [`user:${user.id}`];
  if (user.role === 'admin') rooms.push('admins');
  for (const a of acc().forUser(user)) {
    const t = a.scope === 'tally' ? 'T' : '';
    rooms.push(a.level === 'all' ? `acc${t}:${a.id}` : `acc${t}A:${a.id}`);
    if (a.manage) rooms.push(`mgr:${a.id}`);
  }
  return rooms;
}
function joinRooms(socket) {
  const u = socket.data.user; if (!u) return;
  // the role may have changed since sign-in
  const row = db.prepare('SELECT id, name, role, active FROM users WHERE id=?').get(u.id);
  const user = row ? { id: row.id, name: row.name, role: row.role } : u;
  for (const r of socket.rooms) if (r !== socket.id && !String(r).startsWith('user:')) socket.leave(r);
  if (row && !row.active) return;
  socket.join(roomsFor(user));
}
/** After access, numbers or roles change: every open browser re-joins its rooms */
function syncRooms() { if (io) for (const s of io.sockets.sockets.values()) joinRooms(s); }
const setIO = (s) => { io = s; acc().onChange(syncRooms); };
const emit = (ev, data) => io && io.emit(ev, data); // to everyone (subscription, settings...)
const emitTo = (rooms, ev, data, except) => {
  if (!io || !rooms.length) return;
  const b = io.to(rooms);
  (except ? b.except(except) : b).emit(ev, data);
};

/** Every room of one number (account-wide events: link state, chat list reloads) */
const accRooms = (a) => [`acc:${a}`, `accA:${a}`, `accT:${a}`, `accTA:${a}`];
/**
 * Rooms that may see a conversation event. msg: undefined = not about message content (all who see the chat),
 * a message row = only those allowed to read it, null = message content that is not from Tally.
 */
function convRooms(convId, msg) {
  const cv = db.prepare('SELECT account_id, assigned_to FROM conversations WHERE id=?').get(convId);
  if (!cv) return ['admins'];
  const a = cv.account_id;
  const tallyOk = msg === undefined || (msg !== null && (acc().isTallyMsg(msg) || acc().isReply(msg)));
  const rooms = [`acc:${a}`];
  if (tallyOk) rooms.push(`accT:${a}`);
  if (cv.assigned_to) {
    if (tallyOk || (msg && msg.sent_by === cv.assigned_to) || acc().scopeOf(cv.assigned_to, a) !== 'tally') rooms.push(`user:${cv.assigned_to}`);
  } else {
    rooms.push(`accA:${a}`);
    if (tallyOk) rooms.push(`accTA:${a}`);
  }
  if (msg && msg.sent_by && !rooms.includes(`user:${msg.sent_by}`)) rooms.push(`user:${msg.sent_by}`); // the sender always sees their own message
  return rooms;
}
const emitConv = (convId, ev, data, msg) => emitTo(convRooms(convId, msg), ev, data);

const jidFromPhone = (phone) => {
  let p = String(phone || '').replace(/[^0-9]/g, '');
  if (p.length === 10) p = '91' + p; // default India
  return p ? `${p}@s.whatsapp.net` : null;
};
const isGroup = (jid) => /@g\.us$/.test(jid || '');

/** Contact (one per WhatsApp id) and its chat on one of the linked numbers */
function upsertContact(jid, { name, ledger, type } = {}, accountId) {
  const accountNo = accountId || acc().defaultId();
  const phone = jid.split('@')[0];
  db.prepare(`INSERT INTO contacts (jid,phone,name,ledger,type) VALUES (?,?,?,?,?)
    ON CONFLICT(jid) DO UPDATE SET name=COALESCE(excluded.name, contacts.name),
    ledger=COALESCE(excluded.ledger, contacts.ledger), type=COALESCE(excluded.type, contacts.type)`)
    .run(jid, phone, name || null, ledger || null, type || (isGroup(jid) ? 'group' : null));
  const c = db.prepare('SELECT * FROM contacts WHERE jid=?').get(jid);
  db.prepare('INSERT OR IGNORE INTO conversations (account_id, contact_id) VALUES (?,?)').run(accountNo, c.id);
  const conv = db.prepare('SELECT * FROM conversations WHERE account_id=? AND contact_id=?').get(accountNo, c.id);
  return { contact: c, conversation: conv };
}

/** The real phone number behind a hidden WhatsApp id (contact jid "...@lid"), when WhatsApp tells it */
function realPhone(lidJid, phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (!/^\d{8,15}$/.test(d)) return;
  db.prepare("UPDATE contacts SET phone=? WHERE jid=? AND (phone IS NULL OR phone != ?)").run(d, lidJid, d);
}

/** WhatsApp's contact list: for people it knows both ways (hidden id "...@lid" and phone number), keep the real number
 *  and, when the chat has no name yet, the name saved on the phone */
function learnContacts(list) {
  let n = 0;
  for (const c of list || []) {
    const ids = [c?.id, c?.lid, c?.jid, c?.phoneNumber].filter(Boolean); // (phoneNumber: Baileys 7)
    const lid = ids.find((x) => /@lid$/.test(x)); const pn = ids.find((x) => /@s\.whatsapp\.net$/.test(x));
    if (!lid) continue;
    if (pn) { realPhone(lid, pn.split('@')[0]); n++; }
    const name = String(c.name || c.notify || c.verifiedName || '').trim().slice(0, 80);
    if (name) db.prepare('UPDATE contacts SET name=? WHERE jid=? AND (name IS NULL OR name=\'\')').run(name, lid);
  }
  return n;
}

/** opts.at: original time (history import); opts.silent: no unread count, no live update */
function addMessage({ conversationId, waId, direction, kind = 'text', body, fileName, docType, docRef, docVtype, status, sentBy, meta, party, author, at, silent }) {
  const r = db.prepare(`INSERT INTO messages (conversation_id,wa_id,direction,kind,body,file_name,doc_type,doc_ref,doc_vtype,status,sent_by,meta,party,author,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,COALESCE(?,CURRENT_TIMESTAMP))`).run(conversationId, waId || null, direction, kind, body || '', fileName || null,
    docType || null, docRef || null, docVtype || null, status || (direction === 'in' ? 'received' : 'pending'), sentBy || null, meta ? JSON.stringify(meta) : null, party || null,
    author || null, at || null);
  const preview = (author && direction === 'in' ? `${author}: ` : '') + (kind === 'document' ? `📄 ${fileName || 'Document'}` : (body || '').slice(0, 120));
  if (at) {
    // older message from history: only becomes the preview when it is the newest one
    db.prepare('UPDATE conversations SET last_message=?, last_at=? WHERE id=? AND (last_at IS NULL OR last_at <= ? OR last_message IS NULL)').run(preview, at, conversationId, at);
  } else {
    db.prepare(`UPDATE conversations SET last_message=?, last_at=CURRENT_TIMESTAMP,
      unread = unread + ?, status = CASE WHEN ?='in' THEN 'open' ELSE status END WHERE id=?`)
      .run(preview, direction === 'in' && !silent ? 1 : 0, direction, conversationId);
  }
  const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(r.lastInsertRowid);
  if (!silent) emitConv(conversationId, 'message', msg, msg);
  return msg;
}

function updateStatusByWaId(waId, status) {
  const m = db.prepare('SELECT * FROM messages WHERE wa_id=?').get(waId);
  if (!m) return;
  const order = ['failed', 'pending', 'sent', 'delivered', 'read'];
  if (status !== 'failed' && order.indexOf(status) <= order.indexOf(m.status)) return;
  db.prepare('UPDATE messages SET status=? WHERE id=?').run(status, m.id);
  emitConv(m.conversation_id, 'status', { id: m.id, conversation_id: m.conversation_id, status }, m);
}

/**
 * A message was deleted ("delete for everyone") or edited on WhatsApp.
 * History is never removed or overwritten here: the original text stays and the change is only noted in meta.
 */
function markWaChange(accountId, waId, change) {
  const m = db.prepare('SELECT m.* FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE m.wa_id=? AND c.account_id=?').get(waId, accountId);
  if (!m) return null;
  let meta = {}; try { meta = JSON.parse(m.meta || '{}') || {}; } catch {}
  const at = new Date().toISOString();
  if (change.deleted) { if (meta.deletedOnWa) return m; meta.deletedOnWa = { at, by: change.by }; }
  else if (change.edited !== undefined) { (meta.editsOnWa = meta.editsOnWa || []).push({ text: String(change.edited).slice(0, 4000), at }); }
  else return m;
  db.prepare('UPDATE messages SET meta=? WHERE id=?').run(JSON.stringify(meta), m.id);
  const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(m.id);
  emitConv(m.conversation_id, 'msgchange', msg, msg);
  return msg;
}

/**
 * Notification for one user (userId), for whoever sees a chat (convId), or for everyone (neither).
 * Chat notifications are kept with their number so people without access to it never see them.
 * opts.chat: it shows a WhatsApp message - members who see Tally messages only get it only in chats with a Tally message
 * (then it is the customer's reply).
 */
function notify(userId, title, body, convId, opts = {}) {
  const cv = convId ? db.prepare('SELECT account_id, assigned_to FROM conversations WHERE id=?').get(convId) : null;
  if (opts.chat && cv && acc().hasTally(convId)) opts = { ...opts, chat: false };
  if (opts.chat && userId && cv && acc().scopeOf(userId, cv.account_id) === 'tally') return;
  db.prepare('INSERT INTO notifications (user_id,title,body,account_id,chat) VALUES (?,?,?,?,?)').run(userId || null, title, body, cv?.account_id || null, opts.chat ? 1 : 0);
  const data = { userId, title, body };
  if (userId) emitTo([`user:${userId}`], 'notification', data);
  else if (cv) emitConv(convId, 'notification', data, opts.chat ? null : undefined);
  else emit('notification', data);
}

/**
 * Documents already sent (not failed) from a company: has(docType, ref, voucherType).
 * The same voucher number can exist in another voucher type or company, so both are compared;
 * records from before they were kept (no type / company) still count.
 */
function sentDocs(docType, company) {
  const realOnly = require('./whatsapp').realOnly('wa_id');
  const rows = db.prepare(`SELECT doc_ref, doc_vtype, company, status, created_at FROM messages WHERE direction='out' AND doc_type=? AND status!='failed' AND ${realOnly} ORDER BY id`).all(docType);
  const byRef = new Map();
  for (const r of rows) {
    if (company && r.company && r.company !== company) continue;
    if (!byRef.has(r.doc_ref)) byRef.set(r.doc_ref, []);
    byRef.get(r.doc_ref).push(r);
  }
  const find = (ref, vtype) => {
    const list = (byRef.get(ref) || []).filter((r) => !vtype || !r.doc_vtype || r.doc_vtype === vtype);
    return list.length ? list[list.length - 1] : null; // the latest
  };
  return { has: (ref, vtype) => !!find(ref, vtype), last: find };
}

module.exports = { realPhone, learnContacts, sentDocs, setIO, emit, emitTo, emitConv, accRooms, joinRooms, syncRooms, jidFromPhone, isGroup, upsertContact, addMessage, updateStatusByWaId, markWaChange, notify };
