/** Builds Tally documents (PDF + payment QR) and sends them over WhatsApp */
const tally = require('./tally');
const pdf = require('./pdf');
const payments = require('./payments');
const wa = require('./whatsapp');
const { inr } = pdf;
const config = require('./config');

const safe = (s) => String(s || '').replace(/[^a-z0-9\-_]+/gi, '_');

async function build(req) {
  const { docType } = req;
  if (docType === 'voucher') {
    const v = await tally.getVoucher(req.number, req.voucherType);
    if (!v) throw new Error(`Voucher ${req.number} not found in Tally`);
    const party = await tally.getLedger(v.party);
    const wantsPay = req.includePayment !== false && ['Sales', 'Sales Order'].includes(v.type);
    const payment = wantsPay ? await payments.createPayment({ amount: v.total, voucherNo: v.number, party: v.party, phone: party?.phone }) : null;
    const buffer = await pdf.voucherPdf(v, party, payment);
    const text = req.message || [
      `Dear ${v.party},`, '',
      `Please find attached ${v.type} *${v.number}* dated ${v.date} for *${inr(v.total)}*.`,
      payment?.url ? `\nPay online: ${payment.url}` : null,
      payment?.upi ? `\nPay via UPI to *${config.business.upiId}* or scan the QR code in the attached PDF.` : null,
      '', `Thank you,\n${config.business.name}`,
    ].filter((x) => x !== null).join('\n');
    return { buffer, fileName: `${safe(v.type)}_${safe(v.number)}.pdf`, docRef: v.number, party, partyName: v.party, text,
      contactType: v.type.includes('Purchase') ? 'supplier' : 'customer' };
  }
  if (docType === 'ledger') {
    const st = await tally.getLedgerStatement(req.ledger, req.from, req.to);
    const due = st.closing < 0 ? -st.closing : 0; // debit balance => customer owes
    const payment = req.includePayment !== false && due > 0
      ? await payments.createPayment({ amount: due, voucherNo: 'Outstanding', party: req.ledger, phone: st.ledger.phone }) : null;
    const buffer = await pdf.ledgerPdf(st, payment, due);
    const text = req.message || [
      `Dear ${req.ledger},`, '', `Please find attached your ledger statement.`,
      `Closing balance: *${inr(Math.abs(st.closing))} ${st.closing < 0 ? 'Dr' : 'Cr'}*`,
      payment?.url ? `Pay online: ${payment.url}` : null, '', `Regards,\n${config.business.name}`,
    ].filter((x) => x !== null).join('\n');
    return { buffer, fileName: `Ledger_${safe(req.ledger)}.pdf`, docRef: req.ledger, party: st.ledger, partyName: req.ledger, text };
  }
  if (docType === 'balance-sheet') {
    const bs = await tally.getBalanceSheet(req.to);
    return { buffer: await pdf.balanceSheetPdf(bs), fileName: 'Balance_Sheet.pdf', docRef: 'Balance Sheet', text: req.message || `Balance Sheet of ${config.business.name}` };
  }
  if (docType === 'profit-loss') {
    const pl = await tally.getProfitLoss(req.from, req.to);
    return { buffer: await pdf.profitLossPdf(pl), fileName: 'Profit_and_Loss.pdf', docRef: 'Profit & Loss', text: req.message || `Profit & Loss statement of ${config.business.name}` };
  }
  throw new Error('Unknown docType');
}

async function share(req, userId) {
  const doc = await build(req);
  const phone = req.phone || doc.party?.phone;
  if (!phone) throw new Error(`No mobile number for ${doc.partyName || 'recipient'}. Enter one or add it to the ledger in Tally.`);
  return wa.send({
    phone, text: doc.text, userId, contactName: doc.partyName, ledger: doc.partyName, contactType: doc.contactType,
    document: { buffer: doc.buffer, fileName: doc.fileName, docType: req.docType, docRef: doc.docRef },
  });
}

module.exports = { build, share };
