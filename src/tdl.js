/**
 * Bridge for the TallyPrime add-on (tdl/WhatsAppConnector.tdl).
 *
 * The add-on calls these URLs from INSIDE Tally (TDL "Data Source : HTTP XML") and shows the
 * result in Tally's own dialogs and reports, so the user never leaves Tally.
 *  - Every response is HTTP 200 with a small XML document (Tally reads the body, not the status).
 *  - Single results:  <ENVELOPE><RESULT><STATUS>OK</STATUS><MESSAGE>..</MESSAGE></RESULT></ENVELOPE>
 *  - Lists are rows:           <ENVELOPE><ROW>..</ROW><ROW>..</ROW></ENVELOPE>
 *  - Only callers on this computer are allowed (or callers passing the TDL key from settings).
 */
const express = require('express');
const db = require('./db');
const tally = require('./tally');
const wa = require('./whatsapp');
const wallet = require('./wallet');
const share = require('./share');
const settings = require('./settings');
const automation = require('./automation');
const inbox = require('./inbox');

const r = express.Router();

// Text shown in Tally: plain ASCII-friendly (older Tally fonts don't have ₹ or emoji)
const clean = (s) => String(s ?? '').replace(/₹\s?/g, 'Rs. ').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
  .replace(/[*~]/g, '').replace(/\s*\n\s*/g, ' | ').replace(/\s{2,}/g, ' ').trim();
const xesc = (s) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tags = (o) => Object.entries(o).map(([k, v]) => `<${k}>${xesc(v)}</${k}>`).join('');
const rs = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cut = (s, n) => { s = clean(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const yes = (v, def = true) => (v === undefined || v === '' ? def : /^(y|yes|true|1)$/i.test(String(v).trim()));
const when = (t) => { const d = t ? new Date(String(t).replace(' ', 'T') + 'Z') : null; return d && !isNaN(d) ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };

function send(res, obj) { res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><RESULT>${tags(obj)}</RESULT></ENVELOPE>`); }
function sendRows(res, rows) { res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>${rows.map((x) => `<ROW>${tags(x)}</ROW>`).join('')}</ENVELOPE>`); }
const fail = (res, e) => send(res, { STATUS: 'ERROR', MESSAGE: e.message || String(e) });

// Allow only this computer, or a caller with the shared key (when Tally runs on another PC)
r.use((req, res, next) => {
  const ip = req.socket.remoteAddress || '';
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
  const key = settings.raw('tdlKey') ? JSON.parse(settings.raw('tdlKey')) : (process.env.TDL_KEY || '');
  if (local || (key && req.query.key === key)) return next();
  return send(res, { STATUS: 'ERROR', MESSAGE: 'Access denied: the Tally add-on must run on the same computer as the connector (or set a TDL key).' });
});

/** Tally prints dates like 1-Apr-26, 01-04-2026 or 20260401: normalise to YYYY-MM-DD */
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function tdate(s) {
  s = String(s || '').trim(); if (!s) return '';
  let m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})$/); if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3})[A-Za-z]*[-/. ](\d{2,4})$/);
  if (m && MON[m[2].toLowerCase()]) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${String(MON[m[2].toLowerCase()]).padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; }
  return '';
}

/** Find a WhatsApp number for a party / contact name */
async function phoneOf(name) {
  name = String(name || '').trim(); if (!name) return '';
  const c = db.prepare('SELECT phone FROM contacts WHERE name=? OR ledger=? ORDER BY id DESC').get(name, name);
  return c?.phone || share.savedPhone(name) || (await tally.getLedger(name).catch(() => null))?.phone || '';
}

/** Turn add-on query parameters into a share request */
async function toRequest(q) {
  const doc = String(q.doc || 'voucher').toLowerCase();
  const req = { docType: doc, includePayment: yes(q.pay), source: 'tally' };
  const phone = String(q.phone || '').replace(/[^0-9]/g, '');
  if (phone) req.phone = phone.length === 10 ? '91' + phone : phone;
  if (q.note && String(q.note).trim()) req.note = String(q.note).trim();
  if (doc === 'voucher') {
    let v = null;
    if (q.id && Number(q.id) > 0) v = await tally.getVoucherById(q.id);
    if (!v && q.num) v = (await tally.getVoucher(q.num, q.vtype)) || (await tally.getVoucher(q.num));
    if (!v) throw new Error(Number(q.id) === 0 && !q.num ? 'Please save the voucher first, then press Alt+W.' : `Voucher ${q.num || q.id} was not found in Tally.`);
    Object.assign(req, { number: v.number, voucherType: v.type });
  } else if (doc === 'ledger' || doc === 'reminder') {
    let l = null;
    if (q.lid && Number(q.lid) > 0) l = await tally.getLedgerById(q.lid);
    const name = l?.name || String(q.ledger || '').trim();
    if (!name) throw new Error('No ledger selected.');
    Object.assign(req, { ledger: name, from: tdate(q.from), to: tdate(q.tdate) });
    if (doc === 'reminder') req.attachStatement = yes(q.att, settings.get('automation').reminderAttachStatement);
  } else if (doc === 'balance-sheet' || doc === 'profit-loss') {
    Object.assign(req, { from: doc === 'profit-loss' ? tdate(q.from) : '', to: tdate(q.tdate) });
    if (q.to && String(q.to).trim()) req.recipientName = String(q.to).trim();
    if (!req.phone) {
      const p = await phoneOf(q.to);
      if (!p) throw new Error('Choose a party (with a WhatsApp number) or type a number.');
      req.phone = p;
    }
  } else throw new Error('Unknown document type: ' + doc);
  return req;
}

const waLine = () => { const s = wa.getState(); return s.status === 'connected' ? 'Linked' : s.status === 'qr' ? 'Not linked' : 'Offline'; };

// Confirmation text for the Tally "Send?" question (and whether a number is needed)
r.get('/info', async (req, res) => {
  try {
    const q = await toRequest(req.query);
    const d = await share.build(q);
    const phone = q.phone || d.party?.phone || share.savedPhone(d.partyName) || '';
    const cost = wallet.costFor(d.buffer ? 'document' : 'text');
    const what = d.title + (d.amount ? ` (${rs(d.amount)})` : '');
    let status = 'OK', message = '';
    if (!wa.isConnected()) { status = 'NOTLINKED'; message = 'WhatsApp is not linked. Go to Gateway of Tally > WhatsApp > Link WhatsApp.'; }
    else if (wallet.balance() < cost) { status = 'NOBALANCE'; message = `Wallet balance is ${rs(wallet.balance())}. Please recharge to send.`; }
    else if (!phone) { status = 'NEEDPHONE'; message = `No WhatsApp number for ${d.partyName || 'this party'}. Alter the ledger in Tally, fill in Mobile No. (e.g. 919876543210), save, and press Alt+W again.`; }
    send(res, {
      STATUS: status, MESSAGE: message, PARTY: d.partyName || '', PHONE: phone, TITLE: what, COST: rs(cost), WALLET: rs(wallet.balance()),
      QUESTION: `Send ${what}${d.partyName ? ' to ' + d.partyName : ''} on WhatsApp${phone ? ' (+' + phone + ')' : ''}? Cost ${rs(cost)}.`,
    });
  } catch (e) { fail(res, e); }
});

r.get('/send', async (req, res) => {
  try {
    const q = await toRequest(req.query);
    const m = await share.share(q, null);
    const to = db.prepare('SELECT COALESCE(c.name, c.ledger) name, c.phone FROM conversations cv JOIN contacts c ON c.id=cv.contact_id WHERE cv.id=?').get(m.conversation_id) || {};
    send(res, { STATUS: 'OK', MESSAGE: `Sent on WhatsApp to ${to.name ? to.name + ' ' : ''}(+${to.phone}). Cost ${rs(m.cost)}, wallet balance ${rs(m.balance)}.`, BALANCE: rs(m.balance) });
  } catch (e) { send(res, { STATUS: 'ERROR', MESSAGE: 'Not sent: ' + e.message }); }
});

let tallyPing = { at: 0, v: null };
r.get('/status', async (req, res) => {
  const s = wa.getState(); const a = settings.get('automation');
  if (Date.now() - tallyPing.at > 5000) tallyPing = { at: Date.now(), v: await tally.ping() };
  const t = tallyPing.v;
  const n = (sql) => db.prepare(sql).get().n;
  send(res, {
    STATUS: 'OK', WHATSAPP: waLine(), NUMBER: s.me?.id ? '+' + s.me.id.split(':')[0].split('@')[0] : '-', NAME: s.me?.name || '-',
    WALLET: rs(wallet.balance()), TALLY: t.connected ? (t.company || 'Connected') : 'Not reachable', AUTOSEND: a.autoSend ? 'On' : 'Off', REMINDERS: a.reminders ? `On (daily ${a.reminderHour}:00)` : 'Off',
    SENTTODAY: n("SELECT COUNT(*) n FROM messages WHERE direction='out' AND date(created_at)=date('now')"), UNREAD: n('SELECT COALESCE(SUM(unread),0) n FROM conversations'),
    PRICING: `Text ${rs(wallet.costFor('text'))} / Document ${rs(wallet.costFor('document'))}`,
  });
});

r.get('/pair', async (req, res) => {
  try {
    const code = await wa.pair(req.query.phone);
    send(res, { STATUS: 'OK', CODE: code, MESSAGE: `Your link code is ${code}. On your phone open WhatsApp > Linked devices > Link a device > Link with phone number instead, and enter this code.` });
  } catch (e) { fail(res, e); }
});

r.get('/outstanding', async (req, res) => {
  try {
    const list = await tally.getOutstanding();
    const last = (p) => db.prepare("SELECT created_at FROM messages WHERE doc_type='reminder' AND party=? ORDER BY id DESC LIMIT 1").get(p)?.created_at;
    sendRows(res, list.map((o) => ({
      PARTY: o.party, PHONE: o.phone || share.savedPhone(o.party) || '', BILLS: o.bills.length || '', OVERDUE: o.maxOverdue ? `${o.maxOverdue} days` : '',
      AMOUNT: rs(o.amount), LASTREMINDER: when(last(o.party)) || 'Never',
    })));
  } catch (e) { sendRows(res, [{ PARTY: 'Error: ' + e.message, PHONE: '', BILLS: '', OVERDUE: '', AMOUNT: '', LASTREMINDER: '' }]); }
});

r.get('/remind', async (req, res) => {
  try {
    const name = String(req.query.ledger || '').trim();
    if (!name) throw new Error('No party selected');
    const m = await share.share({ docType: 'reminder', ledger: name, source: 'tally' }, null);
    send(res, { STATUS: 'OK', MESSAGE: `Reminder sent to ${name}. Wallet balance ${rs(m.balance)}.` });
  } catch (e) { send(res, { STATUS: 'ERROR', MESSAGE: 'Not sent: ' + e.message }); }
});

r.get('/remind-all', async (req, res) => {
  try {
    const out = await automation.runReminders({ force: true });
    send(res, { STATUS: 'OK', MESSAGE: out.skipped ? out.skipped : `${out.sent} reminder(s) sent.${out.errors?.length ? ` ${out.errors.length} skipped (no number or error).` : ''}` });
  } catch (e) { fail(res, e); }
});

r.get('/conversations', (req, res) => {
  sendRows(res, db.prepare(`SELECT cv.id, c.name, c.ledger, c.phone, cv.unread, cv.last_message, cv.last_at, u.name assignee
    FROM conversations cv JOIN contacts c ON c.id=cv.contact_id LEFT JOIN users u ON u.id=cv.assigned_to
    WHERE cv.status='open' ORDER BY cv.last_at DESC LIMIT 100`).all().map((c) => ({
    PARTY: c.name || c.ledger || '+' + c.phone, PHONE: c.phone, UNREAD: c.unread || '', LAST: when(c.last_at), MESSAGE: cut(c.last_message, 70), ASSIGNED: c.assignee || '',
  })));
});

r.get('/chat', (req, res) => {
  const phone = String(req.query.phone || '').replace(/[^0-9]/g, '');
  const c = db.prepare('SELECT cv.id FROM contacts c JOIN conversations cv ON cv.contact_id=c.id WHERE c.phone=?').get(phone);
  if (!c) return sendRows(res, [{ TIME: '', DIR: '', TEXT: 'No messages yet', STATUS: '' }]);
  db.prepare('UPDATE conversations SET unread=0 WHERE id=?').run(c.id);
  const rows = db.prepare('SELECT * FROM (SELECT * FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT 60) ORDER BY id').all(c.id);
  sendRows(res, rows.map((m) => ({
    TIME: when(m.created_at), DIR: m.direction === 'in' ? 'Received' : 'Sent', TEXT: cut((m.kind === 'document' ? `[PDF: ${m.file_name}] ` : '') + m.body, 110),
    STATUS: m.direction === 'out' ? ({ read: 'Read', delivered: 'Delivered', sent: 'Sent', failed: 'Failed', pending: 'Sending' }[m.status] || m.status) : '',
  })));
});

r.get('/messages', (req, res) => {
  const rows = db.prepare(`SELECT m.*, COALESCE(c.name, c.ledger, '+' || c.phone) who FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id
    ORDER BY m.id DESC LIMIT 120`).all();
  db.prepare('UPDATE conversations SET unread=0').run();
  sendRows(res, rows.length ? rows.map((m) => ({
    TIME: when(m.created_at), PARTY: m.who, DIR: m.direction === 'in' ? 'Received' : 'Sent',
    TEXT: cut((m.kind === 'document' ? `[PDF ${m.file_name}] ` : '') + m.body, 90),
    STATUS: m.direction === 'out' ? ({ read: 'Read', delivered: 'Delivered', sent: 'Sent', failed: 'Failed', pending: 'Sending' }[m.status] || m.status) : 'New',
  })) : [{ TIME: '', PARTY: 'No messages yet', DIR: '', TEXT: '', STATUS: '' }]);
});

// Pick-list for Tally forms: chat contacts + Tally parties that have a number
r.get('/contacts', async (req, res) => {
  const names = new Map();
  db.prepare('SELECT COALESCE(ledger, name) n, phone FROM contacts ORDER BY id DESC').all().forEach((c) => c.n && names.set(c.n, c.phone));
  try { (await tally.getLedgers()).filter((l) => l.phone || share.savedPhone(l.name)).forEach((l) => !names.has(l.name) && names.set(l.name, l.phone || share.savedPhone(l.name))); } catch { /* Tally offline */ }
  sendRows(res, [...names].sort((a, b) => a[0].localeCompare(b[0])).map(([n, p]) => ({ NAME: n, PARTY: n, PHONE: p })));
});

r.get('/reply', async (req, res) => {
  try {
    const text = String(req.query.text || '').trim();
    if (!text) throw new Error('Message is empty');
    let phone = String(req.query.phone || '').replace(/[^0-9]/g, '');
    const to = String(req.query.to || '').trim();
    if (!phone && to) phone = await phoneOf(to);
    if (!phone) throw new Error('Choose a party or enter a WhatsApp number');
    const m = await wa.send({ phone, text, userId: null, contactName: to || null, ledger: to || null });
    send(res, { STATUS: 'OK', MESSAGE: `Message sent. Wallet balance ${rs(m.balance)}.` });
  } catch (e) { send(res, { STATUS: 'ERROR', MESSAGE: 'Not sent: ' + e.message }); }
});

r.get('/sent', (req, res) => {
  const label = { voucher: 'Voucher', ledger: 'Statement', reminder: 'Reminder', 'balance-sheet': 'Balance Sheet', 'profit-loss': 'Profit & Loss' };
  sendRows(res, db.prepare(`SELECT m.*, COALESCE(m.party, c.name, c.phone) who FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id
    WHERE m.direction='out' ORDER BY m.id DESC LIMIT 150`).all().map((m) => ({
    TIME: when(m.created_at), PARTY: m.who, WHAT: m.doc_type ? `${label[m.doc_type] || m.doc_type}${m.doc_type === 'voucher' && m.doc_ref ? ' ' + m.doc_ref : ''}` : cut(m.body, 40),
    STATUS: { read: 'Read', delivered: 'Delivered', sent: 'Sent', failed: 'Failed', pending: 'Sending' }[m.status] || m.status, COST: rs(m.cost),
  })));
});

// Simple health check the add-on can use
r.get('/ping', (req, res) => send(res, { STATUS: 'OK', MESSAGE: 'WhatsApp Connector is running' }));

void inbox;
module.exports = r;
