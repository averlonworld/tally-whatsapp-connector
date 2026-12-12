/**
 * Background automation:
 *  - Auto-send: watches Tally for newly created vouchers (e.g. Sales invoices) and sends them to the party.
 *  - Receipt thanks: sends a thank-you message when a Receipt voucher is entered.
 *  - Payment reminders: once a day, reminds parties with overdue outstanding balances.
 */
const db = require('./db');
const tally = require('./tally');
const settings = require('./settings');
const wa = require('./whatsapp');
const inbox = require('./inbox');

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }; // local date (UTC was the day before until 5:30 AM in India)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keyOf = (v) => `${tally.currentCompany() ? tally.currentCompany() + '|' : ''}${v.type}|${v.number}|${v.date}`;
const legacyKey = (v) => `${v.type}|${v.number}|${v.date}`; // before companies were tracked
const companies = require('./companies');
const cfgA = () => companies.automationFor(tally.currentCompany());
const coKey = (k) => (tally.currentCompany() ? `${k}:${tally.currentCompany()}` : k);
const lastPollAt = {};
let busy = false;
const status = { lastPoll: null, lastPollResult: '', lastReminderRun: null, lastReminderResult: '' };

function watchedTypes() {
  const a = cfgA();
  const types = new Set(a.autoSend ? a.autoSendTypes : []);
  if (a.receiptThanks) types.add('Receipt');
  return [...types];
}

/** Mark all of today's existing vouchers as already seen, so enabling auto-send never blasts old vouchers.
 *  Returns false when Tally could not be read (nothing is marked as done then: the next round tries again). */
async function baseline() {
  const ins = db.prepare('INSERT OR IGNORE INTO auto_seen (key) VALUES (?)');
  let ok = true;
  for (const type of watchedTypes()) {
    try { (await tally.getVouchers({ type, from: today(), to: today() })).forEach((v) => ins.run(keyOf(v))); } catch { ok = false; /* Tally offline */ }
  }
  if (ok) settings.setRaw(coKey('autoBaseline'), new Date().toISOString());
  return ok;
}

/** Has this company been looked at before? A new install, or a company opened for the first time, has not: the
 *  vouchers already in it are not "new" and get no automatic message (payment thanks are on by default). */
function watchedBefore() {
  if (settings.raw(coKey('autoBaseline'))) return true;
  const co = tally.currentCompany();
  // watched before this check existed: it has seen vouchers already
  const old = co
    ? db.prepare('SELECT 1 FROM auto_seen WHERE substr(key, 1, ?) = ? LIMIT 1').get(co.length + 1, co + '|')
    : db.prepare('SELECT 1 FROM auto_seen LIMIT 1').get();
  if (old) settings.setRaw(coKey('autoBaseline'), new Date().toISOString());
  return !!old;
}

async function pollVouchers({ force = false } = {}) {
  const a = cfgA();
  const types = watchedTypes();
  if (!types.length) return { sent: 0, skipped: 'Automation is off' };
  if (!wa.isConnected()) return { sent: 0, skipped: 'WhatsApp not connected' };
  const co = tally.currentCompany();
  if (!force && Date.now() - (lastPollAt[co] || 0) < Math.max(1, a.pollMinutes) * 60000) return { sent: 0, skipped: 'Not due' };
  lastPollAt[co] = Date.now();
  if (!watchedBefore()) {
    const ok = await baseline();
    status.lastPoll = new Date().toISOString();
    status.lastPollResult = `${co ? co + ': ' : ''}${ok ? "first check: today's vouchers already in Tally are not sent" : 'Tally not reachable'}`;
    return { sent: 0, skipped: ok ? 'First check of this company: vouchers already in Tally are not sent' : 'Tally not reachable' };
  }
  const share = require('./share');
  const already = inbox.sentDocs('voucher', co); // e.g. sent from Tally's save question
  let sent = 0; const errors = []; let blocked = '';
  for (const type of types) {
    if (blocked) break;
    let vouchers;
    try { vouchers = await tally.getVouchers({ type, from: today(), to: today() }); }
    catch (e) { errors.push(`Tally: ${e.message}`); break; }
    for (const v of vouchers) {
      const key = keyOf(v);
      if (db.prepare('SELECT 1 FROM auto_seen WHERE key=? OR key=?').get(key, legacyKey(v))) continue;
      db.prepare('INSERT OR IGNORE INTO auto_seen (key) VALUES (?)').run(key);
      if (already.has(v.number, v.type)) continue; // already sent by hand
      try {
        await share.share({ docType: 'voucher', number: v.number, voucherType: v.type, includePayment: a.includePayment, auto: true }, null);
        sent++;
        await sleep(2500);
      } catch (e) {
        if (['LICENSE', 'LIMIT', 'OFFLINE'].includes(e.code)) { // not this voucher's fault: try it again on a later round
          db.prepare('DELETE FROM auto_seen WHERE key=?').run(key);
          blocked = e.message;
          break;
        }
        errors.push(`${v.type} ${v.number}: ${e.message}`);
        inbox.notify(null, `Auto-send failed: ${v.type} ${v.number}`, e.message);
      }
    }
  }
  status.lastPoll = new Date().toISOString();
  status.lastPollResult = `${co ? co + ': ' : ''}${sent} sent${errors.length ? `, ${errors.length} failed` : ''}${blocked ? ` (waiting: ${blocked})` : ''}`;
  if (sent) inbox.notify(null, 'Auto-send', `${sent} document(s) sent automatically from Tally`);
  return { sent, errors };
}

/** minDays: only parties with a bill overdue more than this many days (Tally F7 / dashboard), else the reminder rule */
async function runReminders({ force = false, minDays } = {}) {
  const a = cfgA();
  const over = minDays !== undefined && minDays !== null && minDays !== '' ? Math.max(0, Number(minDays) || 0) : Math.max(0, Number(a.reminderMinOverdue) || 0);
  if (!force && !a.reminders) return { sent: 0, skipped: 'Reminders are off' };
  if (!wa.isConnected()) return { sent: 0, skipped: 'WhatsApp not connected' };
  if (!force) {
    if (new Date().getHours() < Number(a.reminderHour)) return { sent: 0, skipped: 'Not time yet' };
    if (settings.raw(coKey('lastReminderRun')) === JSON.stringify(today())) return { sent: 0, skipped: 'Already ran today' };
  }
  settings.set(coKey('lastReminderRun'), today());
  const share = require('./share');
  const list = await tally.getOutstanding();
  let sent = 0, recent = 0; const errors = [];
  for (const o of list) {
    if (o.amount < Number(a.reminderMinAmount)) continue;
    if (o.bills.length && o.maxOverdue <= over) continue; // nothing overdue (long enough) yet
    if (!o.bills.length && over > 0) continue; // not bill-wise: its age is unknown, so only "all overdue" includes it
    const last = db.prepare(`SELECT created_at FROM messages WHERE doc_type='reminder' AND party=? AND status!='failed' AND ${wa.realOnly()} ORDER BY id DESC LIMIT 1`).get(o.party);
    if (last && (Date.now() - new Date(last.created_at.replace(' ', 'T') + 'Z').getTime()) < Number(a.reminderEveryDays) * 86400000) { recent++; continue; }
    try {
      await share.share({ docType: 'reminder', ledger: o.party, auto: true }, null);
      db.prepare('INSERT INTO reminders_log (party, amount) VALUES (?,?)').run(o.party, o.amount);
      sent++;
      await sleep(3000);
    } catch (e) { errors.push(`${o.party}: ${e.message}`); }
  }
  status.lastReminderRun = new Date().toISOString();
  status.lastReminderResult = `${tally.currentCompany() ? tally.currentCompany() + ': ' : ''}${sent} reminder(s) sent${over ? ` (bills overdue more than ${over} days)` : ''}${recent ? `, ${recent} already reminded in the last ${a.reminderEveryDays} day(s)` : ''}${errors.length ? `, ${errors.length} skipped (${errors.slice(0, 3).join('; ')})` : ''}`;
  inbox.notify(null, 'Payment reminders', status.lastReminderResult);
  return { sent, errors };
}

/** Daily schedule: at the set time, send all of today's vouchers (chosen types) that were not sent yet */
async function runDailySend({ force = false } = {}) {
  const a = cfgA();
  if (!force && !a.dailySend) return { skipped: 'Daily send is off' };
  if (!wa.isConnected()) return { skipped: 'WhatsApp not connected' };
  if (!force) {
    const [h, m] = String(a.dailySendTime || '17:00').split(':').map(Number);
    const now = new Date();
    if (now.getHours() * 60 + now.getMinutes() < h * 60 + (m || 0)) return { skipped: 'Not time yet' };
    if (settings.raw(coKey('lastDailySend')) === JSON.stringify(today())) return { skipped: 'Already ran today' };
  }
  settings.set(coKey('lastDailySend'), today());
  const bulk = require('./bulk');
  const r = await bulk.queueDay({ types: a.dailySendTypes || [], pay: a.includePayment });
  status.lastDailySend = new Date().toISOString();
  status.lastDailySendResult = `${tally.currentCompany() ? tally.currentCompany() + ': ' : ''}${bulk.summary(r)}`;
  inbox.notify(null, 'Daily send', status.lastDailySendResult);
  return r;
}

const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const atTime = (hhmm) => { const [h, m] = String(hhmm || '00:00').split(':').map(Number); const n = new Date(); return n.getHours() * 60 + n.getMinutes() >= h * 60 + (m || 0); };

/** The owner's daily business summary (text): vouchers of the day by type, receivables, WhatsApp activity */
async function buildSummary(date = today()) {
  const co = tally.currentCompany();
  const name = companies.displayName(co);
  const vouchers = (await tally.getVouchers({ from: date, to: date })).filter((v) => v.date === date);
  const byType = {};
  for (const v of vouchers) { const t = (byType[v.type] = byType[v.type] || { n: 0, amt: 0 }); t.n++; t.amt += Number(v.total) || 0; }
  const order = ['Sales', 'Receipt', 'Purchase', 'Payment', 'Sales Order', 'Purchase Order', 'Credit Note', 'Debit Note', 'Journal', 'Contra'];
  const types = Object.keys(byType).sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  const out = await tally.getOutstanding().catch(() => []);
  const recv = out.reduce((s, o) => s + o.amount, 0);
  const overdue = out.filter((o) => o.maxOverdue > 0);
  const wam = db.prepare(`SELECT SUM(status!='failed') ok, SUM(status='failed') bad FROM messages WHERE direction='out' AND created_at >= datetime('now','localtime','start of day','utc') AND ${wa.realOnly()}`).get();
  const d = new Date(date);
  const lines = [`📊 *Daily summary – ${name}*`, d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }), ''];
  if (types.length) types.forEach((t) => lines.push(`*${t}:* ${byType[t].n} – ${inr(byType[t].amt)}`));
  else lines.push('No vouchers entered today.');
  lines.push('', `*To receive:* ${inr(recv)} from ${out.length} part${out.length === 1 ? 'y' : 'ies'}${overdue.length ? ` (${overdue.length} overdue)` : ''}`);
  if (out.length) lines.push(`Top: ${out.slice(0, 3).map((o) => `${o.party} ${inr(o.amount)}`).join(', ')}`);
  lines.push('', `*WhatsApp today:* ${wam.ok || 0} sent${wam.bad ? `, ${wam.bad} failed` : ''}`);
  return lines.join('\n');
}

async function runOwnerSummary({ force = false } = {}) {
  const a = cfgA();
  if (!force && !a.ownerSummary) return { skipped: 'Daily summary is off' };
  const share = require('./share');
  const phones = share.parsePhones(a.ownerPhones);
  if (!phones.length) return { skipped: 'Add your WhatsApp number for the daily summary' };
  if (!wa.isConnected()) return { skipped: 'WhatsApp not connected' };
  if (!force) {
    if (!atTime(a.ownerSummaryTime || '20:00')) return { skipped: 'Not time yet' };
    if (settings.raw(coKey('lastOwnerSummary')) === JSON.stringify(today())) return { skipped: 'Already sent today' };
  }
  settings.set(coKey('lastOwnerSummary'), today());
  const text = await buildSummary();
  let sent = 0; const errors = [];
  for (const phone of phones) {
    try { await wa.send({ phone, text, contactName: 'Owner', docType: 'summary', docRef: today() }); sent++; } catch (e) { errors.push(`+${phone}: ${e.message}`); }
  }
  status.lastOwnerSummary = new Date().toISOString();
  status.lastOwnerSummaryResult = `${tally.currentCompany() ? tally.currentCompany() + ': ' : ''}sent to ${sent} number(s)${errors.length ? `, failed: ${errors.join('; ')}` : ''}`;
  return { sent, errors, text };
}

/** Month-end statements: on the chosen day, last month's statement to every party with a balance (queued, limits apply) */
async function runMonthlyStatements({ force = false } = {}) {
  const a = cfgA();
  if (!force && !a.monthlyStatements) return { skipped: 'Monthly statements are off' };
  if (!wa.isConnected()) return { skipped: 'WhatsApp not connected' };
  const now = new Date();
  const month = now.toISOString().slice(0, 7);
  if (!force) {
    if (now.getDate() < Number(a.monthlyDay || 1) || !atTime('10:00')) return { skipped: 'Not time yet' };
    if (settings.raw(coKey('lastMonthly')) === JSON.stringify(month)) return { skipped: 'Already sent this month' };
  }
  settings.set(coKey('lastMonthly'), month);
  const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const last = new Date(now.getFullYear(), now.getMonth(), 0);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const list = (await tally.getOutstanding()).filter((o) => o.amount >= Number(a.monthlyMinAmount || 0));
  const saved = new Map(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
  const ins = db.prepare('INSERT INTO jobs (req, label, party) VALUES (?,?,?)');
  let queued = 0; const noPhone = [];
  for (const o of list) {
    if (!o.phone && !saved.get(o.party)) { noPhone.push(o.party); continue; }
    ins.run(JSON.stringify({ doc: 'ledger', ledger: o.party, party: o.party, from: iso(first), tdate: iso(last), pay: a.includePayment ? 'Yes' : 'No', bulk: 'Yes', co: tally.currentCompany() }), `Statement ${o.party}`, o.party);
    queued++;
  }
  if (queued) require('./tdl').worker();
  status.lastMonthly = new Date().toISOString();
  status.lastMonthlyResult = `${tally.currentCompany() ? tally.currentCompany() + ': ' : ''}${queued} statement(s) for ${first.toLocaleString('en-IN', { month: 'long', year: 'numeric' })} being sent${noPhone.length ? `, ${noPhone.length} without mobile number` : ''}`;
  inbox.notify(null, 'Monthly statements', status.lastMonthlyResult);
  return { queued, noPhone, message: status.lastMonthlyResult };
}

function start() {
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      // every company open in Tally where WhatsApp is on, each with its own automation settings
      let open = [];
      try { open = (await tally.getCompanies()).filter((c) => companies.isEnabled(c)); open.forEach(companies.remember); } catch { /* Tally offline */ }
      // no company open (Tally starting, on Select Company or a company's login box): ask Tally nothing else
      for (const co of open) {
        await tally.withCompany(co, async () => {
          for (const job of [pollVouchers, runReminders, runDailySend, runOwnerSummary, runMonthlyStatements]) {
            try { await job(); } catch (e) { console.error(`automation ${co} ${job.name}:`, e.message); }
          }
        });
      }
    } catch (e) { console.error('automation:', e.message); }
    busy = false;
  }, 60000);
}

module.exports = { start, baseline, pollVouchers, runReminders, runDailySend, runOwnerSummary, runMonthlyStatements, buildSummary, status };
