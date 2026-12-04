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

function addMessage({ conversationId, waId, direction, kind = 'text', body, fileName, docType, docRef, docVtype, status, sentBy, meta, party }) {
  const r = db.prepare(`INSERT INTO messages (conversation_id,wa_id,direction,kind,body,file_name,doc_type,doc_ref,doc_vtype,status,sent_by,meta,party)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(conversationId, waId || null, direction, kind, body || '', fileName || null,
    docType || null, docRef || null, docVtype || null, status || (direction === 'in' ? 'received' : 'pending'), sentBy || null, meta ? JSON.stringify(meta) : null, party || null);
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

module.exports = { sentDocs, setIO, emit, jidFromPhone, upsertContact, addMessage, updateStatusByWaId, notify };
