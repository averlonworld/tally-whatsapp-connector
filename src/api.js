const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const auth = require('./auth');
const tally = require('./tally');
const wa = require('./whatsapp');
const wallet = require('./wallet');
const share = require('./share');
const inbox = require('./inbox');

const r = express.Router();
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

r.post('/auth/login', (req, res) => {
  const out = auth.login(req.body.email, req.body.password);
  if (!out) return res.status(401).json({ error: 'Invalid email or password' });
  res.json(out);
});

r.use(auth.requireAuth);
r.get('/me', (req, res) => res.json(db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(req.user.id)));

// ---- WhatsApp session ----
r.get('/wa/state', (req, res) => res.json(wa.getState()));
r.post('/wa/logout', auth.requireAdmin, wrap(async (req, res) => { await wa.logout(); setTimeout(() => wa.start(), 1000); res.json({ ok: true }); }));

// ---- Tally ----
r.get('/tally/status', wrap(async (req, res) => res.json(await tally.ping())));
r.get('/tally/ledgers', wrap(async (req, res) => res.json(await tally.getLedgers())));
r.get('/tally/vouchers', wrap(async (req, res) => res.json(await tally.getVouchers(req.query))));
r.get('/tally/voucher', wrap(async (req, res) => res.json(await tally.getVoucher(req.query.number, req.query.type))));

// ---- Documents ----
r.get('/documents/preview', wrap(async (req, res) => {
  const q = { ...req.query, includePayment: req.query.includePayment !== 'false' };
  const doc = await share.build(q);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${doc.fileName}"`);
  res.end(doc.buffer);
}));
r.get('/documents/draft', wrap(async (req, res) => {
  const doc = await share.build({ ...req.query, includePayment: req.query.includePayment !== 'false' });
  res.json({ fileName: doc.fileName, text: doc.text, phone: doc.party?.phone || '', party: doc.partyName || '' });
}));
r.post('/share', wrap(async (req, res) => res.json(await share.share(req.body, req.user.id))));
r.post('/share/bulk', wrap(async (req, res) => {
  const results = [];
  for (const item of req.body.items || []) {
    try { results.push({ ok: true, item, msg: await share.share(item, req.user.id) }); }
    catch (e) { results.push({ ok: false, item, error: e.message }); }
  }
  res.json(results);
}));

// ---- Inbox ----
r.get('/conversations', (req, res) => {
  const { filter = 'all', status = 'open', q = '' } = req.query;
  const where = ['1=1']; const args = [];
  if (status !== 'all') { where.push('cv.status=?'); args.push(status); }
  if (filter === 'mine') { where.push('cv.assigned_to=?'); args.push(req.user.id); }
  if (filter === 'unassigned') where.push('cv.assigned_to IS NULL');
  if (req.user.role !== 'admin' && filter === 'all') { where.push('(cv.assigned_to IS NULL OR cv.assigned_to=?)'); args.push(req.user.id); }
  if (q) { where.push('(c.name LIKE ? OR c.phone LIKE ? OR c.ledger LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  res.json(db.prepare(`SELECT cv.*, c.name, c.phone, c.ledger, c.type, u.name assignee
    FROM conversations cv JOIN contacts c ON c.id=cv.contact_id LEFT JOIN users u ON u.id=cv.assigned_to
    WHERE ${where.join(' AND ')} ORDER BY cv.last_at DESC LIMIT 200`).all(...args));
});
r.get('/conversations/:id/messages', (req, res) => {
  db.prepare('UPDATE conversations SET unread=0 WHERE id=?').run(req.params.id);
  res.json(db.prepare(`SELECT m.*, u.name sender FROM messages m LEFT JOIN users u ON u.id=m.sent_by
    WHERE conversation_id=? ORDER BY m.id`).all(req.params.id));
});
r.post('/conversations/:id/assign', (req, res) => {
  const uid = req.body.userId || null;
  db.prepare('UPDATE conversations SET assigned_to=? WHERE id=?').run(uid, req.params.id);
  if (uid) inbox.notify(uid, 'Chat assigned to you', `${req.user.name} assigned you a conversation`);
  inbox.emit('conversation', { id: Number(req.params.id) });
  res.json({ ok: true });
});
r.post('/conversations/:id/status', (req, res) => {
  db.prepare('UPDATE conversations SET status=? WHERE id=?').run(req.body.status === 'closed' ? 'closed' : 'open', req.params.id);
  inbox.emit('conversation', { id: Number(req.params.id) });
  res.json({ ok: true });
});
r.post('/messages/send', wrap(async (req, res) => {
  let jid;
  if (req.body.conversationId) {
    jid = db.prepare('SELECT c.jid FROM conversations cv JOIN contacts c ON c.id=cv.contact_id WHERE cv.id=?').get(req.body.conversationId)?.jid;
  }
  res.json(await wa.send({ jid, phone: req.body.phone, text: req.body.text, userId: req.user.id, contactName: req.body.name }));
}));
r.get('/stats', (req, res) => {
  const s = (sql) => db.prepare(sql).get().n;
  res.json({
    sentToday: s("SELECT COUNT(*) n FROM messages WHERE direction='out' AND date(created_at)=date('now')"),
    docsToday: s("SELECT COUNT(*) n FROM messages WHERE kind='document' AND direction='out' AND date(created_at)=date('now')"),
    openChats: s("SELECT COUNT(*) n FROM conversations WHERE status='open'"),
    unread: s('SELECT COALESCE(SUM(unread),0) n FROM conversations'),
    delivery: db.prepare("SELECT status, COUNT(*) n FROM messages WHERE direction='out' GROUP BY status").all(),
    balance: wallet.balance(),
  });
});

// ---- Notifications ----
r.get('/notifications', (req, res) => res.json(db.prepare(
  'SELECT * FROM notifications WHERE user_id IS NULL OR user_id=? ORDER BY id DESC LIMIT 50').all(req.user.id)));
r.post('/notifications/read', (req, res) => {
  db.prepare('UPDATE notifications SET read=1 WHERE user_id IS NULL OR user_id=?').run(req.user.id);
  res.json({ ok: true });
});

// ---- Wallet ----
r.get('/wallet', (req, res) => res.json(wallet.summary()));
r.post('/wallet/recharge', auth.requireAdmin, wrap(async (req, res) => {
  const balance = wallet.recharge(req.body.amount, req.user.id, req.body.note);
  inbox.emit('wallet', { balance });
  res.json({ balance });
}));

// ---- Team ----
r.get('/users', (req, res) => res.json(db.prepare(`SELECT u.id,u.name,u.email,u.role,u.active,
  (SELECT COUNT(*) FROM conversations WHERE assigned_to=u.id AND status='open') open_chats,
  (SELECT COUNT(*) FROM messages WHERE sent_by=u.id) sent FROM users u ORDER BY u.id`).all()));
r.post('/users', auth.requireAdmin, wrap(async (req, res) => {
  const { name, email, password, role } = req.body;
  if (!name || !email || !password) throw new Error('Name, email and password required');
  const x = db.prepare('INSERT INTO users (name,email,password,role) VALUES (?,?,?,?)')
    .run(name, email, bcrypt.hashSync(password, 10), role === 'admin' ? 'admin' : 'agent');
  res.json({ id: x.lastInsertRowid });
}));
r.patch('/users/:id', auth.requireAdmin, wrap(async (req, res) => {
  const { name, role, active, password } = req.body;
  if (name !== undefined) db.prepare('UPDATE users SET name=? WHERE id=?').run(name, req.params.id);
  if (role !== undefined) db.prepare('UPDATE users SET role=? WHERE id=?').run(role === 'admin' ? 'admin' : 'agent', req.params.id);
  if (active !== undefined) db.prepare('UPDATE users SET active=? WHERE id=?').run(active ? 1 : 0, req.params.id);
  if (password) db.prepare('UPDATE users SET password=? WHERE id=?').run(bcrypt.hashSync(password, 10), req.params.id);
  res.json({ ok: true });
}));

module.exports = r;
