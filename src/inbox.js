const db = require('./db');
let io = null;
const setIO = (s) => { io = s; };
const emit = (ev, data) => io && io.emit(ev, data);

const jidFromPhone = (phone) => {
  let p = String(phone || '').replace(/[^0-9]/g, '');
  if (p.length === 10) p = '91' + p; // default India
  return p ? `${p}@s.whatsapp.net` : null;
};

function upsertContact(jid, { name, ledger, type } = {}) {
  const phone = jid.split('@')[0];
  db.prepare(`INSERT INTO contacts (jid,phone,name,ledger,type) VALUES (?,?,?,?,?)
    ON CONFLICT(jid) DO UPDATE SET name=COALESCE(excluded.name, contacts.name),
    ledger=COALESCE(excluded.ledger, contacts.ledger), type=COALESCE(excluded.type, contacts.type)`)
    .run(jid, phone, name || null, ledger || null, type || null);
  const c = db.prepare('SELECT * FROM contacts WHERE jid=?').get(jid);
  db.prepare('INSERT OR IGNORE INTO conversations (contact_id) VALUES (?)').run(c.id);
  const conv = db.prepare('SELECT * FROM conversations WHERE contact_id=?').get(c.id);
  return { contact: c, conversation: conv };
}

function addMessage({ conversationId, waId, direction, kind = 'text', body, fileName, docType, docRef, status, sentBy, meta, party }) {
  const r = db.prepare(`INSERT INTO messages (conversation_id,wa_id,direction,kind,body,file_name,doc_type,doc_ref,status,sent_by,meta,party)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(conversationId, waId || null, direction, kind, body || '', fileName || null,
    docType || null, docRef || null, status || (direction === 'in' ? 'received' : 'pending'), sentBy || null, meta ? JSON.stringify(meta) : null, party || null);
  const preview = kind === 'document' ? `📄 ${fileName || 'Document'}` : (body || '').slice(0, 120);
  db.prepare(`UPDATE conversations SET last_message=?, last_at=CURRENT_TIMESTAMP,
    unread = unread + ?, status = CASE WHEN ?='in' THEN 'open' ELSE status END WHERE id=?`)
    .run(preview, direction === 'in' ? 1 : 0, direction, conversationId);
  const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(r.lastInsertRowid);
  emit('message', msg);
  return msg;
}

function updateStatusByWaId(waId, status) {
  const m = db.prepare('SELECT * FROM messages WHERE wa_id=?').get(waId);
  if (!m) return;
  const order = ['failed', 'pending', 'sent', 'delivered', 'read'];
  if (status !== 'failed' && order.indexOf(status) <= order.indexOf(m.status)) return;
  db.prepare('UPDATE messages SET status=? WHERE id=?').run(status, m.id);
  emit('status', { id: m.id, conversation_id: m.conversation_id, status });
}

function notify(userId, title, body) {
  db.prepare('INSERT INTO notifications (user_id,title,body) VALUES (?,?,?)').run(userId || null, title, body);
  emit('notification', { userId, title, body });
}

module.exports = { setIO, emit, jidFromPhone, upsertContact, addMessage, updateStatusByWaId, notify };
