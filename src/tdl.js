/**
 * Bridge for the TallyPrime add-on (tdl/WhatsAppConnector.tdl).
 *
 * The add-on calls these URLs from INSIDE Tally (TDL "Data Source : HTTP XML") and shows the
 * result in Tally's own dialogs and reports, so the user never leaves Tally.
 *
 * IMPORTANT: while Tally waits for one of these responses it cannot answer its own XML port.
 * So nothing here may call Tally synchronously. Sends are queued and processed a moment
 * later (when Tally is free again); status uses a cached Tally check.
 *
 *  - Every response is HTTP 200 with a small XML document (Tally reads the body).
 *  - Single results: <ENVELOPE><RESULT><STATUS>OK</STATUS><MESSAGE>..</MESSAGE></RESULT></ENVELOPE>
 *  - Lists:          <ENVELOPE><ROW>..</ROW><ROW>..</ROW></ENVELOPE>
 *  - Only callers on this computer are allowed (or callers passing the TDL key).
 */
const express = require('express');
const db = require('./db');
const tally = require('./tally');
const wa = require('./whatsapp');
const share = require('./share');
const settings = require('./settings');
const automation = require('./automation');
const inbox = require('./inbox');
const companies = require('./companies');
const accounts = require('./accounts');
const bridge = require('./bridge');
const licence = require('./licence');
const tallyUsers = require('./tallyusers');
const fs = require('fs');
const path = require('path');
const tallyPdfDir = () => { const d = path.join(require('./config').dataDir, 'tally-pdf'); fs.mkdirSync(d, { recursive: true }); return path.resolve(d); };
/**
 * A PDF Tally exported for this send. Tally's Export screen saves into the user's own export folder, so a
 * file outside ours is taken only if it is a PDF Tally wrote in the last 5 minutes; we keep a copy of it.
 */
function tallyFile(f) {
  if (!f) return '';
  const s = String(f);
  const p = /[\\/]/.test(s) ? path.resolve(s) : path.join(tallyPdfDir(), s);
  try {
    if (!p.toLowerCase().endsWith('.pdf') || !fs.existsSync(p)) return '';
    const dir = tallyPdfDir();
    if (p.startsWith(dir + path.sep)) return p;
    const st = fs.statSync(p);
    if (!st.isFile() || Date.now() - st.mtimeMs > 5 * 60000 || st.size > 25 * 1024 * 1024) return '';
    const copy = path.join(dir, `vch_${Date.now()}_${path.basename(p).replace(/[^\w.-]/g, '_')}`);
    fs.copyFileSync(p, copy);
    return copy;
  } catch { return ''; }
}

const r = express.Router();

// Text shown in Tally: plain ASCII-friendly (older Tally fonts don't have ₹ or emoji)
const clean = (s) => String(s ?? '').replace(/₹\s?/g, 'Rs. ').replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
  .replace(/[*~]/g, '').replace(/\s*\n\s*/g, ' | ').replace(/\s{2,}/g, ' ').trim();
const xesc = (s) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tags = (o) => Object.entries(o).map(([k, v]) => `<${k}>${xesc(v)}</${k}>`).join('');
const rs = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cut = (s, n) => { s = clean(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const yes = (v, def = true) => (v === undefined || v === '' ? def : /^(y|yes|true|1)$/i.test(String(v).trim()));
const digits = (p) => { const d = String(p || '').replace(/[^0-9]/g, ''); return d.length === 10 ? '91' + d : d; };
const ts = (t) => (t ? new Date(String(t).replace(' ', 'T') + 'Z') : null);
const when = (t) => { const d = ts(t); return d && !isNaN(d) ? d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };
const STATUS = { read: 'Read', delivered: 'Delivered', sent: 'Sent', failed: 'Failed', pending: 'Sending' };

function send(res, obj) { res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE><RESULT>${tags(obj)}</RESULT></ENVELOPE>`); }
function sendRows(res, rows) { res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<ENVELOPE>${rows.map((x) => `<ROW>${tags(x)}</ROW>`).join('')}</ENVELOPE>`); }
const ok = (res, MESSAGE, extra = {}) => send(res, { STATUS: 'OK', MESSAGE, ...extra });
const fail = (res, e) => send(res, { STATUS: 'ERROR', MESSAGE: e.message || String(e) });

// Allow only this computer, or a caller with the shared key (when Tally runs on another PC)
r.use((req, res, next) => {
  const ip = req.socket.remoteAddress || '';
  // a workspace behind the gateway (gateway.js) gets every request from 127.0.0.1: there "this computer" proves nothing
  const local = !process.env.WORKSPACE && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
  const key = process.env.TDL_KEY || '';
  // the Tally Bridge app on the client's PC forwards the add-on's calls with its device token (see bridge.js)
  const dev = bridge.deviceByToken(req.get('x-bridge-token'));
  if (dev) {
    req.bridge = dev;
    // files from a bridge are uploaded first (/upload) and named without a folder: never a path on this server
    if (/[\\/]/.test(String(req.query.file || ''))) delete req.query.file;
  }
  const keyOk = key && typeof req.query.key === 'string' && req.query.key.length === key.length
    && require('crypto').timingSafeEqual(Buffer.from(req.query.key), Buffer.from(key));
  if (local || keyOk || dev) {
    // Tally is calling us, so the add-on is installed: tick "Install the Tally add-on" on the dashboard
    if (settings.raw('tdlDownloaded') !== 'true') settings.setRaw('tdlDownloaded', 'true');
    // the company the user is working in (sent by the add-on): every Tally request of this call goes to it
    const co = String(req.query.co || '').trim();
    companies.remember(co);
    // the user logged in to Tally (empty when Tally has no user logins): decides which numbers they may send from
    req.tallyUser = String(req.query.tu || '').trim().slice(0, 80);
    if (req.tallyUser) tallyUsers.seen(req.tallyUser, co);
    // Tally reads of this call go to the PC whose Tally made it (when it came through a Tally Bridge)
    return bridge.run(dev?.id, () => tally.withCompany(co, next));
  }
  return fail(res, new Error('Access denied: the Tally add-on must run on the same computer as the connector (or set TDL_KEY).'));
});

/* ------------------------------------------------------------------ Tally date parsing */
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

/* ------------------------------------------------------------------ cached Tally status */
let tallyState = { connected: false, company: '' };
async function refreshTally() {
  try { tallyState = await tally.ping(); } catch { /* keep last */ }
  // Tally serial number (one plan per serial) and the companies open under it
  if (tallyState.connected) {
    try { if (companies.noteSerial(await tally.getSerial(), tallyState.open || [tallyState.company])) require('./licence').applyState(); } catch { /* older Tally: no serial */ }
  }
}
setTimeout(refreshTally, 2000); setInterval(refreshTally, 60000);

/* ------------------------------------------------------------------ job queue */
const LABEL = { voucher: 'Voucher', ledger: 'Statement', reminder: 'Payment reminder', confirmation: 'Confirmation of accounts', 'balance-sheet': 'Balance Sheet', 'profit-loss': 'Profit & Loss', message: 'Message' };

/** Converts queued add-on parameters into a share request (may call Tally: only used by the worker) */
async function toRequest(q) {
  const doc = String(q.doc || 'voucher').toLowerCase();
  const req = { docType: doc, includePayment: yes(q.pay), source: 'tally' };
  if (q.tu) req.tallyUser = String(q.tu).slice(0, 80); // shown in the chat: who sent it from Tally
  if (q.phone) req.phone = digits(q.phone);
  if (q.party) req.recipientName = String(q.party).trim();
  const own = tallyUsers.resolve({ tu: q.tu, acc: q.acc, co: q.co }); // Tally user limited to their own numbers
  if (own) req.accountId = own;
  else if (q.acc) { // "Send from" chosen on Tally's Send on WhatsApp screen
    const a = accounts.companyNumber(q.acc);
    if (!a) throw new Error(`WhatsApp number "${q.acc}" is not set up any more. Choose another number and send again.`);
    req.accountId = a.id;
  }
  if (q.note && String(q.note).trim()) req.note = String(q.note).trim();
  if (q.more) req.extraPhones = String(q.more);
  if (yes(q.savemore, false)) req.saveExtra = true;
  if (doc === 'voucher') {
    let v = null;
    if (q.id && Number(q.id) > 0) v = await tally.getVoucherById(q.id);
    // A voucher made with Duplicate Vch still carries the ORIGINAL voucher's MasterId when it is saved,
    // so the id can point at a different voucher: trust it only if the number matches what Tally showed.
    if (v && q.num && String(v.number || '').trim() !== String(q.num).trim()) v = null;
    if (!v && q.num) v = (await tally.getVoucher(q.num, q.vtype)) || (await tally.getVoucher(q.num));
    if (!v) throw new Error(`Voucher ${q.num || q.id} was not found in Tally (save it first).`);
    Object.assign(req, { number: v.number, voucherType: v.type });
    const tf = tallyFile(q.file);
    if (tf) req.tallyPdf = tf;
  } else if (doc === 'ledger' || doc === 'reminder' || doc === 'confirmation') {
    let l = null;
    if (q.lid && Number(q.lid) > 0) l = await tally.getLedgerById(q.lid);
    const name = l?.name || String(q.ledger || q.party || '').trim();
    if (!name) throw new Error('No ledger selected.');
    Object.assign(req, { ledger: name, from: tdate(q.from), to: tdate(q.tdate) });
    if (doc === 'reminder') req.attachStatement = yes(q.att, companies.automationFor(tally.currentCompany()).reminderAttachStatement);
  } else if (doc === 'balance-sheet' || doc === 'profit-loss') {
    Object.assign(req, { from: doc === 'profit-loss' ? tdate(q.from) : '', to: tdate(q.tdate) });
  } else throw new Error('Unknown document type: ' + doc);
  return req;
}

const sleep = (ms) => new Promise((x) => setTimeout(x, ms));
const busyTally = (e) => /timed out|abort|ECONNREFUSED|not running|fetch failed|socket/i.test(`${e.message} ${e.cause?.code || ''}`);
let working = false;
let limitTimer = null;

async function worker() {
  if (working) return;
  working = true;
  try {
    for (;;) {
      const job = db.prepare("SELECT * FROM jobs WHERE status='queued' ORDER BY id LIMIT 1").get();
      if (!job) break;
      db.prepare("UPDATE jobs SET status='sending', attempts=attempts+1, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(job.id);
      await sleep(1500); // let Tally finish showing its message box before we read from it
      try {
        const q = JSON.parse(job.req);
        const m = await tally.withCompany(q.co, async () => share.share(await toRequest(q), null));
        db.prepare("UPDATE jobs SET status='sent', message_id=?, error=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(m.id, job.id);
      } catch (e) {
        if (e.code === 'LICENSE') { // subscription ended: keep the job, it goes out once the plan is renewed
          db.prepare("UPDATE jobs SET status='queued', attempts=attempts-1, error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(e.message, job.id);
          clearTimeout(limitTimer); limitTimer = setTimeout(worker, 10 * 60000);
          break;
        }
        if (e.code === 'OFFLINE') { // WhatsApp dropped for a moment: keep the job, it goes out when WhatsApp is back
          db.prepare("UPDATE jobs SET status='queued', attempts=attempts-1, error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(e.message, job.id);
          clearTimeout(limitTimer); limitTimer = setTimeout(worker, 2 * 60000);
          break;
        }
        if (e.code === 'NOCOMPANY') { // the job's company is not open in Tally (yet): keep it, it goes out once it is
          db.prepare("UPDATE jobs SET status='queued', attempts=attempts-1, error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(e.message, job.id);
          clearTimeout(limitTimer); limitTimer = setTimeout(worker, 60000);
          break;
        }
        if (e.code === 'LIMIT') { // sending limit reached: keep the job and try again later
          db.prepare("UPDATE jobs SET status='queued', attempts=attempts-1, error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(e.message, job.id);
          clearTimeout(limitTimer); limitTimer = setTimeout(worker, 5 * 60000);
          break;
        }
        if (busyTally(e) && job.attempts < 3) {
          db.prepare("UPDATE jobs SET status='queued', error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run('Waiting for Tally… ' + e.message, job.id);
          await sleep(5000 * (job.attempts + 1));
        } else {
          db.prepare("UPDATE jobs SET status='failed', error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(e.message, job.id);
          inbox.notify(null, `Not sent: ${job.label}${job.party ? ' – ' + job.party : ''}`, e.message);
        }
      }
    }
  } finally { working = false; }
}
// resume anything left from a previous run
setTimeout(() => { db.prepare("UPDATE jobs SET status='queued' WHERE status='sending'").run(); worker(); }, 3000);

/** WhatsApp switched off for the company the user is working in? (dashboard > Settings > Companies, or Tally F12) */
function checkCompany() {
  const co = tally.currentCompany();
  if (!companies.isEnabled(co)) throw Object.assign(new Error(`WhatsApp is switched off for the company "${co}". Turn it on in Gateway > WhatsApp > F12 Settings, or in the dashboard > Settings > Companies.`), { code: 'OFF' });
}
function checkReady() {
  checkCompany();
  const lic = licence.status();
  if (!lic.active) throw Object.assign(new Error(lic.reason === 'NOT_SET_UP' ? `WhatsApp is paused. ${lic.message}` : `WhatsApp is paused. ${lic.message} Buy or renew: dashboard > Subscription (Alt+D), or ${lic.portalUrl}`), { code: 'EXPIRED' });
  if (!wa.isConnected()) throw new Error('WhatsApp is not linked. Open Gateway of Tally > WhatsApp > Link WhatsApp (Alt+L).');
  wa.checkLimit(); // shows the hourly / daily limit message inside Tally
}

/** F9 on the WhatsApp screen: send all of the day's vouchers that were not sent yet */
r.get('/bulk-today', async (req, res) => {
  try {
    checkReady();
    const a = companies.automationFor(tally.currentCompany());
    const types = req.query.types ? String(req.query.types).split(',').map((s) => s.trim()).filter(Boolean) : a.dailySendTypes;
    const date = tdate(req.query.date) || undefined;
    // Tally waits for this answer and cannot answer our questions meanwhile, so reply first and read Tally afterwards
    ok(res, `Today's vouchers${req.query.date ? ' (' + req.query.date + ')' : ''} are being collected and sent in the background, one by one, to parties with a mobile number. You can continue working. Check Gateway > WhatsApp > Sent Log.`);
    setTimeout(async () => {
      const bulk = require('./bulk');
      try { inbox.notify(null, "Today's vouchers", bulk.summary(await bulk.queueDay({ date, types, pay: yes(req.query.pay), tu: req.tallyUser }))); }
      catch (e) { inbox.notify(null, "Today's vouchers not sent", e.message); }
    }, 2000);
  } catch (e) { fail(res, e); }
});

/**
 * Confirmation of Accounts to every customer and/or supplier with a balance (year-end / month-end).
 * who = debtors | creditors | all. Replies first (Tally waits), then reads the ledgers and queues one job per party.
 */
r.get('/confirm-all', (req, res) => {
  try {
    checkReady();
    const who = /^(debtors|creditors)$/i.test(String(req.query.who || '')) ? String(req.query.who).toLowerCase() : 'all';
    const from = String(req.query.from || ''); const to = String(req.query.tdate || '');
    const co = tally.currentCompany() || '';
    const whom = who === 'debtors' ? 'customers' : who === 'creditors' ? 'suppliers' : 'customers and suppliers';
    ok(res, `Confirmation of accounts is being sent to all ${whom} with a balance, one by one in the background (within your sending limits). You can continue working. Check Gateway > WhatsApp > Sent Log.`);
    setTimeout(async () => {
      try {
        const r2 = await queueConfirmations({ who, from, to, co, tu: req.tallyUser });
        inbox.notify(null, 'Confirmation of accounts', `${r2.queued} queued${r2.noPhone.length ? `, ${r2.noPhone.length} skipped - no mobile number: ${r2.noPhone.slice(0, 5).join(', ')}${r2.noPhone.length > 5 ? '...' : ''}` : ''}${r2.queued ? '' : ' (no party with a balance and a mobile number)'}`);
      } catch (e) { inbox.notify(null, 'Confirmation of accounts not sent', e.message); }
    }, 2000);
  } catch (e) { fail(res, e); }
});

/**
 * Alt+T in Tally (Pick Parties): the same document to many chosen parties. lids = ledger MasterIds (short, no URL-encoding issues).
 * Replies first (Tally waits for the answer and cannot be asked meanwhile), then reads the ledgers and queues one job each.
 */
r.get('/send-many', (req, res) => {
  try {
    checkReady();
    const doc = String(req.query.doc || '').toLowerCase();
    if (!['reminder', 'ledger', 'confirmation'].includes(doc)) throw new Error('Unknown document type');
    const lids = [...new Set(String(req.query.lids || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))].slice(0, 500);
    if (!lids.length) throw new Error('No party selected.');
    const from = String(req.query.from || ''); const to = String(req.query.tdate || '');
    const co = tally.currentCompany() || '';
    ok(res, `${LABEL[doc]} is being sent to ${lids.length} part${lids.length === 1 ? 'y' : 'ies'}, one by one in the background (within your sending limits). Parties without a mobile number are skipped. You can continue working. Check Gateway > WhatsApp > Sent Log.`);
    setTimeout(() => tally.withCompany(co, async () => {
      const saved = Object.fromEntries(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
      const ins = db.prepare('INSERT INTO jobs (req, label, party) VALUES (?,?,?)');
      const out = { queued: 0, noPhone: [] };
      for (const id of lids) {
        try {
          const l = await tally.getLedgerById(id);
          if (!l) continue;
          if (!l.phone && !saved[l.name]) { out.noPhone.push(l.name); continue; }
          ins.run(JSON.stringify({ doc, lid: id, ledger: l.name, party: l.name, from, tdate: to, pay: doc === 'confirmation' ? 'No' : 'Yes', bulk: 'Yes', co, tu: req.tallyUser || undefined }), LABEL[doc], l.name);
          out.queued++;
        } catch (e) { console.error('[send-many]', id, e.message); }
      }
      if (out.queued) setImmediate(worker);
      inbox.notify(null, `${LABEL[doc]} to chosen parties`, `${out.queued} queued${out.noPhone.length ? `, ${out.noPhone.length} skipped - no mobile number: ${out.noPhone.slice(0, 5).join(', ')}${out.noPhone.length > 5 ? '...' : ''}` : ''}`);
    }).catch((e) => inbox.notify(null, `${LABEL[doc]} not sent`, e.message)), 2000);
  } catch (e) { fail(res, e); }
});

/** Queues a confirmation for each party with a non-zero balance and a WhatsApp number (also used by the dashboard) */
async function queueConfirmations({ who = 'all', from = '', to = '', co = tally.currentCompany() || '', tu } = {}) {
  const re = who === 'debtors' ? /sundry debtors/i : who === 'creditors' ? /sundry creditors/i : /sundry (debtors|creditors)/i;
  const saved = Object.fromEntries(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
  const parties = (await tally.getLedgers()).filter((l) => re.test(l.primaryGroup || l.group) && Math.abs(l.closingBalance) >= 0.005);
  const out = { queued: 0, noPhone: [] };
  const ins = db.prepare('INSERT INTO jobs (req, label, party) VALUES (?,?,?)');
  for (const l of parties) {
    const phone = l.phone || saved[l.name];
    if (!phone) { out.noPhone.push(l.name); continue; }
    ins.run(JSON.stringify({ doc: 'confirmation', ledger: l.name, party: l.name, from, tdate: to, pay: 'No', bulk: 'Yes', co, tu: tu || undefined }), LABEL.confirmation, l.name);
    out.queued++;
  }
  if (out.queued) setImmediate(worker);
  return out;
}

/** Queue a document send. Responds immediately; the worker sends it a moment later. */
r.get('/queue', (req, res) => {
  try {
    checkReady();
    const q = { ...req.query }; delete q.key; delete q.t;
    const doc = String(q.doc || 'voucher').toLowerCase();
    if (!LABEL[doc] || doc === 'message') throw new Error('Unknown document type');
    if ((doc === 'balance-sheet' || doc === 'profit-loss') && !digits(q.phone)) throw new Error('Choose a party with a mobile number, or type a WhatsApp number.');
    const label = doc === 'voucher' ? `${q.vtype || 'Voucher'} ${q.num || ''}`.trim() : LABEL[doc];
    const party = String(q.party || q.ledger || '').trim();
    if (q.file) q.file = tallyFile(q.file); // keep Tally's PDF now, the job may run later
    db.prepare('INSERT INTO jobs (req, label, party) VALUES (?,?,?)').run(JSON.stringify(q), label, party);
    const ahead = db.prepare("SELECT COUNT(*) n FROM jobs WHERE status IN ('queued','sending')").get().n;
    ok(res, `${label}${party ? ' for ' + party : ''} is being sent on WhatsApp${ahead > 1 ? ` (${ahead - 1} ahead in queue)` : ''}. You can continue working. Check Gateway > WhatsApp > Sent Log for delivery.`);
    setImmediate(worker);
  } catch (e) { fail(res, e); }
});

/** Free-text message (no Tally data needed, so it is sent right away) */
r.get('/reply', async (req, res) => {
  try {
    checkReady();
    const text = String(req.query.text || '').trim();
    if (!text) throw new Error('Message is empty');
    const to = String(req.query.to || req.query.party || '').trim();
    const phone = digits(req.query.phone) || (to && (db.prepare('SELECT phone FROM contacts WHERE name=? OR ledger=? ORDER BY id DESC').get(to, to)?.phone || share.savedPhone(to))) || '';
    if (!phone) throw new Error('Choose a party with a mobile number, or type a WhatsApp number.');
    const accountId = tallyUsers.resolve({ tu: req.tallyUser, acc: req.query.acc, co: req.query.co }) || undefined;
    const m = await wa.send({ accountId, phone, text, userId: null, contactName: to || null, ledger: to || null, party: to || null, meta: { source: 'tally', ...(req.tallyUser ? { tallyUser: req.tallyUser } : {}) } });
    ok(res, `Message sent to ${to || '+' + phone}.`);
  } catch (e) { fail(res, new Error('Not sent: ' + e.message)); }
});

/**
 * Pre-send check (local data only, never calls Tally):
 *  ERROR -> not ready (WhatsApp not linked / no active plan), MESSAGE says what to do
 *  SENT  -> this document was already sent; MESSAGE describes when and its status
 *  OK    -> ready, not sent before
 */
function ago(t) {
  const d = ts(t); if (!d) return '';
  const s = (Date.now() - d) / 1000;
  if (s < 90) return 'just now'; if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 86400) return `${Math.round(s / 3600)} hour(s) ago`; return `${Math.round(s / 86400)} day(s) ago (${when(t)})`;
}
/* ---- Which WhatsApp number Tally sends from. The admin decides (dashboard > Settings > Companies):
 *  'company' : always the number chosen for the company (else the main number), nothing to choose in Tally
 *  'choose'  : the Send on WhatsApp screen shows "Send from WhatsApp number", preset to the company's number
 * With "Tally users send from their own numbers" on (Settings > Tally users), the logged-in Tally user gets only
 * the numbers given to them: a list to choose from when they have several, none when they have one.        */
const companyNumbers = () => accounts.list().filter((a) => a.kind === 'company');
function numPick(co, tu) {
  if (tallyUsers.applies(tu)) {
    const ids = tallyUsers.numbersFor(tu);
    if (ids.length < 2) return { NUMPICK: 'No', NUMDEF: '' };
    let def = null; try { def = tallyUsers.resolve({ tu, co }); } catch { /* */ }
    return { NUMPICK: 'Yes', NUMDEF: accounts.get(def)?.name || '' };
  }
  if (companies.cfg().tallyNumber !== 'choose' || companyNumbers().length < 2) return { NUMPICK: 'No', NUMDEF: '' };
  return { NUMPICK: 'Yes', NUMDEF: accounts.get(accounts.forCompany(co))?.name || '' };
}
// the list behind "Send from WhatsApp number" in Tally
r.get('/numbers', (req, res) => {
  const st = new Map(wa.states().map((x) => [x.accountId, x.status]));
  const list = tallyUsers.applies(req.tallyUser) ? tallyUsers.numbersFor(req.tallyUser).map((id) => accounts.get(id)).filter(Boolean) : companyNumbers();
  sendRows(res, list.map((a) => ({ NAME: a.name, STATE: st.get(a.id) === 'connected' ? 'Connected' : st.get(a.id) === 'expired' ? 'Paused' : 'Not linked' })));
});

r.get('/check', (req, res) => {
  try {
    const doc = String(req.query.doc || 'voucher').toLowerCase();
    checkReady();
    tallyUsers.resolve({ tu: req.tallyUser, co: tally.currentCompany() || '' }); // a Tally user without a number hears it before typing anything
    const ref = String(req.query.ref || '').trim();
    if (!ref) return ok(res, '');
    const vtype = doc === 'voucher' ? String(req.query.vtype || '').trim() : '';
    const co = tally.currentCompany() || '';
    if (doc === 'voucher') require('./ageing').stale(co); // a voucher was saved: F4 ageing needs fresh figures
    // same number in another voucher type or another company is a different document
    const m = db.prepare(`SELECT m.*, COALESCE(m.party, c.name) who FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id
      WHERE m.direction='out' AND m.doc_type=? AND m.doc_ref=? AND m.status!='failed' AND ${wa.realOnly('m.wa_id')}
        AND (?='' OR m.doc_vtype IS NULL OR m.doc_vtype=?) AND (?='' OR m.company IS NULL OR m.company=?) ORDER BY m.id DESC LIMIT 1`).get(doc, ref, vtype, vtype, co, co);
    const queued = db.prepare(`SELECT COUNT(*) n FROM jobs WHERE status IN ('queued','sending') AND json_extract(req,'$.doc')=? AND (json_extract(req,'$.num')=? OR json_extract(req,'$.ledger')=?)
        AND (?='' OR json_extract(req,'$.vtype') IS NULL OR json_extract(req,'$.vtype')=?) AND (?='' OR json_extract(req,'$.co') IS NULL OR json_extract(req,'$.co')=?)`).get(doc, ref, ref, vtype, vtype, co, co).n;
    if (queued) return send(res, { STATUS: 'SENT', MESSAGE: 'This is already being sent right now.', ...numPick(co, req.tallyUser) });
    if (!m) return ok(res, '', numPick(co, req.tallyUser));
    const what = doc === 'reminder' ? 'A payment reminder was' : doc === 'ledger' ? 'The statement was' : doc === 'confirmation' ? 'The confirmation of accounts was' : `${req.query.vtype || 'This voucher'} ${ref} was`;
    send(res, { STATUS: 'SENT', MESSAGE: `${what} already sent to ${m.who || 'this party'} ${ago(m.created_at)} - ${STATUS[m.status] || m.status}.`, ...numPick(co, req.tallyUser) });
  } catch (e) { if (e.code === 'OFF') return send(res, { STATUS: 'OFF', MESSAGE: e.message }); fail(res, e); }
});

/** WhatsApp number remembered by the connector for a party (when the Tally ledger has none) */
r.get('/phone', (req, res) => {
  const p = String(req.query.party || '').trim();
  const phone = p && (share.savedPhone(p) || db.prepare('SELECT phone FROM contacts WHERE ledger=? OR name=? ORDER BY id DESC').get(p, p)?.phone);
  send(res, { STATUS: phone ? 'OK' : 'NONE', MESSAGE: phone || '' });
});

/** "Plan" line on Tally's WhatsApp screen */
function planText() {
  const l = licence.status();
  if (l.safeMode) return 'Safe mode - WhatsApp is simulated, subscription not checked';
  if (!l.active) return `NOT ACTIVE - ${l.message}`;
  return `${l.plan || 'Active'} - valid till ${l.endText}${l.daysLeft !== null ? ` (${l.daysLeft} day${l.daysLeft === 1 ? '' : 's'} left${l.expiringSoon ? ' - renew soon' : ''})` : ''}`;
}

r.get('/status', (req, res) => {
  const s = wa.getState(); const a = companies.automationFor(tally.currentCompany());
  const n = (sql) => db.prepare(sql).get().n;
  const last = db.prepare('SELECT j.*, m.status ms FROM jobs j LEFT JOIN messages m ON m.id=j.message_id ORDER BY j.id DESC LIMIT 1').get();
  const lastText = last ? `${last.label}${last.party ? ' - ' + last.party : ''}: ${last.status === 'sent' ? (STATUS[last.ms] || 'Sent') : last.status === 'failed' ? 'FAILED (' + last.error + ')' : 'Sending...'} (${when(last.created_at)})` : '-';
  ok(res, '', {
    WHATSAPP: s.status === 'expired' ? 'PAUSED - no active subscription (Alt+D > Subscription)' : s.status === 'connected' ? 'Linked' : s.status === 'qr' ? 'Not linked - press Alt+L to link' : 'Offline (check internet)',
    NUMBER: s.me?.id ? '+' + s.me.id.split(':')[0].split('@')[0] : '-', PLAN: planText(),
    TALLY: tally.currentCompany() ? `${tally.currentCompany()}${companies.isEnabled(tally.currentCompany()) ? '' : '  (WhatsApp is OFF for this company - F12 to turn on)'}` : tallyState.connected ? (tallyState.company || 'Connected') : 'XML port not reachable (F1 > Settings > Connectivity)',
    SENTTODAY: n(`SELECT COUNT(*) n FROM messages m JOIN conversations cv ON cv.id=m.conversation_id WHERE m.direction='out' AND m.created_at >= datetime('now','localtime','start of day','utc') AND ${COMPANY_ONLY}`),
    UNREAD: n(`SELECT COALESCE(SUM(cv.unread),0) n FROM conversations cv WHERE ${COMPANY_ONLY}`),
    QUEUE: n("SELECT COUNT(*) n FROM jobs WHERE status IN ('queued','sending')"),
    FAILED: n("SELECT COUNT(*) n FROM jobs WHERE status='failed' AND created_at >= datetime('now','-1 day')"),
    LASTSEND: lastText, AUTOSEND: a.autoSend ? `On (${a.autoSendTypes.join(', ')})` : 'Off', REMINDERS: a.reminders ? `On (daily ${a.reminderHour}:00, every ${a.reminderEveryDays} days)` : 'Off',
  });
  // Tally is evidently running (it is asking). Recheck soon, once it is free again, instead of waiting for the 60 s timer.
  if (!tallyState.connected) setTimeout(refreshTally, 3000);
  // the WhatsApp screen is open: get the receivables copy ready for F4
  require('./ageing').kick(tally.currentCompany() || '', 2500);
});

r.get('/pair', async (req, res) => {
  try {
    const code = await wa.pair(req.query.phone);
    send(res, { STATUS: 'OK', CODE: code, MESSAGE: `Your link code is ${code}.` });
  } catch (e) { fail(res, e); }
});

/** Starts the reminder run in the background (it reads outstanding from Tally) */
r.get('/remind-all', (req, res) => {
  try {
    checkReady();
    // over = only parties with a bill overdue more than this many days (Tally asks before F7)
    const over = req.query.over !== undefined && String(req.query.over).trim() !== '' ? Math.max(0, parseInt(String(req.query.over).replace(/[^0-9]/g, ''), 10) || 0) : undefined;
    setTimeout(() => automation.runReminders({ force: true, minDays: over }).catch((e) => inbox.notify(null, 'Payment reminders failed', e.message)), 2000);
    ok(res, `Sending payment reminders to parties with ${over ? `bills overdue more than ${over} days` : 'overdue bills'} (minimum amount and repeat days as per your reminder rules). This runs in the background; see Sent Log.`);
  } catch (e) { fail(res, e); }
});

/**
 * F4 Receivables in Tally: parties with their outstanding split by ageing slab.
 * Served from the connector's copy (Tally cannot be asked while it waits for this answer); the copy is
 * refreshed a moment later in the background, so reopening the screen shows the latest figures.
 * head=1: column labels, totals, "as of" time; otherwise one ROW per party.
 */
r.get('/receivables', (req, res) => {
  const ageing = require('./ageing');
  const co = tally.currentCompany() || '';
  const snap = ageing.snapshot(co);
  ageing.kick(co);
  const lab = ageing.labels(); const n2 = (x) => (x ? Number(x).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  const saved = Object.fromEntries(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
  const rows = (snap?.rows || []).slice().sort((a, b) => (b.slab - a.slab) || (b.amount - a.amount));
  const col = (i) => `S${i}`;
  if (yes(req.query.head, false)) {
    const tot = Array(5).fill(0); let all = 0;
    for (const o of rows) { o.ageing.forEach((x, i) => { if (i < 5) tot[i] += x; }); all += o.amount; }
    const head = { STATUS: 'OK', PARTY: 'Party', MOBILE: 'Mobile No.', TOTAL: 'Outstanding', OLDEST: 'Oldest', SLABTEXT: lab.slice(1).join(', ') };
    for (let i = 0; i < 5; i++) head[col(i)] = lab[i] || '';
    const totals = { TPARTY: `Total (${rows.length} part${rows.length === 1 ? 'y' : 'ies'})`, TTOTAL: n2(all) };
    for (let i = 0; i < 5; i++) totals[`T${i}`] = i < lab.length ? n2(tot[i]) : '';
    const when = snap ? snap.at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '';
    return send(res, { ...head, ...totals,
      MESSAGE: snap ? `Ageing by days overdue (due date = bill date + credit period) as of ${when}. Reopen F4 for the latest figures.  Alt+W reminder, Alt+S statement, F7 remind by days overdue.`
        : 'Reading receivables from Tally... press Esc and open F4 again in a few seconds.' });
  }
  sendRows(res, rows.map((o) => {
    const row = { PARTY: o.party, MOBILE: o.phone || saved[o.party] || '(no mobile no.)', TOTAL: n2(o.amount), OLDEST: o.slab > 0 ? lab[o.slab] : o.slab === 0 ? 'Not due' : 'Not bill-wise' };
    for (let i = 0; i < 5; i++) row[col(i)] = n2(o.ageing[i]);
    return row;
  }));
});

/* Tally screens are shared by whoever sits at the Tally PC: they show Company numbers only, never a team member's
   own WhatsApp (those chats are only in the dashboard, for the people allowed to see them) */
const COMPANY_ONLY = "cv.account_id IN (SELECT id FROM wa_accounts WHERE kind='company')";
r.get('/messages', (req, res) => {
  const rows = db.prepare(`SELECT m.*, COALESCE(c.name, c.ledger, '+' || c.phone) who FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id
    WHERE ${COMPANY_ONLY} ORDER BY m.id DESC LIMIT 120`).all();
  db.prepare(`UPDATE conversations SET unread=0 WHERE id IN (SELECT cv.id FROM conversations cv WHERE ${COMPANY_ONLY})`).run();
  sendRows(res, rows.length ? rows.map((m) => ({
    TIME: when(m.created_at), PARTY: m.who, DIR: m.direction === 'in' ? 'Received' : 'Sent',
    TEXT: cut((m.kind === 'document' ? `[PDF ${m.file_name}] ` : '') + m.body, 90),
    STATUS: m.direction === 'out' ? (STATUS[m.status] || m.status) : 'New',
  })) : [{ TIME: '', PARTY: 'No messages yet', DIR: '', TEXT: '', STATUS: '' }]);
});

/** Sent log: queued/failed jobs from Tally plus every message sent (with live WhatsApp status) */
r.get('/sent', (req, res) => {
  const jobs = db.prepare("SELECT * FROM jobs WHERE status IN ('queued','sending','failed') ORDER BY id DESC LIMIT 40").all().map((j) => ({
    at: ts(j.created_at), TIME: when(j.created_at), PARTY: j.party || '', WHAT: j.label,
    STATUS: j.status === 'failed' ? 'FAILED' : 'Sending...', COST: '', NOTE: j.status === 'failed' ? cut(j.error, 80) : cut(j.error || 'In queue', 60),
  }));
  const msgs = db.prepare(`SELECT m.*, COALESCE(m.party, c.name, c.phone) who FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts c ON c.id=cv.contact_id
    WHERE m.direction='out' AND (? = '' OR m.company IS NULL OR m.company = ?) AND ${COMPANY_ONLY}
      AND (m.meta IS NULL OR json_extract(m.meta, '$.source') IS NOT 'phone') ORDER BY m.id DESC LIMIT 150`).all(tally.currentCompany(), tally.currentCompany()).map((m) => ({
    at: ts(m.created_at), TIME: when(m.created_at), PARTY: m.who,
    // vouchers by their type and number ("Sales 4", "Receipt 5"), like Tally shows them
    WHAT: m.doc_type ? (m.doc_type === 'voucher' ? `${m.doc_vtype || LABEL.voucher}${m.doc_ref ? ' ' + m.doc_ref : ''}` : LABEL[m.doc_type] || m.doc_type) : cut(m.body, 40),
    // a failed message says why (e.g. "not on WhatsApp"); others say where they came from
    STATUS: STATUS[m.status] || m.status, NOTE: m.status === 'failed' && m.error ? cut(m.error, 80) : m.meta && m.meta.includes('"source":"tally"') ? 'from Tally' : (m.sent_by ? 'dashboard' : 'automatic'),
  }));
  const rows = [...jobs, ...msgs].sort((a, b) => (b.at || 0) - (a.at || 0)).map(({ at, ...x }) => x);
  sendRows(res, rows.length ? rows : [{ TIME: '', PARTY: 'Nothing sent yet', WHAT: '', STATUS: '', COST: '', NOTE: '' }]);
});

r.get('/ping', (req, res) => ok(res, 'WhatsApp Connector is running'));

// Preview a document in the browser before sending (Tally: Alt+V on the report forms). Nothing is sent.
r.get('/preview', async (req, res) => {
  try {
    const doc = await share.build(await toRequest(req.query));
    if (!doc.buffer) throw new Error('This document has no PDF.');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${doc.fileName}"`);
    res.end(doc.buffer);
  } catch (e) { res.status(400).type('text/plain').send(`Preview failed: ${e.message}`); }
});

// Tally's own invoice print: when chosen in Settings > Invoice design, the add-on exports the voucher with
// Tally's Export screen (exporting without that screen crashed TallyPrime 7.1) and sends the file it wrote.
r.get('/pdfdir', (req, res) => {
  if (settings.get('invoice').source !== 'tally') return send(res, { STATUS: 'OFF', MESSAGE: '' });
  // through the Tally Bridge Tally exports into the bridge's folder on its own PC; the bridge uploads the file
  if (req.bridge && req.get('x-bridge-pdfdir')) {
    let dir = '';
    try { dir = decodeURIComponent(req.get('x-bridge-pdfdir')); } catch { /* */ }
    if (dir) return send(res, { STATUS: 'OK', MESSAGE: dir.replace(/[\\/]+$/, '') + '\\' });
  }
  const dir = tallyPdfDir();
  try { // tidy up: exported PDFs older than 2 days
    for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); if (Date.now() - fs.statSync(p).mtimeMs > 2 * 86400000) fs.rmSync(p, { force: true }); }
  } catch { /* ignore */ }
  send(res, { STATUS: 'OK', MESSAGE: dir + path.sep });
});

// The Tally Bridge uploads a PDF Tally exported on its PC; the send that follows names the returned file
r.post('/upload', express.raw({ type: 'application/pdf', limit: '25mb' }), (req, res) => {
  if (!req.bridge) return res.status(403).json({ error: 'Only the Tally Bridge uploads files.' });
  if (!Buffer.isBuffer(req.body) || req.body.length < 5 || req.body.subarray(0, 5).toString() !== '%PDF-') return res.status(400).json({ error: 'Not a PDF file.' });
  const name = `br_${Date.now()}_${String(req.query.name || 'tally.pdf').replace(/[^\w.-]/g, '_').slice(-80)}`;
  const file = name.toLowerCase().endsWith('.pdf') ? name : name + '.pdf';
  fs.writeFileSync(path.join(tallyPdfDir(), file), req.body);
  res.json({ file });
});

/** Tally F12: invoice PDF format (STATUS TALLY / CONNECTOR); with set=Tally/Connector changes it (same as dashboard > Settings > Invoice design) */
r.get('/invoice-format', (req, res) => {
  const inv = settings.get('invoice');
  const want = String(req.query.set || '').toLowerCase();
  if (want === 'tally' || want === 'connector') settings.set('invoice', { ...inv, source: want });
  const tallyFmt = settings.get('invoice').source === 'tally';
  send(res, { STATUS: tallyFmt ? 'TALLY' : 'CONNECTOR', MESSAGE: `Invoice PDF: ${tallyFmt ? "Tally's own print format" : "the connector's design"}.` });
});

/** Tally F12: is WhatsApp on for this company (STATUS ON/OFF); with set=Yes/No switches it */
r.get('/company', (req, res) => {
  const co = tally.currentCompany();
  if (req.query.set !== undefined && co) companies.setEnabled(co, yes(req.query.set, true));
  const on = companies.isEnabled(co);
  send(res, { STATUS: on ? 'ON' : 'OFF', MESSAGE: co ? `WhatsApp is ${on ? 'ON' : 'OFF'} for ${co}.` : '' });
});

/**
 * Tally F12 "WhatsApp Configuration": automatic sending and business details, read and saved from inside Tally.
 * Without set=1 it only reads. With several companies the values are this company's own (company profile),
 * otherwise the main settings (the same ones the dashboard shows).
 */
r.get('/config', (req, res) => {
  try {
    const co = tally.currentCompany() || '';
    const perCompany = !!co && companies.cfg().known.length > 1;
    const q = req.query;
    if (yes(q.set, false)) {
      const a = companies.automationFor(co);
      const time = (v, def) => (/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(v || '').trim()) ? String(v).trim().padStart(5, '0') : def);
      const num = (v, def, min = 0) => { const n = Number(String(v ?? '').replace(/[^0-9.]/g, '')); return Number.isFinite(n) && String(v ?? '').trim() !== '' ? Math.max(min, n) : def; };
      const patch = {
        autoSend: yes(q.autosend, a.autoSend), dailySend: yes(q.dailysend, a.dailySend), dailySendTime: time(q.dailytime, a.dailySendTime),
        reminders: yes(q.reminders, a.reminders), reminderEveryDays: num(q.remdays, a.reminderEveryDays, 1), reminderMinAmount: num(q.remmin, a.reminderMinAmount),
        ownerSummary: yes(q.summary, a.ownerSummary), ownerSummaryTime: time(q.sumtime, a.ownerSummaryTime),
        ownerPhones: q.owners !== undefined ? String(q.owners).split(/[,;\s]+/).map(digits).filter((p) => p.length >= 11).join(', ') : a.ownerPhones,
        monthlyStatements: yes(q.monthly, a.monthlyStatements),
      };
      const biz = { name: String(q.bizname ?? '').trim(), gstin: String(q.gstin ?? '').trim().toUpperCase(), upiId: String(q.upi ?? '').trim() };
      if (biz.upiId && !/^[\w.-]{2,}@[a-zA-Z]{2,}$/.test(biz.upiId)) throw new Error(`UPI ID "${biz.upiId}" does not look right (example: business@okhdfcbank). Nothing was saved.`);
      if (biz.gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(biz.gstin)) throw new Error(`GSTIN "${biz.gstin}" should be 15 characters (example: 27ABCDE1234F1Z5). Nothing was saved.`);
      // ageing slabs and the reminder PDF are the same for every company (main settings)
      const main = {};
      if (q.slabs !== undefined) { try { main.ageingSlabs = require('./ageing').parseSlabs(q.slabs); } catch (e) { throw new Error(`${e.message}. Nothing was saved.`); } }
      if (q.remletter !== undefined) main.reminderPdf = yes(q.remletter) ? 'letter' : 'statement';
      if (Object.keys(main).length) settings.set('automation', { ...settings.get('automation'), ...main });
      if (perCompany) {
        const p = companies.profile(co);
        companies.setProfile(co, { automation: { ...(p.automation || {}), ...patch }, displayName: biz.name || p.displayName || '', gstin: biz.gstin, upiId: biz.upiId });
      } else {
        settings.set('automation', { ...settings.get('automation'), ...patch });
        const b = settings.get('business');
        settings.set('business', { ...b, name: biz.name || b.name, gstin: biz.gstin, upiId: biz.upiId });
      }
    }
    const a = companies.automationFor(co); const b = companies.business(co);
    const yn = (v) => (v ? 'Yes' : 'No');
    send(res, {
      STATUS: 'OK', MESSAGE: perCompany ? `Saved for ${co} only (each company has its own settings).` : 'Saved.',
      AUTOSEND: yn(a.autoSend), DAILYSEND: yn(a.dailySend), DAILYTIME: a.dailySendTime, REMINDERS: yn(a.reminders),
      REMDAYS: String(a.reminderEveryDays), REMMIN: String(a.reminderMinAmount), SUMMARY: yn(a.ownerSummary), SUMTIME: a.ownerSummaryTime,
      OWNERS: a.ownerPhones || '', MONTHLY: yn(a.monthlyStatements), BIZNAME: b.name || '', GSTIN: b.gstin || '', UPI: b.upiId || '',
      SLABS: require('./ageing').slabs().join(', '), REMLETTER: yn(settings.get('automation').reminderPdf !== 'statement'),
    });
  } catch (e) { fail(res, e); }
});

module.exports = r;
module.exports.worker = worker;
