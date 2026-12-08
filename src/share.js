/** Builds Tally documents (PDF + payment QR + templated message) and sends them over WhatsApp */
const db = require('./db');
const tally = require('./tally');
const pdf = require('./pdf');
const payments = require('./payments');
const wa = require('./whatsapp');
const settings = require('./settings');
const ageing = require('./ageing');
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const safe = (s) => String(s || '').replace(/[^a-z0-9\-_]+/gi, '_');
const fmtDate = (d) => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? d : x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };

function fill(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function paymentText(payment) {
  if (!payment) return '';
  const b = require('./companies').business(tally.currentCompany());
  return [payment.url && `💳 Pay online: ${payment.url}`, payment.upi && `📱 UPI: *${b.upiId}* (or scan the QR code in the PDF)`].filter(Boolean).join('\n');
}

/** Message template by kind of voucher (custom types such as "Tax Invoice" follow their Tally base type) */
function templateFor(kind) {
  const t = settings.get('templates');
  const by = { Sales: t.invoice, 'Sales Order': t.salesOrder, 'Purchase Order': t.purchaseOrder, Receipt: t.receipt,
    Quotation: t.quotation, 'Proforma Invoice': t.proforma, 'Delivery Note': t.deliveryNote };
  return by[kind] || t.voucher;
}

/** "🚚 E-Way Bill *331001234567* (05 Dec 2026) · Vehicle MH12AB1234 · VRL Logistics · LR 5521" */
function dispatchText(x) {
  if (!x) return '';
  const parts = [x.ewayNo && `E-Way Bill *${x.ewayNo}*${x.ewayDate ? ` (${fmtDate(x.ewayDate)})` : ''}`, x.vehicle && `Vehicle ${x.vehicle}`,
    x.transporter, x.lrNo && `LR/Doc ${x.lrNo}`].filter(Boolean);
  return parts.length ? `🚚 ${parts.join(' · ')}` : '';
}
/** Puts the dispatch line in a message whose template has no {dispatch}: before the sign-off */
function withDispatch(text, tpl, line) {
  if (!line || /\{dispatch\}/.test(tpl || '')) return text;
  const i = text.search(/\n\n(regards|thanks|thank you|warm regards)/i);
  return i > 0 ? `${text.slice(0, i)}\n${line}${text.slice(i)}` : `${text}\n${line}`;
}

const savedPhone = (ledger) => ledger && db.prepare('SELECT phone FROM ledger_phones WHERE ledger=?').get(ledger)?.phone;
function rememberPhone(ledger, phone) {
  if (!ledger || !phone) return;
  db.prepare('INSERT INTO ledger_phones (ledger,phone) VALUES (?,?) ON CONFLICT(ledger) DO UPDATE SET phone=excluded.phone').run(ledger, String(phone).replace(/[^0-9]/g, ''));
}
const phoneFor = (party) => party?.phone || savedPhone(party?.name) || '';

/** "9876543210, +91 98123 45678" -> ['919876543210', '919812345678'] (10 digits = India) */
function parsePhones(list) {
  return [...new Set(String(list || '').split(/[,;/\n]+/).map((p) => p.replace(/[^0-9]/g, ''))
    .map((d) => (d.length === 10 ? '91' + d : d)).filter((d) => d.length >= 11 && d.length <= 15))];
}
/** Extra numbers a party's documents always go to as well (besides the ledger's Mobile No.) */
const savedExtra = (ledger) => (ledger ? parsePhones(db.prepare('SELECT phones FROM ledger_cc WHERE ledger=?').get(ledger)?.phones) : []);
function saveExtra(ledger, phones) {
  if (!ledger) return;
  const list = parsePhones(Array.isArray(phones) ? phones.join(',') : phones);
  if (!list.length) db.prepare('DELETE FROM ledger_cc WHERE ledger=?').run(ledger);
  else db.prepare('INSERT INTO ledger_cc (ledger,phones) VALUES (?,?) ON CONFLICT(ledger) DO UPDATE SET phones=excluded.phones').run(ledger, list.join(','));
}

async function build(req) {
  const { docType } = req;
  const b = settings.get('business');
  const co = tally.currentCompany();
  const base = { business: require('./companies').business(co).name, company: require('./companies').displayName(co) };
  const period = req.from || req.to ? ` for ${req.from ? fmtDate(req.from) : 'the start'} to ${req.to ? fmtDate(req.to) : 'date'}` : '';

  if (docType === 'voucher') {
    const v = (await tally.getVoucher(req.number, req.voucherType)) || (req.voucherType ? await tally.getVoucher(req.number) : null);
    if (!v) throw new Error(`Voucher ${req.number} not found in Tally`);
    const party = await tally.getLedger(v.party) || { name: v.party };
    const kind = v.kind || tally.kindOf(v.type, ['Sales', 'Sales Order', 'Purchase Order', 'Receipt', 'Delivery Note'].includes(v.type) ? v.type : '');
    // payment link / QR: invoices, orders and proforma invoices (advance); never on a quotation
    const wantsPay = req.includePayment !== false && ['Sales', 'Sales Order', 'Proforma Invoice'].includes(kind);
    const payment = wantsPay ? await payments.createPayment({ amount: v.total, voucherNo: v.number, party: v.party, phone: phoneFor(party) }) : null;
    // Tally's own print (exported by the add-on), else the connector's invoice design
    let buffer = null;
    if (req.tallyPdf) { try { buffer = require('fs').readFileSync(req.tallyPdf); } catch { buffer = null; } }
    if (!buffer) buffer = await pdf.voucherPdf(v, party, payment);
    const tpl = templateFor(kind); const disp = dispatchText(v.dispatch);
    const text = req.message || withDispatch(fill(tpl, { ...base, party: v.party, type: v.type, number: v.number, date: fmtDate(v.date), amount: inr(v.total), payment: paymentText(payment), dispatch: disp }), tpl, disp);
    return { buffer, fileName: `${safe(v.type)}_${safe(v.number)}.pdf`, docRef: v.number, docVtype: v.type, party, partyName: v.party, text,
      title: `${v.type} ${v.number}`, amount: v.total, contactType: /Purchase/.test(kind) ? 'supplier' : 'customer' };
  }

  if (docType === 'ledger' || docType === 'reminder' || docType === 'confirmation') {
    const st = await tally.getLedgerStatement(req.ledger, req.from, req.to);
    st.ledger = { name: req.ledger, ...(st.ledger || {}) };
    const due = st.closing < 0 ? -st.closing : 0; // Dr balance => party owes us
    const payment = docType !== 'confirmation' && req.includePayment !== false && due > 0
      ? await payments.createPayment({ amount: due, voucherNo: 'Outstanding', party: req.ledger, phone: phoneFor(st.ledger) }) : null;
    const t = settings.get('templates');
    let text, buffer = null, fileName = '';
    if (docType === 'confirmation') {
      // Confirmation of Accounts: balance as on the period end, with a reply slip and the ledger account
      if (req.from) st.from = req.from; if (req.to) st.to = req.to; // the letter shows the period that was asked for
      const bal = `${inr(Math.abs(st.closing))} ${Math.abs(st.closing) < 0.005 ? '(Nil)' : st.closing < 0 ? 'Dr' : 'Cr'}`;
      text = req.message || fill(t.confirmation, { ...base, party: req.ledger, balance: bal, date: fmtDate(req.to || new Date()), period });
      return { buffer: await pdf.confirmationPdf(st), fileName: `Confirmation_of_Accounts_${safe(req.ledger)}.pdf`, docRef: req.ledger, party: st.ledger, partyName: req.ledger, text,
        title: `Confirmation of accounts – ${req.ledger}`, amount: Math.abs(st.closing) };
    }
    if (docType === 'reminder') {
      const bills = (await tally.getBills()).filter((x) => x.party === req.ledger).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      // each bill with its due date (when Tally has a credit period) and days overdue
      const billLines = bills.length ? 'Pending bills:\n' + bills.map((x) => `• ${x.ref} (${fmtDate(x.date)}${x.dueDate && x.dueDate !== x.date ? `, due ${fmtDate(x.dueDate)}` : ''}) – ${inr(x.amount)}${x.overdueDays ? ` – *${x.overdueDays} days overdue*` : ' – not due yet'}`).join('\n') : '';
      text = req.message || fill(t.reminder, { ...base, party: req.ledger, amount: inr(due), balance: inr(due), bills: billLines, ageing: ageing.summaryText(bills), payment: paymentText(payment), period });
      const a = settings.get('automation');
      const attach = req.attachStatement !== undefined ? req.attachStatement : a.reminderAttachStatement;
      // the PDF: a formal reminder letter (pending bills, due dates, days overdue, ageing) or the ledger statement
      const letter = (req.reminderPdf || a.reminderPdf) !== 'statement';
      if (attach) buffer = letter ? await pdf.reminderLetterPdf(st, bills, payment, due) : await pdf.ledgerPdf(st, payment, due);
      if (attach && letter) fileName = `Reminder_${safe(req.ledger)}.pdf`;
    } else {
      text = req.message || fill(t.ledger, { ...base, party: req.ledger, balance: `${inr(Math.abs(st.closing))} ${st.closing < 0 ? 'Dr' : 'Cr'}`, amount: inr(due), payment: paymentText(payment), period });
      buffer = await pdf.ledgerPdf(st, payment, due);
    }
    return { buffer, fileName: fileName || `Statement_${safe(req.ledger)}.pdf`, docRef: req.ledger, party: st.ledger, partyName: req.ledger, text,
      title: docType === 'reminder' ? `Payment reminder – ${req.ledger}` : `Statement – ${req.ledger}`, amount: due };
  }

  if (docType === 'balance-sheet' || docType === 'profit-loss') {
    const bs = docType === 'balance-sheet';
    const data = bs ? await tally.getBalanceSheet(req.to) : await tally.getProfitLoss(req.from, req.to);
    const report = bs ? 'Balance Sheet' : 'Profit & Loss statement';
    return { buffer: await (bs ? pdf.balanceSheetPdf(data) : pdf.profitLossPdf(data)), fileName: bs ? 'Balance_Sheet.pdf' : 'Profit_and_Loss.pdf',
      docRef: bs ? 'Balance Sheet' : 'Profit & Loss', title: report,
      text: req.message || fill(settings.get('templates').report, { ...base, report, period: bs ? (req.to ? ` as on ${fmtDate(req.to)}` : '') : period }) };
  }
  throw new Error('Unknown document type');
}

async function share(req, userId) {
  const doc = await build(req);
  const phone = req.phone || phoneFor(doc.party);
  if (!phone) throw new Error(`No WhatsApp number for ${doc.partyName || 'recipient'}. Enter one (it will be remembered) or add Mobile No. to the ledger in Tally.`);
  if (req.phone && doc.partyName && req.phone !== doc.party?.phone) rememberPhone(doc.partyName, req.phone);
  const meta = { ...req, message: undefined, phone: undefined };
  const party = doc.partyName || req.recipientName;
  const msgFor = (to) => ({
    accountId: req.accountId, // WhatsApp number chosen in Tally (none: the company's number)
    phone: to, text: req.note ? `${doc.text}\n\n${req.note}` : doc.text, userId, contactName: party, ledger: party, contactType: doc.contactType,
    meta, party,
    document: doc.buffer ? { buffer: doc.buffer, fileName: doc.fileName, docType: req.docType, docRef: doc.docRef } : null,
    docType: req.docType, docRef: doc.docRef, docVtype: doc.docVtype,
  });
  // Extra numbers: typed for this send, plus the party's saved "also send to" numbers
  const typed = parsePhones(req.extraPhones);
  if (req.replaceExtra && party) saveExtra(party, req.saveExtra ? typed : []); // dashboard: the box shows the saved list
  else if (req.saveExtra && party) saveExtra(party, [...savedExtra(party), ...typed]); // Tally: add to the saved list
  const extras = [...new Set([...typed, ...(req.skipSavedExtra ? [] : savedExtra(party))])].filter((p) => p !== String(phone).replace(/[^0-9]/g, '').replace(/^(\d{10})$/, '91$1'));
  const first = await wa.send(msgFor(phone));
  const failed = [];
  for (const p of extras) { try { await wa.send(msgFor(p)); } catch (e) { failed.push(`+${p}: ${e.message}`); } }
  return { ...first, extraSent: extras.length - failed.length, extraFailed: failed };
}

module.exports = { build, share, fill, rememberPhone, savedPhone, parsePhones, savedExtra, saveExtra };
