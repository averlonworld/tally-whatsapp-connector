/** Builds Tally documents (PDF + payment QR + templated message) and sends them over WhatsApp */
const db = require('./db');
const tally = require('./tally');
const pdf = require('./pdf');
const payments = require('./payments');
const wa = require('./whatsapp');
const settings = require('./settings');
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const safe = (s) => String(s || '').replace(/[^a-z0-9\-_]+/gi, '_');
const fmtDate = (d) => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? d : x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };

function fill(tpl, vars) {
  return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function paymentText(payment) {
  if (!payment) return '';
  const b = settings.get('business');
  return [payment.url && `💳 Pay online: ${payment.url}`, payment.upi && `📱 UPI: *${b.upiId}* (or scan the QR code in the PDF)`].filter(Boolean).join('\n');
}

function templateFor(type) {
  const t = settings.get('templates');
  if (type === 'Sales') return t.invoice;
  if (type === 'Sales Order') return t.salesOrder;
  if (type === 'Purchase Order') return t.purchaseOrder;
  if (type === 'Receipt') return t.receipt;
  return t.voucher;
}

const savedPhone = (ledger) => ledger && db.prepare('SELECT phone FROM ledger_phones WHERE ledger=?').get(ledger)?.phone;
function rememberPhone(ledger, phone) {
  if (!ledger || !phone) return;
  db.prepare('INSERT INTO ledger_phones (ledger,phone) VALUES (?,?) ON CONFLICT(ledger) DO UPDATE SET phone=excluded.phone').run(ledger, String(phone).replace(/[^0-9]/g, ''));
}
const phoneFor = (party) => party?.phone || savedPhone(party?.name) || '';

async function build(req) {
  const { docType } = req;
  const b = settings.get('business');
  const base = { business: b.name };
  const period = req.from || req.to ? ` for ${req.from ? fmtDate(req.from) : 'the start'} to ${req.to ? fmtDate(req.to) : 'date'}` : '';

  if (docType === 'voucher') {
    const v = (await tally.getVoucher(req.number, req.voucherType)) || (req.voucherType ? await tally.getVoucher(req.number) : null);
    if (!v) throw new Error(`Voucher ${req.number} not found in Tally`);
    const party = await tally.getLedger(v.party) || { name: v.party };
    const wantsPay = req.includePayment !== false && ['Sales', 'Sales Order'].includes(v.type);
    const payment = wantsPay ? await payments.createPayment({ amount: v.total, voucherNo: v.number, party: v.party, phone: phoneFor(party) }) : null;
    const buffer = await pdf.voucherPdf(v, party, payment);
    const text = req.message || fill(templateFor(v.type), { ...base, party: v.party, type: v.type, number: v.number, date: fmtDate(v.date), amount: inr(v.total), payment: paymentText(payment) });
    return { buffer, fileName: `${safe(v.type)}_${safe(v.number)}.pdf`, docRef: v.number, party, partyName: v.party, text,
      title: `${v.type} ${v.number}`, amount: v.total, contactType: v.type.includes('Purchase') ? 'supplier' : 'customer' };
  }

  if (docType === 'ledger' || docType === 'reminder') {
    const st = await tally.getLedgerStatement(req.ledger, req.from, req.to);
    st.ledger = { name: req.ledger, ...(st.ledger || {}) };
    const due = st.closing < 0 ? -st.closing : 0; // Dr balance => party owes us
    const payment = req.includePayment !== false && due > 0
      ? await payments.createPayment({ amount: due, voucherNo: 'Outstanding', party: req.ledger, phone: phoneFor(st.ledger) }) : null;
    const t = settings.get('templates');
    let text, buffer = null;
    if (docType === 'reminder') {
      const bills = (await tally.getBills()).filter((x) => x.party === req.ledger);
      const billLines = bills.length ? 'Pending bills:\n' + bills.map((x) => `• ${x.ref} (${fmtDate(x.date)}) – ${inr(x.amount)}${x.overdueDays ? ` – *${x.overdueDays} days overdue*` : ''}`).join('\n') : '';
      text = req.message || fill(t.reminder, { ...base, party: req.ledger, amount: inr(due), balance: inr(due), bills: billLines, payment: paymentText(payment), period });
      const attach = req.attachStatement !== undefined ? req.attachStatement : settings.get('automation').reminderAttachStatement;
      if (attach) buffer = await pdf.ledgerPdf(st, payment, due);
    } else {
      text = req.message || fill(t.ledger, { ...base, party: req.ledger, balance: `${inr(Math.abs(st.closing))} ${st.closing < 0 ? 'Dr' : 'Cr'}`, amount: inr(due), payment: paymentText(payment), period });
      buffer = await pdf.ledgerPdf(st, payment, due);
    }
    return { buffer, fileName: `Statement_${safe(req.ledger)}.pdf`, docRef: req.ledger, party: st.ledger, partyName: req.ledger, text,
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
  return wa.send({
    phone, text: req.note ? `${doc.text}\n\n${req.note}` : doc.text, userId, contactName: doc.partyName || req.recipientName, ledger: doc.partyName || req.recipientName, contactType: doc.contactType,
    meta, party: doc.partyName || req.recipientName,
    document: doc.buffer ? { buffer: doc.buffer, fileName: doc.fileName, docType: req.docType, docRef: doc.docRef } : null,
    docType: req.docType, docRef: doc.docRef,
  });
}

module.exports = { build, share, fill, rememberPhone, savedPhone };
