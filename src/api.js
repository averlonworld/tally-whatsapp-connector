const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const auth = require('./auth');
const tally = require('./tally');
const wa = require('./whatsapp');
const share = require('./share');
const inbox = require('./inbox');
const settings = require('./settings');
const automation = require('./automation');
const accounts = require('./accounts');

const r = express.Router();
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

// the email and password of a dashboard user, or of the Licentic account the licence was issued to (+ code when Licentic asks)
r.post('/auth/login', async (req, res) => {
  try { res.json(await auth.login(req.body?.email, req.body?.password, req.ip, { code: req.body?.code, mfaToken: req.body?.mfaToken })); }
  catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

// Forgot password (email link). The link's address comes from APP_URL, or else the address the page was opened on.
// sign-in handed over by the workspace portal (gateway.js); the token travels in the address fragment
r.post('/auth/handoff', async (req, res) => {
  try { res.json(await auth.handoff(req.body?.token, req.ip)); } catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
r.get('/auth/options', (req, res) => {
  const lic = require('./licence');
  // licence: the licence owner can sign in with their Licentic account; firstRun: nobody has set up this connector yet
  res.json({ emailReset: auth.emailReady(), licence: lic.configured(), firstRun: lic.configured() && !lic.owner() && auth.freshInstall(),
    // the owner named for this connector (LICENCE_OWNER), masked, so the welcome card can say who signs in first
    // a workspace of the portal: its name, and where the portal is (switch workspace, buy, create another)
    workspace: process.env.WORKSPACE ? { slug: process.env.WORKSPACE, name: process.env.WORKSPACE_NAME || process.env.WORKSPACE, portal: '/portal' } : null,
    ownerHint: !lic.owner() && lic.envOwners().length ? lic.envOwners()[0].replace(/^(.{2})[^@]*(@.*)$/, '$1•••$2') : '', portal: lic.portal() });
});
r.post('/auth/forgot', async (req, res) => {
  try {
    await auth.requestReset(req.body?.email, req.ip, process.env.APP_URL || `${req.protocol}://${req.get('host')}`);
    res.json({ ok: true });
  } catch (e) { console.error('[auth] reset email:', e.message); res.status(e.status || 500).json({ error: e.status ? e.message : 'The email could not be sent right now. Try again in a few minutes, or ask your administrator.' }); }
});
r.get('/auth/reset/:token', (req, res) => res.json(auth.checkReset(req.params.token)));
r.post('/auth/reset', (req, res) => {
  try { auth.resetWithToken(req.body?.token, req.body?.password); res.json({ ok: true }); }
  catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});

r.use(auth.requireAuth);
r.post('/auth/change-password', (req, res) => {
  try { res.json({ ok: true, token: auth.changePassword(req.user.id, req.body?.current, req.body?.password) }); }
  catch (e) { res.status(e.status || 400).json({ error: e.message }); }
});
r.get('/me', (req, res) => res.json({ ...db.prepare('SELECT id,name,email,role FROM users WHERE id=?').get(req.user.id), overPlan: !!req.user.overPlan }));

// ---- WhatsApp session ----
// state of one number (default: the main number); the QR code only for those who may link it
r.get('/wa/state', (req, res) => {
  const id = accounts.pick(req.query.accountId);
  const st = wa.getState(id);
  res.json(accounts.canManage(req.user, id) ? st : { ...st, qr: null });
});
const mayManage = (req, res, next) => {
  const id = Number(req.params.id || req.body.accountId || accounts.defaultId());
  if (!accounts.exists(id)) return res.status(404).json({ error: 'Number not found' });
  if (!accounts.canManage(req.user, id)) return res.status(403).json({ error: 'Only an admin (or the owner of this number) can do this' });
  req.accountId = id; next();
};
// "Check connection": can this server reach WhatsApp? (a throwaway session; nothing is linked or sent)
r.post('/wa/check', auth.requireAdmin, wrap(async (req, res) => res.json(await require('./wacheck').run())));
r.post('/wa/pair', mayManage, wrap(async (req, res) => res.json({ code: await wa.pair(req.body.phone, req.accountId) })));
// clearChats: the chats kept for this number are deleted too (Disconnect / Switch number); "Link again" keeps them
r.post('/wa/logout', mayManage, wrap(async (req, res) => {
  await wa.logout(req.accountId, { clearChats: req.body.clearChats === true });
  if (req.accountId === accounts.defaultId()) setTimeout(() => wa.startAccount(req.accountId).catch(() => {}), 1000); // a fresh QR code
  res.json({ ok: true });
}));

// ---- WhatsApp numbers (Company or a team member's own) and who can see them ----
r.get('/wa/accounts', (req, res) => {
  const vis = new Map(accounts.forUser(req.user).map((a) => [a.id, a]));
  const st = new Map(wa.states(req.user).map((x) => [x.accountId, x]));
  const unread = new Map(db.prepare('SELECT account_id, COALESCE(SUM(unread),0) n, COUNT(*) chats FROM conversations GROUP BY account_id').all().map((x) => [x.account_id, x]));
  const lic = licence.status();
  const byAcc = accounts.companiesByAccount();
  res.json({
    safeMode: lic.safeMode, serial: require('./companies').serialInfo(), boundSerial: lic.boundSerial,
    accounts: accounts.list().filter((a) => vis.has(a.id)).map((a) => ({ ...a, level: vis.get(a.id).level, scope: vis.get(a.id).scope, manage: vis.get(a.id).manage,
      state: st.get(a.id) || null, paused: wa.pausedReason(a.id), chats: unread.get(a.id)?.chats || 0, companies: byAcc[a.id] || [] })),
  });
});
r.post('/wa/accounts', auth.requireAdmin, wrap(async (req, res) => { const a = accounts.create(req.body); wa.syncSeats(); res.json(a); })); // beyond the paid numbers: paused
r.patch('/wa/accounts/:id', auth.requireAdmin, wrap(async (req, res) => res.json(accounts.update(req.params.id, req.body))));
r.post('/wa/accounts/:id/default', auth.requireAdmin, wrap(async (req, res) => { accounts.setDefault(req.params.id); wa.syncSeats(); res.json({ ok: true }); }));
r.delete('/wa/accounts/:id', auth.requireAdmin, wrap(async (req, res) => {
  if (accounts.get(req.params.id)?.is_default) throw new Error('This is the main number (used by Tally and automation). Make another number the main one first.');
  await wa.removeAccount(req.params.id);
  accounts.remove(req.params.id);
  wa.syncSeats();
  res.json({ ok: true });
}));
r.post('/wa/accounts/:id/link', mayManage, wrap(async (req, res) => res.json(wa.link(req.accountId))));
r.get('/wa/accounts/:id/access', auth.requireAdmin, (req, res) => res.json(accounts.access(req.params.id)));
r.put('/wa/accounts/:id/access', auth.requireAdmin, wrap(async (req, res) => { accounts.setAccess(req.params.id, req.body.users); res.json(accounts.access(req.params.id)); }));
// safe mode only: simulate an incoming message (tests without a phone)
r.post('/wa/demo-incoming', auth.requireAdmin, wrap(async (req, res) => { wa.demoIncoming(req.body); res.json({ ok: true }); }));

// ---- Tally ----
r.get('/tally/status', wrap(async (req, res) => res.json(await tally.ping())));
// Tally Bridge: the PCs that connect Tally to this (online) connector, and one-time codes to add one
r.get('/bridge', auth.requireAdmin, (req, res) => {
  const bridge = require('./bridge');
  res.json({ devices: bridge.list(), latest: bridge.latestVersion(), download: !!bridge.bridgeApp(), signed: !!bridge.bridgeApp()?.signed, minutes: bridge.CODE_MINUTES });
});
// the Tally add-on the dashboard offers: the compiled .tcp (calls localhost:3500), or the .tdl when there is none
r.get('/addon', (req, res) => res.json({ tcp: !!require('./addon').tcp(), port: require('./config').port, bridgeOnly: !!process.env.WORKSPACE }));
r.post('/bridge/code', auth.requireAdmin, (req, res) => res.json(require('./bridge').newCode()));
r.put('/bridge/:id', auth.requireAdmin, wrap(async (req, res) => { require('./bridge').rename(req.params.id, req.body.name); res.json({ ok: true }); }));
r.delete('/bridge/:id', auth.requireAdmin, (req, res) => { require('./bridge').remove(req.params.id); res.json({ ok: true }); });
r.get('/tally/ledgers', wrap(async (req, res) => res.json(await tally.getLedgers())));
// attach last WhatsApp send status to each Tally record
function sentInfo(docType, refs) {
  if (!refs.length) return {};
  const rows = db.prepare(`SELECT doc_ref, status, created_at FROM messages WHERE direction='out' AND doc_type=? AND doc_ref IN (${refs.map(() => '?').join(',')}) ORDER BY id`).all(docType, ...refs);
  return Object.fromEntries(rows.map((x) => [x.doc_ref, { status: x.status, at: x.created_at }]));
}
r.get('/tally/vouchers', wrap(async (req, res) => {
  const vs = await tally.getVouchers(req.query);
  const sent = inbox.sentDocs('voucher', tally.currentCompany());
  const saved = Object.fromEntries(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
  res.json(vs.map((v) => { const s = sent.last(v.number, v.type); return { ...v, sent: s ? { status: s.status, at: s.created_at } : null, hasPhone: undefined, savedPhone: saved[v.party] || null }; }));
}));
r.get('/tally/outstanding', wrap(async (req, res) => {
  const list = await tally.getOutstanding();
  const info = sentInfo('reminder', list.map((o) => o.party));
  const saved = Object.fromEntries(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
  res.json(list.map((o) => ({ ...o, phone: o.phone || saved[o.party] || '', lastReminder: info[o.party] || null })));
}));
// ageing slab limits and column labels (Not due, 1-15 days, ...)
r.get('/ageing', wrap(async (req, res) => { const ag = require('./ageing'); res.json({ slabs: ag.slabs(), labels: ag.labels() }); }));
r.get('/tally/parties', wrap(async (req, res) => {
  const ls = (await tally.getLedgers()).filter((l) => /sundry (debtors|creditors)/i.test(l.primaryGroup || l.group) || l.phone);
  const info = sentInfo('ledger', ls.map((l) => l.name));
  const cnf = sentInfo('confirmation', ls.map((l) => l.name));
  const saved = Object.fromEntries(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
  res.json(ls.map((l) => ({ ...l, phone: l.phone || saved[l.name] || '', sent: info[l.name] || null, confirmSent: cnf[l.name] || null })));
}));
r.post('/ledger-phone', wrap(async (req, res) => { share.rememberPhone(req.body.ledger, req.body.phone); res.json({ ok: true }); }));
r.get('/tally/voucher', wrap(async (req, res) => res.json(await tally.getVoucher(req.query.number, req.query.type))));

// ---- Documents ----
r.get('/documents/preview', wrap(async (req, res) => {
  const q = { ...req.query, includePayment: req.query.includePayment !== 'false' };
  const doc = await share.build(q);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${doc.fileName}"`);
  res.end(doc.buffer);
}));
// Invoice design preview: the unsaved design from the Settings page on a sample invoice, or on a real Tally voucher
r.post('/invoice/preview', wrap(async (req, res) => {
  const pdf = require('./pdf');
  let v = pdf.sampleVoucher(); let party = pdf.sampleParty;
  if (req.body.number) {
    const real = await tally.getVoucher(req.body.number, req.body.voucherType);
    if (real) { v = real; party = (await tally.getLedger(real.party)) || { name: real.party }; }
  }
  let payment = null;
  if (req.body.design?.showQR !== false && settings.get('business').upiId) {
    const QR = require('qrcode');
    payment = { qrPng: await QR.toBuffer(`upi://pay?pa=${settings.get('business').upiId}&am=${v.total}&cu=INR`, { margin: 1, width: 240 }), url: '' };
  }
  const buf = await pdf.voucherPdf(v, party, payment, req.body.design || {});
  res.setHeader('Content-Type', 'application/pdf');
  res.end(buf);
}));
r.get('/documents/draft', wrap(async (req, res) => {
  const doc = await share.build({ ...req.query, includePayment: req.query.includePayment !== 'false' });
  res.json({ fileName: doc.fileName, text: doc.text, phone: doc.party?.phone || '', party: doc.partyName || '', extraPhones: share.savedExtra(doc.partyName) });
}));
/** A WhatsApp number named in a request must be one this user may use (else someone's own number could be used) */
function assertNumber(user, accountId) {
  if (!accountId) return; // none: the company's number, as from Tally
  if (!accounts.exists(accountId)) throw new Error('That WhatsApp number does not exist any more.');
  if (user.role !== 'admin' && !accounts.levelFor(user, Number(accountId))) throw new Error('You do not have access to this WhatsApp number');
}
r.post('/share', wrap(async (req, res) => { assertNumber(req.user, req.body.accountId); res.json(await share.share(req.body, req.user.id)); }));
r.post('/share/bulk', wrap(async (req, res) => {
  const results = [];
  for (const item of (Array.isArray(req.body.items) ? req.body.items : []).slice(0, 500)) {
    try { assertNumber(req.user, item?.accountId); results.push({ ok: true, item, msg: await share.share(item, req.user.id) }); }
    catch (e) { results.push({ ok: false, item, error: e.message }); }
  }
  res.json(results);
}));

// ---- Inbox ----
// a chat is only open to those who may see its number (and, for 'assigned' access, the chat itself)
r.use('/conversations/:id', (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  if (!db.prepare('SELECT 1 FROM conversations WHERE id=?').get(req.params.id)) return res.status(404).json({ error: 'Chat not found' });
  return accounts.canConv(req.user, req.params.id) ? next() : res.status(403).json({ error: 'You do not have access to this chat' });
});
r.get('/conversations', (req, res) => {
  const { filter = 'all', status = 'open', q = '', label = '', account = '', id = '' } = req.query;
  const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 20000);
  const vis = accounts.convWhere(req.user);
  const where = [vis.sql]; const args = [...vis.args];
  if (account) { where.push('cv.account_id=?'); args.push(Number(account)); }
  if (id) { where.push('cv.id=?'); args.push(Number(id)); }
  if (status !== 'all') { where.push('cv.status=?'); args.push(status); }
  if (filter === 'mine') { where.push('cv.assigned_to=?'); args.push(req.user.id); }
  if (filter === 'unassigned') where.push('cv.assigned_to IS NULL');
  if (q) { where.push('(c.name LIKE ? OR c.phone LIKE ? OR c.ledger LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (label) { where.push("(',' || cv.labels || ',') LIKE ?"); args.push(`%,${label},%`); }
  const rows = db.prepare(`SELECT cv.*, c.name, c.phone, c.jid, c.ledger, c.type, c.opted_out, u.name assignee, a.name account_name, a.kind account_kind,
    (c.jid LIKE '%@g.us') is_group
    FROM conversations cv JOIN contacts c ON c.id=cv.contact_id LEFT JOIN users u ON u.id=cv.assigned_to LEFT JOIN wa_accounts a ON a.id=cv.account_id
    WHERE ${where.join(' AND ')} ORDER BY cv.last_at DESC LIMIT ?`).all(...args, limit);
  // Tally messages only: the preview, time and unread count come from what they may read, not from the whole chat
  const tallyIds = new Set(accounts.tallyOnly(req.user));
  if (tallyIds.size) {
    const lastOf = db.prepare(`SELECT m.body, m.kind, m.file_name, m.created_at, m.direction FROM messages m WHERE m.conversation_id=?
      AND (${accounts.TALLY_MSG('m')} OR m.sent_by=? OR ${accounts.REPLY_MSG('m')}) ORDER BY m.created_at DESC, m.id DESC LIMIT 1`);
    for (const cv of rows) {
      if (!tallyIds.has(cv.account_id)) continue;
      const m = lastOf.get(cv.id, req.user.id);
      cv.last_message = m ? (m.kind === 'document' ? `📄 ${m.file_name || 'Document'}` : String(m.body || '').slice(0, 120)) : '';
      cv.last_at = m ? m.created_at : cv.last_at; cv.tally_only = 1;
      if (!accounts.hasTally(cv.id)) cv.unread = 0; // only their own messages there: the customer's are not shown
    }
    rows.sort((x, y) => String(y.last_at || '').localeCompare(String(x.last_at || '')));
  }
  res.json(rows);
});
r.get('/conversations/:id/messages', (req, res) => {
  // Tally-only members read the customer's replies in chats with a Tally message; elsewhere unread stays for the others
  const accId = db.prepare('SELECT account_id FROM conversations WHERE id=?').get(req.params.id)?.account_id;
  if (!accounts.tallyOnly(req.user).includes(accId) || accounts.hasTally(req.params.id)) db.prepare('UPDATE conversations SET unread=0 WHERE id=?').run(req.params.id);
  // newest `limit` messages (default 500; the Inbox asks for more with "Load earlier messages"), oldest first
  const mv = accounts.msgWhere(req.user); const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 100000);
  res.json(db.prepare(`SELECT * FROM (SELECT m.*, u.name sender FROM messages m JOIN conversations cv ON cv.id=m.conversation_id LEFT JOIN users u ON u.id=m.sent_by
    WHERE m.conversation_id=? AND ${mv.sql} ORDER BY m.created_at DESC, m.id DESC LIMIT ?) ORDER BY created_at, id`).all(req.params.id, ...mv.args, limit));
});
r.post('/conversations/:id/assign', (req, res) => {
  const uid = req.body.userId ? Number(req.body.userId) : null;
  if (uid && !db.prepare('SELECT 1 FROM users WHERE id=? AND active=1').get(uid)) return res.status(400).json({ error: 'That team member does not exist or is disabled.' });
  db.prepare('UPDATE conversations SET assigned_to=? WHERE id=?').run(uid, req.params.id);
  if (uid) inbox.notify(uid, 'Chat assigned to you', `${req.user.name} assigned you a conversation`);
  inbox.emitTo(['admins', ...accountRooms(req.params.id), ...(uid ? [`user:${uid}`] : [])], 'conversation', { id: Number(req.params.id) });
  res.json({ ok: true });
});
const accountRooms = (convId) => { const a = db.prepare('SELECT account_id FROM conversations WHERE id=?').get(convId)?.account_id; return a ? inbox.accRooms(a) : []; };
r.post('/conversations/:id/labels', (req, res) => {
  const list = [...new Set((Array.isArray(req.body.labels) ? req.body.labels : []).map((x) => String(x).replace(/,/g, ' ').trim().slice(0, 40)).filter(Boolean))].slice(0, 10);
  db.prepare('UPDATE conversations SET labels=? WHERE id=?').run(list.join(','), req.params.id);
  inbox.emitConv(Number(req.params.id), 'conversation', { id: Number(req.params.id) });
  res.json({ ok: true, labels: list });
});
r.post('/contacts/opt-out', wrap(async (req, res) => { require('./campaigns').setOptOut(req.body.phone, !!req.body.out); res.json({ ok: true }); }));

// ---- Campaigns (broadcasts), saved message templates ----
const campaigns = require('./campaigns');
r.get('/msg-templates', (req, res) => res.json(campaigns.listTemplates()));
r.post('/msg-templates', auth.requireAdmin, wrap(async (req, res) => res.json(campaigns.saveTemplate(req.body))));
r.delete('/msg-templates/:id', auth.requireAdmin, (req, res) => { campaigns.deleteTemplate(Number(req.params.id)); res.json({ ok: true }); });
r.get('/tally/groups', wrap(async (req, res) => {
  const ls = await tally.getLedgers();
  const n = {}; for (const l of ls) for (const g of new Set([l.group, l.primaryGroup].filter(Boolean))) n[g] = (n[g] || 0) + 1;
  res.json(Object.entries(n).map(([name, count]) => ({ name, count })).sort((a, b) => (/sundry/i.test(b.name) - /sundry/i.test(a.name)) || a.name.localeCompare(b.name)));
}));
r.post('/campaigns/estimate', wrap(async (req, res) => {
  const { list, skipped } = await campaigns.resolveAudience(req.body.audience || {});
  res.json({ count: list.length, skipped: skipped.length, skippedList: skipped.slice(0, 50), sample: list.slice(0, 3) });
}));
r.get('/campaigns', (req, res) => res.json(campaigns.list()));
r.post('/campaigns', auth.requireAdmin, wrap(async (req, res) => {
  const c = await campaigns.create({ ...req.body, userId: req.user.id });
  res.json(req.body.launch ? campaigns.launch(c.id) : c);
}));
r.get('/campaigns/:id', (req, res) => { const c = campaigns.get(Number(req.params.id)); if (!c) return res.status(404).json({ error: 'Not found' }); res.json({ ...c, recipients: campaigns.recipients(c.id) }); });
r.get('/campaigns/:id/report.csv', (req, res) => {
  const c = campaigns.get(Number(req.params.id)); if (!c) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="campaign-${c.id}.csv"`);
  res.send('﻿' + campaigns.csv(c.id)); // BOM: Excel opens the names correctly
});
r.post('/campaigns/:id/:act', auth.requireAdmin, wrap(async (req, res) => {
  const id = Number(req.params.id); const act = req.params.act;
  if (act === 'launch') return res.json(campaigns.launch(id));
  if (act === 'pause') return res.json(campaigns.pause(id));
  if (act === 'cancel') return res.json(campaigns.cancel(id));
  throw new Error('Unknown action');
}));
r.delete('/campaigns/:id', auth.requireAdmin, wrap(async (req, res) => { campaigns.remove(Number(req.params.id)); res.json({ ok: true }); }));

r.post('/conversations/:id/status', (req, res) => {
  db.prepare('UPDATE conversations SET status=? WHERE id=?').run(req.body.status === 'closed' ? 'closed' : 'open', req.params.id);
  inbox.emitConv(Number(req.params.id), 'conversation', { id: Number(req.params.id) });
  res.json({ ok: true });
});
r.post('/messages/send', wrap(async (req, res) => {
  let jid; let accountId = accounts.pick(req.body.accountId);
  if (req.body.conversationId) {
    if (!accounts.canConv(req.user, req.body.conversationId)) throw new Error('You do not have access to this chat');
    const cv = db.prepare('SELECT c.jid, cv.account_id FROM conversations cv JOIN contacts c ON c.id=cv.contact_id WHERE cv.id=?').get(req.body.conversationId);
    jid = cv?.jid; accountId = cv?.account_id || accountId;
  } else if (!accounts.levelFor(req.user, accountId)) throw new Error('You do not have access to this WhatsApp number');
  if (!String(req.body.text || '').trim()) throw new Error('Write a message first');
  if (String(req.body.text).length > 20000) throw new Error('The message is too long (at most 20,000 characters).');
  res.json(await wa.send({ accountId, jid, phone: req.body.phone, text: req.body.text, userId: req.user.id, contactName: req.body.name }));
}));
// ---- History (everything sent) ----
r.get('/history', (req, res) => {
  const { q = '', docType = '', status = '', limit = 200 } = req.query;
  const vis = accounts.convWhere(req.user);
  // sent from the connector (messages typed on the phone itself are in the chats, not in this log)
  const mv = accounts.msgWhere(req.user);
  const where = ["m.direction='out'", "(m.meta IS NULL OR json_extract(m.meta, '$.source') IS NOT 'phone')", vis.sql, mv.sql]; const args = [...vis.args, ...mv.args];
  if (docType === 'text') where.push('m.doc_type IS NULL');
  else if (docType) { where.push('m.doc_type=?'); args.push(docType); }
  if (status) { where.push('m.status=?'); args.push(status); }
  if (q) { where.push('(c.name LIKE ? OR c.phone LIKE ? OR m.doc_ref LIKE ? OR m.party LIKE ? OR m.doc_vtype LIKE ?)'); args.push(...Array(5).fill(`%${q}%`)); }
  res.json(db.prepare(`SELECT m.id, m.kind, m.doc_type, m.doc_vtype, m.doc_ref, m.file_name, m.status, m.created_at, m.meta IS NOT NULL can_resend,
    m.conversation_id, m.error, json_extract(m.meta, '$.source') source, COALESCE(m.party, c.name) party, c.phone, c.jid, u.name sender, substr(m.body,1,140) body
    FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id LEFT JOIN users u ON u.id=m.sent_by
    WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT ?`).all(...args, Math.min(Math.max(Number(limit) || 200, 1), 5000)));
});
r.post('/history/:id/resend', wrap(async (req, res) => {
  const m = db.prepare('SELECT m.meta, c.phone, cv.id conv FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id WHERE m.id=?').get(req.params.id);
  if (m && !accounts.canConv(req.user, m.conv)) throw new Error('You do not have access to this chat');
  if (!m?.meta || JSON.parse(m.meta).source === 'phone') throw new Error('This message cannot be resent');
  const meta = JSON.parse(m.meta);
  assertNumber(req.user, meta.accountId);
  res.json(await share.share({ ...meta, phone: m.phone }, req.user.id));
}));

// ---- Contact profile (Tally info beside the chat) ----
function last10(p) { return String(p || '').replace(/[^0-9]/g, '').slice(-10); }
// WhatsApp hides some numbers behind an internal id (jid ending @lid, e.g. 151440697860134@lid): that is not a phone number
// (when WhatsApp told the real number behind a hidden id, that number is kept in phone and used)
const realPhone = (c) => (c && (/@s\.whatsapp\.net$/.test(c.jid || '') || (/@lid$/.test(c.jid || '') && c.phone && !String(c.jid).startsWith(c.phone + '@'))) ? c.phone : null);
r.get('/conversations/:id/profile', wrap(async (req, res) => {
  const c = db.prepare('SELECT c.* FROM conversations cv JOIN contacts c ON c.id=cv.contact_id WHERE cv.id=?').get(req.params.id);
  if (!c) throw new Error('Not found');
  let ledger = null, vouchers = [], outstanding = null, tallyError = null;
  try {
    if (!c.ledger && realPhone(c)) {
      const saved = db.prepare('SELECT ledger, phone FROM ledger_phones').all().find((x) => last10(x.phone) === last10(c.phone));
      const match = saved ? { name: saved.ledger } : (await tally.getLedgers()).find((l) => l.phone && last10(l.phone) === last10(c.phone));
      if (match) { db.prepare('UPDATE contacts SET ledger=? WHERE id=?').run(match.name, c.id); c.ledger = match.name; }
    }
    if (c.ledger) {
      ledger = await tally.getLedger(c.ledger);
      vouchers = (await tally.getVouchers({ party: c.ledger })).slice(0, 8);
      outstanding = (await tally.getOutstanding()).find((o) => o.party === c.ledger) || null;
      const info = sentInfo('voucher', vouchers.map((v) => v.number));
      vouchers = vouchers.map((v) => ({ ...v, sent: info[v.number] || null }));
    }
  } catch (e) { tallyError = e.message; }
  const mv = accounts.msgWhere(req.user);
  const stats = db.prepare(`SELECT COUNT(*) total, SUM(m.direction='out' AND m.doc_type IS NOT NULL) docs FROM messages m JOIN conversations cv ON cv.id=m.conversation_id
    WHERE m.conversation_id=? AND ${mv.sql}`).get(req.params.id, ...mv.args);
  res.json({ contact: c, ledger, vouchers, outstanding, stats, tallyError });
}));
// the real number of a chat whose number WhatsApp hides (contact jid "...@lid"): typed by an admin, e.g. from the customer
r.post('/conversations/:id/phone', auth.requireAdmin, (req, res) => {
  const c = db.prepare('SELECT c.id, c.jid FROM conversations cv JOIN contacts c ON c.id=cv.contact_id WHERE cv.id=?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  if (!/@lid$/.test(c.jid)) return res.status(400).json({ error: 'This chat already shows its real number.' });
  let d = String(req.body.phone || '').replace(/\D/g, ''); if (d.length === 10) d = '91' + d;
  if (!/^\d{10,15}$/.test(d)) return res.status(400).json({ error: 'Enter the mobile number with country code, e.g. 919876543210.' });
  inbox.realPhone(c.jid, d);
  res.json({ ok: true, phone: d });
});
r.post('/conversations/:id/link', (req, res) => {
  const c = db.prepare('SELECT cv.contact_id, c.phone, c.jid FROM conversations cv JOIN contacts c ON c.id=cv.contact_id WHERE cv.id=?').get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  db.prepare('UPDATE contacts SET ledger=? WHERE id=?').run(req.body.ledger || null, c.contact_id);
  if (req.body.ledger && realPhone(c)) share.rememberPhone(req.body.ledger, c.phone);
  res.json({ ok: true });
});
/** Number to use for a new chat: the one asked for (if the user may use it), else the main number, else their first number */
function accountFor(req) {
  const asked = Number(req.body?.accountId || req.query?.accountId) || 0;
  const mine = accounts.forUser(req.user);
  if (asked) { if (!mine.some((a) => a.id === asked)) throw new Error('You do not have access to this WhatsApp number'); return asked; }
  const d = accounts.defaultId();
  if (mine.some((a) => a.id === d)) return d;
  if (!mine.length) throw new Error('You do not have access to any WhatsApp number. Ask an admin.');
  return mine[0].id;
}
r.get('/conversations/by-ledger', wrap(async (req, res) => {
  const name = req.query.ledger;
  const vis = accounts.convWhere(req.user);
  const existing = db.prepare(`SELECT cv.id FROM contacts c JOIN conversations cv ON cv.contact_id=c.id WHERE c.ledger=? AND ${vis.sql}
    ORDER BY cv.account_id=? DESC, cv.last_at DESC`).get(name, ...vis.args, accounts.defaultId());
  if (existing) return res.json({ id: existing.id });
  const accountId = accountFor(req);
  const l = await tally.getLedger(name);
  const phone = l?.phone || share.savedPhone(name);
  if (!phone) return res.json({ id: null, needsPhone: true, ledger: name });
  const { conversation } = inbox.upsertContact(inbox.jidFromPhone(phone), { name, ledger: name }, accountId);
  res.json({ id: conversation.id });
}));
r.post('/conversations/start', wrap(async (req, res) => {
  const jid = inbox.jidFromPhone(req.body.phone);
  if (!jid) throw new Error('Enter a valid number');
  const accountId = accountFor(req);
  const { conversation } = inbox.upsertContact(jid, { name: req.body.name || null, ledger: req.body.ledger || null }, accountId);
  if (!accounts.canConv(req.user, conversation.id)) { // 'assigned' access: a chat they start becomes theirs
    db.prepare('UPDATE conversations SET assigned_to=? WHERE id=? AND assigned_to IS NULL').run(req.user.id, conversation.id);
  }
  if (req.body.ledger) share.rememberPhone(req.body.ledger, req.body.phone);
  res.json({ id: conversation.id });
}));

// ---- Subscription (Licentic) ----
const licence = require('./licence');
r.get('/license', (req, res) => res.json(licence.status()));
r.post('/license/check', wrap(async (req, res) => res.json(await licence.check({ force: true }))));
r.post('/license/login', auth.requireAdmin, wrap(async (req, res) => {
  const { email, password, code, mfaToken } = req.body;
  if (!mfaToken && (!email || !password)) throw new Error('Enter your Licentic email and password');
  res.json(await licence.login(email, password, code, mfaToken));
}));
r.post('/license/register', auth.requireAdmin, wrap(async (req, res) => {
  const { name, mobile, email } = req.body;
  if (!name || !email || !/^\d{10}$/.test(String(mobile || '').replace(/\D/g, '').slice(-10))) throw new Error('Enter your name, email and 10-digit mobile number');
  res.json(await licence.register({ name: String(name).trim(), mobile: String(mobile).replace(/\D/g, '').slice(-10), email }));
}));
r.post('/license/logout', auth.requireAdmin, wrap(async (req, res) => res.json(await licence.logout())));
r.get('/license/plans', wrap(async (req, res) => res.json(await licence.plans())));
// buy more users / WhatsApp numbers on this licence without leaving the dashboard (Licentic "Add more" + Razorpay Checkout)
r.get('/license/extras', auth.requireAdmin, wrap(async (req, res) => res.json(await licence.extras())));
r.post('/license/extras/order', auth.requireAdmin, wrap(async (req, res) => {
  const slug = String(req.body.slug || ''); const add = Math.floor(Number(req.body.add));
  if (!/^[a-z0-9_-]{1,60}$/.test(slug) || !(add >= 1 && add <= 100)) throw new Error('Choose what to add and how many (1 to 100).');
  res.json(await licence.orderExtra(slug, add));
}));
r.post('/license/extras/verify', auth.requireAdmin, wrap(async (req, res) => {
  const p = req.body || {}; const ok = (v) => typeof v === 'string' && /^[A-Za-z0-9_]{6,100}$/.test(v);
  if (!ok(p.razorpay_order_id) || !ok(p.razorpay_payment_id) || !ok(p.razorpay_signature)) throw new Error('The payment answer is incomplete.');
  res.json(await licence.verifyExtra(p));
}));

// ---- Support tickets (go to Licentic's Customer Support, source TALLY) ----
const TICKET_TYPES = ['TECHNICAL_SUPPORT', 'BUG_REPORT', 'BILLING_QUESTION', 'FEATURE_REQUEST', 'SALES_INQUIRY', 'DEMO_REQUEST', 'ENTERPRISE_CUSTOM_PLAN', 'OTHER'];
const ticketList = () => db.prepare('SELECT t.*, u.name by_name FROM tickets t LEFT JOIN users u ON u.id=t.created_by ORDER BY t.id DESC LIMIT 100').all()
  .map((t) => ({ ...t, replies: JSON.parse(t.replies || '[]') }));
r.get('/support/tickets', wrap(async (req, res) => {
  let syncError = '';
  if (req.query.sync !== '0') {
    try { await Promise.race([licence.syncTickets(), new Promise((_, rej) => setTimeout(() => rej(new Error('Licentic is slow to answer; showing saved status.')), 8000))]); } catch (e) { syncError = e.message; }
  }
  res.json({ tickets: ticketList(), signedIn: licence.status().signedIn, syncError });
}));
r.post('/support/tickets/:id/reply', wrap(async (req, res) => {
  const t = db.prepare('SELECT * FROM tickets WHERE id=?').get(req.params.id);
  if (!t || !t.remote_id) throw new Error('This ticket has not reached support yet. Press Retry first.');
  const message = String(req.body.message || '').trim();
  if (!message) throw new Error('Write your reply first');
  const remote = await licence.replyTicket(t.remote_id, message);
  db.prepare('UPDATE tickets SET status=?, replies=?, updated_at=? WHERE id=?').run(remote.status || t.status, JSON.stringify(remote.replies || []), remote.updatedAt || null, t.id);
  res.json({ ok: true });
}));
/** Saves a ticket and sends it to support (Licentic); throws "Saved, but not delivered" when Licentic cannot be reached */
async function newTicket(userId, { type, subject, message, attach = true }) {
  const b = settings.get('business'); const lic = licence.status(); const me = db.prepare('SELECT name, email FROM users WHERE id=?').get(userId) || {};
  if (attach) { // system details help support answer faster
    const s = wa.getState();
    const jobsFailed = db.prepare("SELECT label, error FROM jobs WHERE status='failed' ORDER BY id DESC LIMIT 3").all();
    message += `\n\n--- System details (added by the connector) ---\nVersion: ${require('../package.json').version}\nWhatsApp: ${s.status}${s.error ? ' (' + s.error + ')' : ''}\nTally company: ${tally.currentCompany() || '-'}`
      + `\nPlan: ${lic.plan || '-'} (${lic.active ? 'active' : lic.reason}), till ${lic.endText || '-'}`
      + (jobsFailed.length ? `\nRecent failures: ${jobsFailed.map((j) => `${j.label}: ${j.error}`).join(' | ')}` : '');
  }
  const row = db.prepare('INSERT INTO tickets (type, subject, message, created_by) VALUES (?,?,?,?)').run(type, subject, message, userId);
  try {
    const t = await licence.submitTicket({ fullName: lic.name || me.name || b.name || 'Customer', email: lic.email || b.email || me.email, phoneNumber: b.phone || '',
      companyName: b.name || '', inquiryType: type, subject, message });
    db.prepare('UPDATE tickets SET remote_id=?, ref=?, status=?, error=NULL WHERE id=?').run(String(t.ticketId || t._id || ''), t.reference || null, t.status || 'OPEN', row.lastInsertRowid);
  } catch (e) {
    db.prepare("UPDATE tickets SET status='NOT_SENT', error=? WHERE id=?").run(e.message, row.lastInsertRowid);
    throw new Error(`Saved, but not delivered to support yet: ${e.message}`);
  }
  return db.prepare('SELECT * FROM tickets WHERE id=?').get(row.lastInsertRowid);
}
r.post('/support/tickets', wrap(async (req, res) => {
  const type = TICKET_TYPES.includes(req.body.type) ? req.body.type : 'TECHNICAL_SUPPORT';
  const subject = String(req.body.subject || '').trim(); const message = String(req.body.message || '').trim();
  if (!subject || !message) throw new Error('Enter a subject and describe the problem');
  res.json(await newTicket(req.user.id, { type, subject, message, attach: req.body.attach !== false }));
}));
r.post('/support/tickets/:id/retry', wrap(async (req, res) => {
  const t = db.prepare('SELECT * FROM tickets WHERE id=?').get(req.params.id);
  if (!t) throw new Error('Ticket not found');
  const b = settings.get('business'); const lic = licence.status(); const me = db.prepare('SELECT name, email FROM users WHERE id=?').get(req.user.id) || {};
  const r2 = await licence.submitTicket({ fullName: lic.name || me.name || b.name || 'Customer', email: lic.email || b.email || me.email, phoneNumber: b.phone || '', companyName: b.name || '', inquiryType: t.type, subject: t.subject, message: t.message });
  db.prepare('UPDATE tickets SET remote_id=?, ref=?, status=?, error=NULL WHERE id=?').run(String(r2.ticketId || ''), r2.reference || null, r2.status || 'OPEN', t.id);
  res.json({ ok: true });
}));

// ---- Settings ----
r.get('/settings', (req, res) => res.json(settings.all()));
r.put('/settings/:key', auth.requireAdmin, wrap(async (req, res) => {
  const key = req.params.key;
  if (!settings.DEFAULTS[key]) throw new Error('Unknown setting');
  if (key === 'quickReplies' && req.user.role !== 'admin') throw new Error('Admin only');
  const before = settings.get('automation');
  if (key === 'automation' && req.body.ageingSlabs !== undefined) req.body.ageingSlabs = require('./ageing').parseSlabs(Array.isArray(req.body.ageingSlabs) ? req.body.ageingSlabs.join(',') : req.body.ageingSlabs);
  if (key === 'limits') {
    const n = (v, d) => Math.max(0, Math.floor(Number(v ?? d)) || 0);
    req.body = { gapSeconds: Math.max(1, n(req.body.gapSeconds, 4)), perHour: n(req.body.perHour, 60), newPerDay: n(req.body.newPerDay, 0), campaigns: req.body.campaigns !== false };
  }
  const saved = settings.set(key, req.body);
  if (key === 'limits') require('./campaigns').kick();
  if (key === 'automation' && ((!before.autoSend && saved.autoSend) || (!before.receiptThanks && saved.receiptThanks))) await automation.baseline();
  res.json(saved);
}));
r.get('/templates/preview', wrap(async (req, res) => {
  const t = settings.get('templates')[req.query.key] || '';
  res.json({ text: share.fill(t, { party: 'Sharma Traders', type: 'Sales', number: 'INV-101', date: '20 Nov 2026', amount: '₹49,560.00', balance: '₹64,560.00 Dr',
    payment: '💳 Pay online: https://rzp.io/l/abc\n📱 UPI: *' + (settings.get('business').upiId || 'yourname@upi') + '*', bills: 'Pending bills:\n• INV-087 (10 Oct 2026, due 09 Nov 2026) – ₹15,000.00 – *26 days overdue*', ageing: '16-30 days overdue: ₹15,000',
    business: settings.get('business').name, report: 'Balance Sheet', period: ' for Apr 2026 to Dec 2026' }) });
}));

// ---- Automation ----
r.get('/automation/status', (req, res) => res.json({ ...automation.status, settings: settings.get('automation') }));
r.post('/automation/poll', auth.requireAdmin, wrap(async (req, res) => res.json(await automation.pollVouchers({ force: true }))));
r.post('/automation/reminders', auth.requireAdmin, wrap(async (req, res) => res.json(await automation.runReminders({ force: true }))));
r.get('/automation/summary-preview', wrap(async (req, res) => res.json({ text: await automation.buildSummary() })));
r.post('/automation/owner-summary', auth.requireAdmin, wrap(async (req, res) => res.json(await automation.runOwnerSummary({ force: true }))));
r.post('/automation/monthly', auth.requireAdmin, wrap(async (req, res) => res.json(await automation.runMonthlyStatements({ force: true }))));
// send all of a day's vouchers (not sent yet) now; body: { date?, types? }
r.post('/automation/send-day', auth.requireAdmin, wrap(async (req, res) => {
  const bulk = require('./bulk');
  const out = await bulk.queueDay({ date: req.body.date || undefined, types: req.body.types || settings.get('automation').dailySendTypes, pay: settings.get('automation').includePayment });
  res.json({ ...out, message: bulk.summary(out) });
}));
r.get('/limits', (req, res) => {
  const limits = require('./limits');
  const numbers = require('./accounts').forUser(req.user).map((a) => ({ name: require('./accounts').get(a.id)?.name, ...limits.status(a.id) }));
  res.json({ ...wa.limitStatus(), numbers, tiers: limits.TIERS });
});

// ---- Companies: which Tally companies use WhatsApp, their names on messages and their own automation ----
r.get('/companies', wrap(async (req, res) => {
  const companies = require('./companies');
  let open = [];
  try { open = await tally.getCompanies(); open.forEach(companies.remember); } catch { /* Tally offline: list the known ones */ }
  const c = companies.cfg();
  const sn = companies.serialInfo();
  const serialOf = (name) => Object.entries(sn.all).find(([, list]) => list.includes(name))?.[0] || '';
  res.json({ mode: c.mode, tallyNumber: c.tallyNumber === 'choose' ? 'choose' : 'company', serial: sn, numbers: accounts.list().filter((a) => a.kind === 'company').map((a) => ({ id: a.id, name: a.name, is_default: a.is_default })),
    list: [...new Set([...c.known, ...open])].map((name) => ({
      name, open: open.includes(name), enabled: companies.isEnabled(name), profile: companies.profile(name), serial: serialOf(name), accountId: accounts.forCompany(name),
    })) });
}));
r.put('/companies', auth.requireAdmin, wrap(async (req, res) => {
  const companies = require('./companies');
  const c = companies.cfg();
  const list = Array.isArray(req.body.list) ? req.body.list : [];
  const profiles = { ...c.profiles };
  for (const x of list) {
    if (!x.name) continue;
    const p = { ...(x.profile || {}) };
    // the WhatsApp number this company sends from: a Company number, or none (= the main number)
    if ('accountId' in p) { const a = accounts.get(p.accountId); p.accountId = a && a.kind === 'company' && !a.is_default ? a.id : null; }
    profiles[x.name] = { ...(profiles[x.name] || {}), ...p };
  }
  const known = [...new Set([...c.known, ...list.map((x) => x.name).filter(Boolean)])];
  const mode = req.body.mode === 'selected' ? 'selected' : 'all';
  // Tally: always send from the company's number, or choose the number on the Send on WhatsApp screen
  const tallyNumber = req.body.tallyNumber === undefined ? c.tallyNumber || 'company' : req.body.tallyNumber === 'choose' ? 'choose' : 'company';
  companies.save({ ...c, mode, tallyNumber, known, enabled: list.filter((x) => x.enabled).map((x) => x.name), profiles });
  res.json({ ok: true });
}));
// ---- Tally users and the WhatsApp numbers each may send from (they appear when they use WhatsApp from Tally) ----
r.get('/tally-users', auth.requireAdmin, (req, res) => {
  const tu = require('./tallyusers');
  res.json({ enabled: tu.enabled(), users: tu.list(), numbers: accounts.list().map((a) => ({ id: a.id, name: a.name, kind: a.kind, owner_name: a.owner_name, is_default: a.is_default })) });
});
r.put('/tally-users/rule', auth.requireAdmin, (req, res) => {
  const companies = require('./companies');
  companies.save({ ...companies.cfg(), tallyUserRule: req.body.on ? 'on' : 'off' });
  res.json({ ok: true, enabled: !!req.body.on });
});
r.post('/tally-users', auth.requireAdmin, wrap(async (req, res) => res.json({ name: require('./tallyusers').add(req.body.name) })));
r.put('/tally-users/:name', auth.requireAdmin, wrap(async (req, res) => { require('./tallyusers').setNumbers(req.params.name, req.body.numbers); res.json({ ok: true }); }));
r.delete('/tally-users/:name', auth.requireAdmin, (req, res) => { require('./tallyusers').remove(req.params.name); res.json({ ok: true }); });

// a party's extra WhatsApp numbers (documents go to these as well as the ledger's Mobile No.)
r.get('/ledger-extra', (req, res) => res.json({ ledger: req.query.ledger, phones: share.savedExtra(req.query.ledger) }));
r.post('/ledger-extra', wrap(async (req, res) => { share.saveExtra(req.body.ledger, req.body.phones || ''); res.json({ ok: true, phones: share.savedExtra(req.body.ledger) }); }));

r.get('/stats', (req, res) => {
  const s = (sql) => db.prepare(sql).get().n;
  const vis = accounts.convWhere(req.user);
  const v = (sql) => db.prepare(sql.replace('$VIS', vis.sql)).get(...vis.args).n;
  const mv = accounts.msgWhere(req.user); const tIds = accounts.tallyOnly(req.user);
  res.json({
    // times are stored in UTC: "today" is the local day (TZ), not the UTC day
    sentToday: s("SELECT COUNT(*) n FROM messages WHERE direction='out' AND created_at >= datetime('now','localtime','start of day','utc')"),
    docsToday: s("SELECT COUNT(*) n FROM messages WHERE kind='document' AND direction='out' AND created_at >= datetime('now','localtime','start of day','utc')"),
    openChats: v("SELECT COUNT(*) n FROM conversations cv WHERE cv.status='open' AND $VIS"),
    unread: v(`SELECT COALESCE(SUM(${tIds.length ? `CASE WHEN cv.account_id IN (${tIds.join(',')}) AND NOT ${accounts.HAS_TALLY('cv')} THEN 0 ELSE cv.unread END` : 'cv.unread'}),0) n FROM conversations cv WHERE $VIS`),
    delivery: db.prepare("SELECT status, COUNT(*) n FROM messages WHERE direction='out' GROUP BY status").all(),
    remindersWeek: s("SELECT COUNT(*) n FROM messages WHERE doc_type='reminder' AND created_at >= date('now','-7 day')"),
    recent: db.prepare(`SELECT m.id, m.doc_type, m.doc_ref, m.doc_vtype, m.status, m.created_at, COALESCE(m.party, c.name, c.phone) party, m.conversation_id
      FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id
      WHERE m.direction='out' AND (m.meta IS NULL OR json_extract(m.meta, '$.source') IS NOT 'phone') AND ${vis.sql} AND ${mv.sql} ORDER BY m.id DESC LIMIT 8`).all(...vis.args, ...mv.args),
    onboarding: {
      whatsapp: wa.isConnected(),
      business: !!(settings.raw('business')),
      plan: licence.status().active,
      firstSend: s("SELECT COUNT(*) n FROM messages WHERE direction='out'") > 0,
      tdl: settings.raw('tdlDownloaded') === 'true',
    },
  });
});

// ---- Notifications ----
// for everyone, for this user, or about a chat on a number this user can see
const notifWhere = (user) => {
  const vis = accounts.forUser(user);
  const full = vis.filter((a) => a.scope !== 'tally').map((a) => a.id);
  const tally = vis.filter((a) => a.scope === 'tally').map((a) => a.id); // chat-message notifications are not for them
  return `(user_id=? OR (user_id IS NULL AND (account_id IS NULL${full.length ? ` OR account_id IN (${full.join(',')})` : ''}${tally.length ? ` OR (account_id IN (${tally.join(',')}) AND chat=0)` : ''})))`;
};
r.get('/notifications', (req, res) => res.json(db.prepare(
  `SELECT * FROM notifications WHERE ${notifWhere(req.user)} ORDER BY id DESC LIMIT 50`).all(req.user.id)));
r.post('/notifications/read', (req, res) => {
  db.prepare(`UPDATE notifications SET read=1 WHERE ${notifWhere(req.user)}`).run(req.user.id);
  res.json({ ok: true });
});

// ---- Team ----
r.get('/users', (req, res) => res.json(db.prepare(`SELECT u.id,u.name,u.email,u.role,u.active,u.last_login,
  (SELECT COUNT(*) FROM conversations WHERE assigned_to=u.id AND status='open') open_chats,
  (SELECT COUNT(*) FROM messages WHERE sent_by=u.id) sent FROM users u ORDER BY u.id`).all()
  .map((u) => ({ ...u, overPlan: !!(u.active && licence.userLimit(u.id)) })))); // beyond the paid users: cannot sign in
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const activeAdmins = () => db.prepare("SELECT COUNT(*) n FROM users WHERE role='admin' AND active=1").get().n;
r.post('/users', auth.requireAdmin, wrap(async (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 80); const email = String(req.body.email || '').trim().toLowerCase();
  const { password, role } = req.body;
  if (!name || !email || !password) throw new Error('Enter the name, email and a first password.');
  if (!EMAIL_RE.test(email) || email.length > 254) throw new Error('Enter a valid email address (it is their login).');
  const bad = auth.passwordProblem(password, email); if (bad) throw new Error('Password: ' + bad);
  if (db.prepare('SELECT 1 FROM users WHERE lower(email)=?').get(email)) throw new Error('A user with this email already exists. Enable that user in the list instead.');
  licence.assertUserSeat(); // only as many active users as the plan pays for
  // a password chosen by the admin is temporary: the new member sets their own at the first sign-in
  const x = db.prepare('INSERT INTO users (name,email,password,role,must_change) VALUES (?,?,?,?,1)')
    .run(name, email, bcrypt.hashSync(String(password), 10), role === 'admin' ? 'admin' : 'agent');
  // like before several numbers existed: a new member sees the main number's unassigned chats and their own
  // (change it in Settings > WhatsApp numbers > Who can see)
  if (role !== 'admin') accounts.setAccess(accounts.defaultId(), [{ userId: x.lastInsertRowid, level: 'assigned' }]);
  console.log(`[team] ${req.user.name || req.user.id} added ${role === 'admin' ? 'admin' : 'member'} "${email}"`);
  res.json({ id: x.lastInsertRowid });
}));
r.patch('/users/:id', (req, res, next) => (req.user.role === 'admin' || (Number(req.params.id) === req.user.id && Object.keys(req.body).every((k) => k === 'password')) ? next() : res.status(403).json({ error: 'Admin only' })), wrap(async (req, res) => {
  const { role, active, password } = req.body;
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(req.params.id);
  if (!target) return res.status(404).json({ error: 'User not found' });
  const self = target.id === req.user.id;
  const name = req.body.name === undefined ? undefined : String(req.body.name).trim().slice(0, 80);
  if (name === '') throw new Error('Enter a name.');
  // never leave the connector without an admin who can sign in
  const losesAdmin = target.role === 'admin' && target.active && ((role !== undefined && role !== 'admin') || (active !== undefined && !active));
  if (losesAdmin && self) throw new Error('You cannot remove your own admin access or disable yourself. Ask another admin.');
  if (losesAdmin && activeAdmins() <= 1) throw new Error('This is the only admin. Make another member admin first.');
  if (active && !target.active) licence.assertUserSeat(); // re-enabling takes a paid place
  if (name !== undefined) db.prepare('UPDATE users SET name=? WHERE id=?').run(name, target.id);
  if (role !== undefined) db.prepare('UPDATE users SET role=? WHERE id=?').run(role === 'admin' ? 'admin' : 'agent', target.id);
  if (active !== undefined) db.prepare('UPDATE users SET active=? WHERE id=?').run(active ? 1 : 0, target.id);
  if (role !== undefined || active !== undefined) {
    inbox.syncRooms(); // what their open browsers receive
    console.log(`[team] ${req.user.name || req.user.id} changed "${target.email}":${role !== undefined ? ` role ${role === 'admin' ? 'admin' : 'agent'}` : ''}${active !== undefined ? (active ? ' enabled' : ' disabled') : ''}`);
  }
  if (password) {
    const bad = auth.passwordProblem(password, target.email); if (bad) throw new Error('Password: ' + bad);
    // set by an admin for someone else = temporary; they choose their own at the next sign-in. Their open sessions end.
    auth.setPassword(target.id, password, { mustChange: !self });
    if (self) return res.json({ ok: true, token: auth.sign(db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id)) });
  }
  res.json({ ok: true });
}));

module.exports = r;
