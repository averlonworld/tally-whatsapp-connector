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

const today = () => new Date().toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const keyOf = (v) => `${v.type}|${v.number}|${v.date}`;
let lastPoll = 0;
let busy = false;
const status = { lastPoll: null, lastPollResult: '', lastReminderRun: null, lastReminderResult: '' };

function watchedTypes() {
  const a = settings.get('automation');
  const types = new Set(a.autoSend ? a.autoSendTypes : []);
  if (a.receiptThanks) types.add('Receipt');
  return [...types];
}

/** Mark all of today's existing vouchers as already seen, so enabling auto-send never blasts old vouchers. */
async function baseline() {
  const ins = db.prepare('INSERT OR IGNORE INTO auto_seen (key) VALUES (?)');
  for (const type of watchedTypes()) {
    try { (await tally.getVouchers({ type, from: today(), to: today() })).forEach((v) => ins.run(keyOf(v))); } catch { /* Tally offline */ }
  }
}

async function pollVouchers({ force = false } = {}) {
  const a = settings.get('automation');
  const types = watchedTypes();
  if (!types.length) return { sent: 0, skipped: 'Automation is off' };
  if (!wa.isConnected()) return { sent: 0, skipped: 'WhatsApp not connected' };
  if (!force && Date.now() - lastPoll < Math.max(1, a.pollMinutes) * 60000) return { sent: 0, skipped: 'Not due' };
  lastPoll = Date.now();
  const share = require('./share');
  let sent = 0; const errors = [];
  for (const type of types) {
    let vouchers;
    try { vouchers = await tally.getVouchers({ type, from: today(), to: today() }); }
    catch (e) { errors.push(`Tally: ${e.message}`); break; }
    for (const v of vouchers) {
      const key = keyOf(v);
      if (db.prepare('SELECT 1 FROM auto_seen WHERE key=?').get(key)) continue;
      db.prepare('INSERT OR IGNORE INTO auto_seen (key) VALUES (?)').run(key);
      try {
        await share.share({ docType: 'voucher', number: v.number, voucherType: v.type, includePayment: a.includePayment, auto: true }, null);
        sent++;
        await sleep(2500);
      } catch (e) {
        errors.push(`${v.type} ${v.number}: ${e.message}`);
        inbox.notify(null, `Auto-send failed: ${v.type} ${v.number}`, e.message);
      }
    }
  }
  status.lastPoll = new Date().toISOString();
  status.lastPollResult = `${sent} sent${errors.length ? `, ${errors.length} failed` : ''}`;
  if (sent) inbox.notify(null, 'Auto-send', `${sent} document(s) sent automatically from Tally`);
  return { sent, errors };
}

async function runReminders({ force = false } = {}) {
  const a = settings.get('automation');
  if (!force && !a.reminders) return { sent: 0, skipped: 'Reminders are off' };
  if (!wa.isConnected()) return { sent: 0, skipped: 'WhatsApp not connected' };
  if (!force) {
    if (new Date().getHours() < Number(a.reminderHour)) return { sent: 0, skipped: 'Not time yet' };
    if (settings.raw('lastReminderRun') === JSON.stringify(today())) return { sent: 0, skipped: 'Already ran today' };
  }
  settings.set('lastReminderRun', today());
  const share = require('./share');
  const list = await tally.getOutstanding();
  let sent = 0, recent = 0; const errors = [];
  for (const o of list) {
    if (o.amount < Number(a.reminderMinAmount)) continue;
    if (o.bills.length && o.maxOverdue <= 0) continue; // nothing overdue yet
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
  status.lastReminderResult = `${sent} reminder(s) sent${recent ? `, ${recent} already reminded in the last ${a.reminderEveryDays} day(s)` : ''}${errors.length ? `, ${errors.length} skipped (${errors.slice(0, 3).join('; ')})` : ''}`;
  inbox.notify(null, 'Payment reminders', status.lastReminderResult);
  return { sent, errors };
}

/** Daily schedule: at the set time, send all of today's vouchers (chosen types) that were not sent yet */
async function runDailySend({ force = false } = {}) {
  const a = settings.get('automation');
  if (!force && !a.dailySend) return { skipped: 'Daily send is off' };
  if (!wa.isConnected()) return { skipped: 'WhatsApp not connected' };
  if (!force) {
    const [h, m] = String(a.dailySendTime || '17:00').split(':').map(Number);
    const now = new Date();
    if (now.getHours() * 60 + now.getMinutes() < h * 60 + (m || 0)) return { skipped: 'Not time yet' };
    if (settings.raw('lastDailySend') === JSON.stringify(today())) return { skipped: 'Already ran today' };
  }
  settings.set('lastDailySend', today());
  const bulk = require('./bulk');
  const r = await bulk.queueDay({ types: a.dailySendTypes || [], pay: a.includePayment });
  status.lastDailySend = new Date().toISOString();
  status.lastDailySendResult = bulk.summary(r);
  inbox.notify(null, 'Daily send', status.lastDailySendResult);
  return r;
}

function start() {
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await pollVouchers(); await runReminders(); await runDailySend(); } catch (e) { console.error('automation:', e.message); }
    busy = false;
  }, 60000);
}

module.exports = { start, baseline, pollVouchers, runReminders, runDailySend, status };
