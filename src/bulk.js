/**
 * Send a whole day's vouchers in one go: queues every voucher of the day (of the chosen types) that has a party
 * with a WhatsApp number and was not sent yet. The background worker (tdl.js) then sends them one by one,
 * respecting the sending limits. Used by Tally (F9 on the WhatsApp screen), the dashboard and the daily schedule.
 */
const db = require('./db');
const tally = require('./tally');
const wa = require('./whatsapp');

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }; // local date (UTC was the day before until 5:30 AM in India)

async function queueDay({ date = today(), types = [], pay = true, tu } = {}) {
  const all = await tally.getVouchers({ from: date, to: date });
  const wanted = all.filter((v) => v.date === date && v.party && (!types.length || types.includes(v.type)));
  const co = tally.currentCompany();
  const sent = require('./inbox').sentDocs('voucher', co);
  const queuedNow = new Set(db.prepare("SELECT json_extract(req,'$.vtype') t, json_extract(req,'$.num') n, json_extract(req,'$.co') c FROM jobs WHERE status IN ('queued','sending') AND json_extract(req,'$.doc')='voucher'")
    .all().filter((r) => !co || !r.c || r.c === co).map((r) => `${r.t || ''}|${r.n}`));
  const phones = new Map((await tally.getLedgers()).map((l) => [l.name, l.phone]));
  db.prepare('SELECT ledger, phone FROM ledger_phones').all().forEach((x) => { if (!phones.get(x.ledger)) phones.set(x.ledger, x.phone); });

  const result = { date, total: wanted.length, queued: 0, already: 0, noPhone: [] };
  const ins = db.prepare('INSERT INTO jobs (req, label, party) VALUES (?,?,?)');
  for (const v of wanted) {
    if (sent.has(v.number, v.type) || queuedNow.has(`${v.type}|${v.number}`) || queuedNow.has(`|${v.number}`)) { result.already++; continue; }
    if (!phones.get(v.party)) { result.noPhone.push(`${v.number} (${v.party})`); continue; }
    ins.run(JSON.stringify({ doc: 'voucher', num: v.number, vtype: v.type, party: v.party, pay: pay ? 'Yes' : 'No', bulk: 'Yes', co: tally.currentCompany(), tu: tu || undefined }), `${v.type} ${v.number}`, v.party);
    result.queued++;
  }
  if (result.queued) require('./tdl').worker();
  return result;
}

function summary(r) {
  const parts = [`${r.queued} voucher(s) of ${r.date} are being sent on WhatsApp`];
  if (r.already) parts.push(`${r.already} already sent`);
  if (r.noPhone.length) parts.push(`${r.noPhone.length} skipped - no mobile number: ${r.noPhone.slice(0, 5).join(', ')}${r.noPhone.length > 5 ? '...' : ''}`);
  if (!r.total) return `No vouchers found for ${r.date}.`;
  const s = wa.limitStatus();
  const left = Number(s.perDay) > 0 ? Number(s.perDay) - s.day : Infinity;
  if (r.queued > left) parts.push(`the daily limit allows ${Math.max(0, left)} more today, the rest go out automatically after it resets`);
  return parts.join('. ') + '.';
}

module.exports = { queueDay, summary };
