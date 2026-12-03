const PDFDocument = require('pdfkit');
const config = require('./config');

const inr = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const drcr = (n) => `${inr(Math.abs(n))} ${n < 0 ? 'Dr' : 'Cr'}`;

function toBuffer(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    build(doc);
    doc.end();
  });
}

function header(doc, title, sub) {
  doc.fontSize(18).font('Helvetica-Bold').text(config.business.name, { align: 'left' });
  if (config.business.gstin) doc.fontSize(9).font('Helvetica').text(`GSTIN: ${config.business.gstin}`);
  doc.moveDown(0.5).fontSize(14).font('Helvetica-Bold').fillColor('#075E54').text(title).fillColor('black');
  if (sub) doc.fontSize(10).font('Helvetica').text(sub);
  doc.moveTo(40, doc.y + 5).lineTo(555, doc.y + 5).stroke('#cccccc').moveDown(1);
}

function table(doc, cols, rows) {
  // cols: [{label, width, align}]
  const x0 = 40;
  const drawRow = (cells, bold) => {
    if (doc.y > 760) doc.addPage();
    const y = doc.y;
    let x = x0;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    let h = 0;
    cells.forEach((c, i) => {
      doc.text(String(c ?? ''), x + 2, y, { width: cols[i].width - 4, align: cols[i].align || 'left' });
      h = Math.max(h, doc.y - y);
      x += cols[i].width;
    });
    doc.y = y + h + 4;
    doc.x = x0;
  };
  drawRow(cols.map((c) => c.label), true);
  doc.moveTo(x0, doc.y - 2).lineTo(555, doc.y - 2).stroke('#999999');
  rows.forEach((r) => drawRow(r.cells || r, r.bold));
}

function footerQR(doc, payment, amount) {
  if (!payment?.qrPng) return;
  if (doc.y > 620) doc.addPage();
  doc.moveDown(1);
  const y = doc.y;
  doc.image(payment.qrPng, 40, y, { width: 110 });
  doc.font('Helvetica-Bold').fontSize(11).text(`Scan to pay ${inr(amount)}`, 165, y + 10);
  doc.font('Helvetica').fontSize(9);
  if (config.business.upiId) doc.text(`UPI: ${config.business.upiId}`, 165);
  if (payment.url) doc.fillColor('blue').text(payment.url, 165, doc.y, { link: payment.url }).fillColor('black');
  doc.y = y + 120; doc.x = 40;
}

function voucherPdf(v, party, payment) {
  const titles = { 'Sales': 'TAX INVOICE', 'Purchase Order': 'PURCHASE ORDER', 'Sales Order': 'SALES ORDER', 'Purchase': 'PURCHASE VOUCHER', 'Credit Note': 'CREDIT NOTE', 'Debit Note': 'DEBIT NOTE', 'Receipt': 'RECEIPT' };
  return toBuffer((doc) => {
    header(doc, titles[v.type] || (v.type || 'VOUCHER').toUpperCase(), `No: ${v.number}    Date: ${v.date}`);
    doc.font('Helvetica-Bold').fontSize(10).text(v.type?.includes('Purchase') ? 'Supplier:' : 'Bill To:');
    doc.font('Helvetica').text(v.party);
    if (party?.address) doc.text(party.address);
    if (party?.gstin) doc.text(`GSTIN: ${party.gstin}`);
    doc.moveDown();
    const subtotal = v.items.reduce((s, i) => s + i.amount, 0);
    table(doc, [{ label: '#', width: 30 }, { label: 'Item', width: 215 }, { label: 'Qty', width: 80, align: 'right' }, { label: 'Rate', width: 90, align: 'right' }, { label: 'Amount', width: 100, align: 'right' }], [
      ...v.items.map((i, n) => [n + 1, i.name, i.qty, i.rate, inr(i.amount)]),
      ...(v.items.length ? [{ cells: ['', 'Sub Total', '', '', inr(subtotal)], bold: true }] : []),
      ...v.taxes.map((t) => ['', t.name, '', '', inr(t.amount)]),
      { cells: ['', 'GRAND TOTAL', '', '', inr(v.total)], bold: true },
    ]);
    if (v.narration) doc.moveDown().fontSize(9).text(`Narration: ${v.narration}`);
    footerQR(doc, payment, v.total);
    doc.moveDown(2).fontSize(8).fillColor('#666').text('This is a computer generated document shared via Tally WhatsApp Connector.', { align: 'center' });
  });
}

function ledgerPdf(st, payment, due) {
  return toBuffer((doc) => {
    header(doc, 'LEDGER STATEMENT', `${st.ledger.name}    Period: ${st.from || '-'} to ${st.to || '-'}`);
    table(doc, [{ label: 'Date', width: 60 }, { label: 'Type', width: 60 }, { label: 'Vch No', width: 55 }, { label: 'Particulars', width: 105 }, { label: 'Debit', width: 75, align: 'right' }, { label: 'Credit', width: 75, align: 'right' }, { label: 'Balance', width: 85, align: 'right' }], [
      { cells: ['', '', '', 'Opening Balance', '', '', drcr(st.opening)], bold: true },
      ...st.rows.map((r) => [r.date, r.type, r.number, r.narration, r.debit ? inr(r.debit) : '', r.credit ? inr(r.credit) : '', drcr(r.balance)]),
      { cells: ['', '', '', 'Closing Balance', '', '', drcr(st.closing)], bold: true },
    ]);
    footerQR(doc, payment, due);
  });
}

function balanceSheetPdf(bs) {
  const sum = (a) => a.reduce((s, x) => s + x.amount, 0);
  return toBuffer((doc) => {
    header(doc, 'BALANCE SHEET', `As on ${bs.asOn || new Date().toISOString().slice(0, 10)}`);
    doc.font('Helvetica-Bold').fontSize(11).text('Liabilities');
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...bs.liabilities.map((l) => [l.name, inr(l.amount)]), { cells: ['Total', inr(sum(bs.liabilities))], bold: true }]);
    doc.moveDown().font('Helvetica-Bold').fontSize(11).text('Assets');
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...bs.assets.map((l) => [l.name, inr(l.amount)]), { cells: ['Total', inr(sum(bs.assets))], bold: true }]);
  });
}

function profitLossPdf(pl) {
  const sum = (a) => a.reduce((s, x) => s + x.amount, 0);
  return toBuffer((doc) => {
    header(doc, 'PROFIT & LOSS ACCOUNT', `Period: ${pl.from || '-'} to ${pl.to || '-'}`);
    doc.font('Helvetica-Bold').fontSize(11).text('Income');
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...pl.income.map((l) => [l.name, inr(l.amount)]), { cells: ['Total Income', inr(sum(pl.income))], bold: true }]);
    doc.moveDown().font('Helvetica-Bold').fontSize(11).text('Expenses');
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...pl.expenses.map((l) => [l.name, inr(l.amount)]), { cells: ['Total Expenses', inr(sum(pl.expenses))], bold: true }]);
    doc.moveDown().font('Helvetica-Bold').fontSize(12).text(`${pl.netProfit >= 0 ? 'Net Profit' : 'Net Loss'}: ${inr(Math.abs(pl.netProfit))}`);
  });
}

module.exports = { voucherPdf, ledgerPdf, balanceSheetPdf, profitLossPdf, inr };
