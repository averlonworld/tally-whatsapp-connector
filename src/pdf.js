/**
 * PDF documents (invoices, statements, reports).
 * Invoices follow the design chosen in Settings > Invoice design: style (modern / classic / compact), brand colour,
 * which columns and blocks to show, terms, signature. Statements and reports use the same header and colour.
 */
const PDFDocument = require('pdfkit');
const settings = require('./settings');
const biz = () => require('./companies').business(require('./tally').currentCompany()); // per-company name, GSTIN, UPI

const inr = (n) => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num2 = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Tally-style date: 25-Nov-2026
const td = (d) => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? d : `${x.getDate()}-${x.toLocaleString('en-US', { month: 'short' })}-${x.getFullYear()}`; };
const drcr = (n) => `${inr(Math.abs(n))} ${n < 0 ? 'Dr' : 'Cr'}`;
const L = 40, R = 555, W = R - L; // A4 content area

const design = (over) => ({ ...settings.get('invoice'), ...(over || {}) });
const okHex = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#075E54');
function tint(hex, f) { // mix with white: f = 0.9 -> very light
  const n = parseInt(okHex(hex).slice(1), 16);
  const ch = (s) => Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * f).toString(16).padStart(2, '0');
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}
const img = (dataUrl) => (dataUrl && String(dataUrl).startsWith('data:image') ? Buffer.from(dataUrl.split(',')[1], 'base64') : null);

/** Indian-style amount in words: 1,23,456.50 -> "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only" */
function inWords(amount) {
  const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
  const two = (n) => (n < 20 ? a[n] : `${b[Math.floor(n / 10)]}${n % 10 ? ' ' + a[n % 10] : ''}`);
  const three = (n) => [n >= 100 ? `${a[Math.floor(n / 100)]} Hundred` : '', two(n % 100)].filter(Boolean).join(' ');
  const words = (n) => {
    if (!n) return 'Zero';
    const parts = [];
    const crore = Math.floor(n / 1e7); n %= 1e7;
    const lakh = Math.floor(n / 1e5); n %= 1e5;
    const th = Math.floor(n / 1e3); n %= 1e3;
    if (crore) parts.push(`${words(crore)} Crore`);
    if (lakh) parts.push(`${two(lakh)} Lakh`);
    if (th) parts.push(`${two(th)} Thousand`);
    if (n) parts.push(three(n));
    return parts.join(' ');
  };
  const v = Math.abs(Number(amount) || 0);
  const rupees = Math.floor(v); const paise = Math.round((v - rupees) * 100);
  return `Rupees ${words(rupees)}${paise ? ` and ${two(paise)} Paise` : ''} Only`;
}

function toBuffer(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    try { build(doc); } catch (e) { reject(e); return; }
    doc.end();
  });
}

/* ---------------------------------------------------------------- header (all documents) */
function header(doc, title, sub, d = design()) {
  const b = biz(); const acc = okHex(d.accent);
  const logo = d.showLogo !== false ? img(b.logo) : null;
  const contact = [b.phone && `Ph: ${b.phone}`, b.email, b.gstin && `GSTIN: ${b.gstin}`].filter(Boolean).join('  |  ');

  if (d.style === 'modern') {
    const h = 92;
    doc.rect(0, 0, 595.28, h).fill(acc);
    let x = L;
    if (logo) { try { doc.roundedRect(L, 16, 62, 60, 6).fill('#ffffff'); doc.image(logo, L + 4, 20, { fit: [54, 52], align: 'center', valign: 'center' }); x = L + 74; } catch { /* bad image */ } }
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(17).text(b.name || '', x, 18, { width: 300 });
    doc.font('Helvetica').fontSize(8.5).fillColor(tint(acc, 0.8));
    if (b.address) doc.text(b.address, x, doc.y + 1, { width: 300 });
    if (contact) doc.text(contact, x, doc.y + 1, { width: 300 });
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(18).text(title, 330, 24, { width: R - 330, align: 'right' });
    if (sub) doc.font('Helvetica').fontSize(9).fillColor(tint(acc, 0.8)).text(sub, 330, doc.y + 2, { width: R - 330, align: 'right' });
    doc.fillColor('black'); doc.x = L; doc.y = h + 14;
    return;
  }

  if (d.style === 'compact') {
    const top = doc.y;
    let y = top + 8;
    if (logo) { try { doc.image(logo, L + 6, top + 6, { fit: [52, 46] }); } catch { /* bad image */ } }
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#111').text(b.name || '', L, y, { width: W, align: 'center' });
    doc.font('Helvetica').fontSize(8.5).fillColor('#333');
    if (b.address) doc.text(b.address, L + 60, doc.y + 1, { width: W - 120, align: 'center' });
    if (contact) doc.text(contact, L + 60, doc.y + 1, { width: W - 120, align: 'center' });
    y = Math.max(doc.y + 6, top + 56);
    doc.rect(L, top, W, y - top).stroke('#555555');
    doc.rect(L, y, W, 20).fillAndStroke(tint(acc, 0.85), '#555555');
    doc.fillColor(acc).font('Helvetica-Bold').fontSize(11).text(title, L, y + 5, { width: W, align: 'center' });
    doc.fillColor('black'); y += 20;
    if (sub) { doc.font('Helvetica').fontSize(9).text(sub, L + 4, y + 4, { width: W - 8 }); y = doc.y + 2; }
    doc.x = L; doc.y = y + 8;
    return;
  }

  // classic
  const top = doc.y;
  let textX = L;
  if (logo) { try { doc.image(logo, L, top, { fit: [70, 55] }); textX = L + 80; } catch { /* bad image */ } }
  doc.fontSize(18).font('Helvetica-Bold').fillColor('#111').text(b.name || '', textX, top);
  doc.fontSize(9).font('Helvetica').fillColor('#444');
  if (b.address) doc.text(b.address, textX);
  if (contact) doc.text(contact, textX);
  doc.fillColor('black');
  doc.y = Math.max(doc.y, top + 58); doc.x = L;
  doc.moveDown(0.5).fontSize(14).font('Helvetica-Bold').fillColor(acc).text(title).fillColor('black');
  if (sub) doc.fontSize(10).font('Helvetica').text(sub);
  doc.moveTo(L, doc.y + 5).lineTo(R, doc.y + 5).stroke('#cccccc').moveDown(1);
}

/* ---------------------------------------------------------------- tables */
/** cols: [{label, width, align}], rows: [cells] or {cells, bold, fill}; look follows the design style */
function table(doc, cols, rows, d = design()) {
  const acc = okHex(d.accent);
  const style = d.style || 'classic';
  const pad = 4;
  const rowH = (cells, bold) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9);
    return Math.max(...cells.map((c, i) => doc.heightOfString(String(c ?? ''), { width: cols[i].width - pad * 2 }))) + pad * 2;
  };
  const drawRow = (cells, { bold, head, fill, idx }) => {
    const h = rowH(cells, bold || head);
    if (doc.y + h > 780) { doc.addPage(); doc.y = 40; }
    const y = doc.y;
    let bg = fill || null; let color = '#111111';
    if (head) {
      if (style === 'modern') { bg = acc; color = '#ffffff'; } else if (style === 'compact') bg = '#eeeeee';
    } else if (!bg && style === 'modern' && idx % 2 === 1) bg = tint(acc, 0.94);
    if (bg) doc.rect(L, y, W, h).fill(bg);
    let x = L;
    doc.font(bold || head ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor(color);
    cells.forEach((c, i) => {
      doc.text(String(c ?? ''), x + pad, y + pad, { width: cols[i].width - pad * 2, align: cols[i].align || 'left' });
      if (style === 'compact') doc.rect(x, y, cols[i].width, h).stroke('#777777');
      x += cols[i].width;
    });
    doc.fillColor('black');
    if (style === 'classic' && head) doc.moveTo(L, y + h).lineTo(R, y + h).stroke('#999999');
    doc.y = y + h; doc.x = L;
  };
  drawRow(cols.map((c) => c.label), { head: true });
  rows.forEach((r, idx) => (Array.isArray(r) ? drawRow(r, { idx }) : drawRow(r.cells, { bold: r.bold, fill: r.bg, idx })));
}

/* ---------------------------------------------------------------- footer pieces */
function footerQR(doc, payment, amount) {
  if (!payment?.qrPng) return;
  if (doc.y > 620) doc.addPage();
  doc.moveDown(1);
  const y = doc.y;
  doc.image(payment.qrPng, L, y, { width: 110 });
  doc.font('Helvetica-Bold').fontSize(11).text(`Scan to pay ${inr(amount)}`, 165, y + 10);
  doc.font('Helvetica').fontSize(9);
  if (biz().upiId) doc.text(`UPI: ${biz().upiId}`, 165);
  if (payment.url) doc.fillColor('blue').text(payment.url, 165, doc.y, { link: payment.url }).fillColor('black');
  doc.y = y + 120; doc.x = L;
}

function footer(doc, d = design()) {
  const b = biz();
  if (b.bankDetails) { doc.moveDown(1).font('Helvetica-Bold').fontSize(9).text('Bank details', L); doc.font('Helvetica').text(b.bankDetails, L); }
  doc.moveDown(1.5).fontSize(9).fillColor(okHex(d.accent)).text(b.footer || '', L, doc.y, { align: 'center', width: W });
  doc.fontSize(7).fillColor('#888').text('Computer generated document', { align: 'center', width: W }).fillColor('black');
}

/* ---------------------------------------------------------------- invoice / voucher */
const TITLES = { 'Purchase Order': 'PURCHASE ORDER', 'Sales Order': 'SALES ORDER', 'Purchase': 'PURCHASE VOUCHER', 'Credit Note': 'CREDIT NOTE', 'Debit Note': 'DEBIT NOTE', 'Receipt': 'RECEIPT', 'Payment': 'PAYMENT VOUCHER', 'Delivery Note': 'DELIVERY NOTE', 'Quotation': 'QUOTATION', 'Proforma Invoice': 'PROFORMA INVOICE' };
// the number's label by kind of voucher
const NO_LABEL = { Sales: 'Invoice No.', 'Proforma Invoice': 'Proforma No.', Quotation: 'Quotation No.', 'Sales Order': 'Order No.', 'Purchase Order': 'PO No.', 'Delivery Note': 'Delivery Note No.', 'Credit Note': 'Credit Note No.', 'Debit Note': 'Debit Note No.', Receipt: 'Receipt No.', Purchase: 'Bill No.' };

/** E-Way Bill and dispatch details as [label, value] pairs (only those filled in Tally) */
function dispatchRows(x) {
  if (!x) return [];
  return [
    ['E-Way Bill No.', x.ewayNo], ['E-Way Bill Date', td(x.ewayDate)], ['Valid Upto', td(x.ewayValidUpto)],
    ['Vehicle No.', x.vehicle], ['Transporter', x.transporter], ['Transporter ID', x.transporterId], ['Mode', x.mode],
    ['LR / Doc No.', [x.lrNo, td(x.lrDate)].filter(Boolean).join('  dt. ')], ['Distance', x.distance ? `${x.distance} km` : ''], ['Destination', x.destination],
  ].filter(([, val]) => val);
}

function voucherPdf(v, party, payment, over) {
  const d = design(over); const acc = okHex(d.accent); const b = biz();
  const kind = v.kind || v.type;
  const title = TITLES[v.type] || (/quot/i.test(v.type) ? TITLES.Quotation : kind === 'Proforma Invoice' ? TITLES[kind]
    : v.type === 'Sales' ? (d.titleSales || 'TAX INVOICE') : String(v.type || 'Voucher').toUpperCase());
  const items = v.items || []; const taxes = v.taxes || [];
  return toBuffer((doc) => {
    header(doc, title, d.style === 'modern' ? `No. ${v.number}` : '', d);
    if (d.copyLabel) { doc.font('Helvetica-Oblique').fontSize(8).fillColor('#666').text(d.copyLabel, L, doc.y - (d.style === 'modern' ? 8 : 4), { width: W, align: 'right' }).fillColor('black'); doc.moveDown(0.3); }

    // ---- Bill to | invoice details
    const isPurchase = String(v.type || '').includes('Purchase');
    const left = [[isPurchase ? 'Supplier' : 'Bill To', null], [v.party, 'bold']];
    if (d.showPartyDetails !== false) {
      if (party?.address) left.push([party.address]);
      if (party?.gstin) left.push([`GSTIN: ${party.gstin}`]);
      if (party?.phone) left.push([`Mobile: ${party.phone}`]);
    }
    const right = [[NO_LABEL[kind] || 'Voucher No.', v.number], ['Date', td(v.date)]];
    if (v.reference) right.push(['Reference', v.reference]);
    if (v.placeOfSupply) right.push(['Place of Supply', v.placeOfSupply]);
    const top = doc.y; const colW = W / 2 - 6;
    const boxed = d.style !== 'classic';
    const startY = top + (boxed ? 8 : 0);
    doc.y = startY;
    left.forEach(([t, s], i) => {
      if (i === 0) doc.font('Helvetica-Bold').fontSize(8).fillColor(acc).text(t.toUpperCase(), L + 8, doc.y, { width: colW - 16 });
      else doc.font(s === 'bold' ? 'Helvetica-Bold' : 'Helvetica').fontSize(s === 'bold' ? 11 : 9).fillColor('#111').text(t, L + 8, doc.y + 1, { width: colW - 16 });
    });
    const leftEnd = doc.y;
    doc.y = startY;
    right.forEach(([k, val]) => {
      const y = doc.y;
      doc.font('Helvetica').fontSize(9).fillColor('#555').text(k, L + W / 2 + 14, y, { width: 100 });
      doc.font('Helvetica-Bold').fillColor('#111').text(val || '', L + W / 2 + 114, y, { width: W / 2 - 122, align: 'right' });
      doc.y = Math.max(doc.y, y + 13);
    });
    const bottom = Math.max(leftEnd, doc.y) + (boxed ? 8 : 4);
    if (d.style === 'modern') {
      doc.save(); doc.roundedRect(L, top, colW, bottom - top, 6).lineWidth(0.8).stroke(tint(acc, 0.6));
      doc.roundedRect(L + W / 2 + 6, top, colW, bottom - top, 6).stroke(tint(acc, 0.6)); doc.restore();
    } else if (d.style === 'compact') {
      doc.rect(L, top, W / 2, bottom - top).stroke('#777777'); doc.rect(L + W / 2, top, W / 2, bottom - top).stroke('#777777');
    }
    doc.fillColor('black'); doc.x = L; doc.y = bottom + 12;

    // ---- E-Way Bill / dispatch details (as entered in Tally), in a band of label: value pairs
    const disp = dispatchRows(v.dispatch);
    if (disp.length) {
      const cw = W / 3; const dTop = doc.y;
      doc.font('Helvetica-Bold').fontSize(8).fillColor(acc).text(v.dispatch.ewayNo ? 'E-WAY BILL & DISPATCH DETAILS' : 'DISPATCH DETAILS', L + 8, dTop + 6, { width: W - 16 });
      let rowY = doc.y + 3;
      disp.forEach(([k, val], i) => {
        const cx = L + 8 + (i % 3) * cw;
        if (i && i % 3 === 0) rowY += 22;
        doc.font('Helvetica').fontSize(7.5).fillColor('#666').text(k, cx, rowY, { width: cw - 14 });
        doc.font('Helvetica-Bold').fontSize(9).fillColor('#111').text(String(val), cx, rowY + 9, { width: cw - 14, lineBreak: false, ellipsis: true });
      });
      const dEnd = rowY + 26;
      doc.save(); doc.roundedRect(L, dTop, W, dEnd - dTop, d.style === 'modern' ? 6 : 0).lineWidth(0.8).stroke(d.style === 'modern' ? tint(acc, 0.6) : '#999999'); doc.restore();
      doc.fillColor('black'); doc.x = L; doc.y = dEnd + 12;
    }

    // ---- items
    const hasHsn = d.showHsn !== false && items.some((i) => i.hsn);
    const hasDisc = items.some((i) => Number(i.discount));
    const qtyRate = d.showQtyRate !== false;
    const cols = [{ label: '#', width: 24 }];
    let descW = W - 24 - 95;
    if (hasHsn) descW -= 60;
    if (qtyRate) descW -= 150;
    if (hasDisc) descW -= 45;
    cols.push({ label: 'Description', width: descW });
    if (hasHsn) cols.push({ label: 'HSN/SAC', width: 60 });
    if (qtyRate) cols.push({ label: 'Qty', width: 65, align: 'right' }, { label: 'Rate', width: 85, align: 'right' });
    if (hasDisc) cols.push({ label: 'Disc %', width: 45, align: 'right' });
    cols.push({ label: 'Amount', width: 95, align: 'right' });
    const subtotal = items.reduce((s, i) => s + i.amount, 0);
    if (items.length) {
      table(doc, cols, items.map((i, n) => [n + 1, i.name, ...(hasHsn ? [i.hsn || ''] : []), ...(qtyRate ? [i.qty, i.rate] : []), ...(hasDisc ? [i.discount ? `${i.discount}` : ''] : []), num2(i.amount)]), d);
    }

    // ---- totals (right) and amount in words (left)
    doc.moveDown(0.6);
    const tY = doc.y; const tx = L + W - 250;
    const tRow = (label, val, strong) => {
      const y = doc.y;
      if (strong) {
        if (d.style === 'modern') doc.rect(tx, y - 3, 250, 22).fill(acc);
        else if (d.style === 'compact') doc.rect(tx, y - 3, 250, 22).fillAndStroke(tint(acc, 0.85), '#777777');
        else doc.moveTo(tx, y - 3).lineTo(R, y - 3).stroke('#999999');
      }
      doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 11 : 9).fillColor(strong && d.style === 'modern' ? '#ffffff' : '#111');
      doc.text(label, tx + 8, y + (strong ? 2 : 0), { width: 140 });
      doc.text(val, tx + 100, y + (strong ? 2 : 0), { width: 142, align: 'right' });
      doc.fillColor('black'); doc.y = y + (strong ? 24 : 15);
    };
    if (items.length && taxes.length) tRow('Sub Total', num2(subtotal));
    taxes.forEach((t) => tRow(t.name, num2(t.amount)));
    tRow('Grand Total', inr(v.total), true);
    const tEnd = doc.y;
    if (d.showAmountWords !== false) {
      doc.font('Helvetica').fontSize(8).fillColor('#555').text('Amount in words', L, tY, { width: W - 270 });
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#111').text(inWords(v.total), L, doc.y + 1, { width: W - 270 });
    }
    doc.y = Math.max(doc.y, tEnd) + 6; doc.x = L;
    if (d.showNarration !== false && v.narration) doc.font('Helvetica').fontSize(9).fillColor('#333').text(`Narration: ${v.narration}`, L, doc.y, { width: W }).fillColor('black');

    // ---- payment QR, bank details, terms | signature
    if (doc.y > 600) doc.addPage();
    doc.moveDown(1);
    const bY = doc.y; let lY = bY;
    if (d.showQR !== false && payment?.qrPng) {
      doc.image(payment.qrPng, L, bY, { width: 92 });
      doc.font('Helvetica-Bold').fontSize(10).fillColor('#111').text(`Scan to pay ${inr(v.total)}`, L + 100, bY + 8, { width: 180 });
      doc.font('Helvetica').fontSize(8.5);
      if (b.upiId) doc.text(`UPI: ${b.upiId}`, L + 100, doc.y + 2, { width: 180 });
      if (payment.url) doc.fillColor('blue').text('Pay online', L + 100, doc.y + 2, { link: payment.url, underline: true }).fillColor('black');
      lY = bY + 100;
    }
    doc.y = lY;
    if (b.bankDetails) { doc.font('Helvetica-Bold').fontSize(8.5).fillColor(acc).text('BANK DETAILS', L, doc.y, { width: 300 }); doc.font('Helvetica').fillColor('#111').text(b.bankDetails, L, doc.y + 1, { width: 300 }); doc.moveDown(0.6); }
    if (d.terms) { doc.font('Helvetica-Bold').fontSize(8.5).fillColor(acc).text('TERMS & CONDITIONS', L, doc.y, { width: 300 }); doc.font('Helvetica').fontSize(8).fillColor('#333').text(d.terms, L, doc.y + 1, { width: 300 }); }
    const leftDone = doc.y;
    if (d.showSignature !== false) {
      const sx = R - 190; let sy = bY;
      doc.font('Helvetica-Bold').fontSize(9).fillColor('#111').text(`For ${b.name || ''}`, sx, sy, { width: 190, align: 'right' });
      sy = doc.y + 4;
      const sig = img(d.signatureImage);
      if (sig) { try { doc.image(sig, R - 130, sy, { fit: [130, 45], align: 'right' }); } catch { /* bad image */ } }
      sy += 50;
      doc.moveTo(sx + 40, sy).lineTo(R, sy).stroke('#999999');
      doc.font('Helvetica').fontSize(8.5).text(d.signatory || 'Authorised Signatory', sx, sy + 4, { width: 190, align: 'right' });
      doc.y = Math.max(leftDone, doc.y);
    }
    doc.x = L;
    doc.moveDown(1.5).fontSize(9).fillColor(acc).text(b.footer || '', L, doc.y, { align: 'center', width: W });
    doc.fontSize(7).fillColor('#888').text('This is a computer generated document', { align: 'center', width: W }).fillColor('black');
  });
}

/** Sample invoice for the live preview in Settings > Invoice design */
function sampleVoucher() {
  return {
    type: 'Sales', number: 'INV/2026/101', date: new Date().toISOString().slice(0, 10), party: 'Sharma Traders', reference: 'PO-4471', placeOfSupply: 'Maharashtra',
    narration: 'Delivered to Andheri warehouse.',
    items: [
      { name: 'LED Panel Light 18W', hsn: '9405', qty: '40 Nos', rate: '450.00/Nos', discount: 5, amount: 17100 },
      { name: 'Copper Wire 1.5 sq mm (90 m)', hsn: '8544', qty: '12 Coil', rate: '1,650.00/Coil', discount: 0, amount: 19800 },
      { name: 'Installation service', hsn: '9954', qty: '1 Job', rate: '5,000.00/Job', discount: 0, amount: 5000 },
    ],
    taxes: [{ name: 'CGST @ 9%', amount: 3771 }, { name: 'SGST @ 9%', amount: 3771 }],
    total: 49442,
  };
}
const sampleParty = { name: 'Sharma Traders', address: 'Shop 12, Lamington Road, Mumbai 400007', gstin: '27AAACS1234F1Z5', phone: '919876543210' };

/* ---------------------------------------------------------------- statements & reports */
function ledgerTable(doc, st, d) {
  table(doc, [{ label: 'Date', width: 60 }, { label: 'Type', width: 60 }, { label: 'Vch No', width: 55 }, { label: 'Particulars', width: 105 }, { label: 'Debit', width: 75, align: 'right' }, { label: 'Credit', width: 75, align: 'right' }, { label: 'Balance', width: 85, align: 'right' }], [
    { cells: ['', '', '', 'Opening Balance', '', '', drcr(st.opening)], bold: true },
    ...st.rows.map((r) => [td(r.date), r.type, r.number, r.narration, r.debit ? inr(r.debit) : '', r.credit ? inr(r.credit) : '', drcr(r.balance)]),
    { cells: ['', '', '', 'Closing Balance', '', '', drcr(st.closing)], bold: true },
  ], d);
}
const period = (st) => `${td(st.from) || 'start'} to ${td(st.to) || td(new Date())}`;

function ledgerPdf(st, payment, due) {
  const d = design();
  return toBuffer((doc) => {
    header(doc, 'LEDGER STATEMENT', `${st.ledger.name}${st.from || st.to ? `    Period: ${period(st)}` : ''}`, d);
    ledgerTable(doc, st, d);
    footerQR(doc, payment, due);
    footer(doc, d);
  });
}

/**
 * Confirmation of Accounts (balance confirmation): a letter stating the balance in our books as on a date,
 * a reply slip for the party to sign (agree / their balance), and the ledger account on the next page.
 */
function confirmationPdf(st) {
  const d = design(); const b = biz(); const acc = okHex(d.accent);
  const p = st.ledger || {};
  const asOn = td(st.to || new Date());
  const dr = st.rows.reduce((t, r) => t + (r.debit || 0), 0), cr = st.rows.reduce((t, r) => t + (r.credit || 0), 0);
  const bal = st.closing; // negative = Dr = payable by the party to us
  const meaning = Math.abs(bal) < 0.005 ? 'i.e. Nil - no amount is payable either way.'
    : bal < 0 ? `i.e. ${inr(-bal)} payable by you to us.` : `i.e. ${inr(bal)} payable by us to you.`;
  return toBuffer((doc) => {
    header(doc, 'CONFIRMATION OF ACCOUNTS', `Date: ${td(new Date())}`, d);
    doc.font('Helvetica').fontSize(10).fillColor('#111').text('To,', L);
    doc.font('Helvetica-Bold').text(p.name || '', L);
    doc.font('Helvetica').fontSize(9).fillColor('#444');
    if (p.address) doc.text(p.address, L, doc.y, { width: 300 });
    if (p.gstin) doc.text(`GSTIN: ${p.gstin}`, L);
    doc.fillColor('#111').moveDown(0.8).font('Helvetica-Bold').fontSize(10).text(`Subject: Confirmation of balance as on ${asOn}`, L);
    doc.moveDown(0.6).font('Helvetica').fontSize(10).text('Dear Sir / Madam,', L).moveDown(0.4)
      .text(`As per our books of account, your account ${st.from ? `for the period ${period(st)}` : `up to ${asOn}`} stands as follows:`, L, doc.y, { width: W });
    doc.moveDown(0.6);
    table(doc, [{ label: 'Particulars', width: 335 }, { label: 'Amount', width: 180, align: 'right' }], [
      ['Opening balance', drcr(st.opening)], ['Total debits during the period', inr(dr)], ['Total credits during the period', inr(cr)],
      { cells: [`Closing balance as on ${asOn}`, drcr(bal)], bold: true },
    ], d);
    doc.moveDown(0.4).font('Helvetica-Bold').fontSize(10).fillColor(acc).text(meaning, L).fillColor('black');
    doc.moveDown(0.6).font('Helvetica').fontSize(10).text('We request you to kindly confirm the above balance by signing and returning a copy of this letter, or simply by replying "Confirmed" on WhatsApp. If the balance in your books is different, please send us your statement of account so that the difference can be reconciled. A copy of your account in our books is attached.', L, doc.y, { width: W, align: 'justify' });
    doc.moveDown(0.6).text('If we do not hear from you within 15 days, we shall take the above balance as correct.', L, doc.y, { width: W });
    doc.moveDown(1).text('Thanking you,', L).moveDown(0.3).font('Helvetica-Bold').text(`For ${b.name || ''}`, L);
    doc.moveDown(2).font('Helvetica').fontSize(9).text(d.signatory || 'Authorised Signatory', L);
    // reply slip for the party
    if (doc.y > 600) doc.addPage();
    doc.moveDown(1.2);
    const y = doc.y; doc.dash(4, { space: 3 }).moveTo(L, y).lineTo(R, y).stroke('#999999').undash();
    doc.moveDown(0.6).font('Helvetica-Bold').fontSize(10).text(`CONFIRMATION  (to be filled by ${p.name || 'the party'})`, L).moveDown(0.4);
    doc.font('Helvetica').fontSize(10)
      .text(`[   ]  We confirm that the balance of ${drcr(bal)} as on ${asOn} in our account with ${b.name || 'you'} is correct.`, L, doc.y, { width: W }).moveDown(0.4)
      .text(`[   ]  We do not agree. As per our books the balance is Rs. ____________________ Dr / Cr. Our statement is enclosed.`, L, doc.y, { width: W });
    doc.moveDown(2).text(`For ${p.name || ''}`, L).moveDown(2).fontSize(9).text('Signature & stamp                                        Date: ______________', L);
    // the ledger account in our books
    doc.addPage(); doc.y = 40;
    header(doc, 'LEDGER ACCOUNT', `${p.name || ''}    ${st.from ? `Period: ${period(st)}` : `Up to ${asOn}`}`, d);
    ledgerTable(doc, st, d);
    footer(doc, d);
  });
}

/** Formal payment reminder letter: pending bills with bill date, due date and days overdue, ageing by slab, QR */
function reminderLetterPdf(st, bills, payment, due) {
  const d = design(); const b = biz(); const acc = okHex(d.accent);
  const ageing = require('./ageing'); const s = ageing.slabs(); const lab = ageing.labels(s);
  const p = st.ledger || {};
  const overdue = bills.filter((x) => x.overdueDays > 0);
  const overdueAmt = overdue.reduce((t, x) => t + x.amount, 0);
  return toBuffer((doc) => {
    header(doc, 'PAYMENT REMINDER', `Date: ${td(new Date())}`, d);
    doc.font('Helvetica').fontSize(10).fillColor('#111').text('To,', L);
    doc.font('Helvetica-Bold').text(p.name || '', L);
    doc.font('Helvetica').fontSize(9).fillColor('#444');
    if (p.address) doc.text(p.address, L, doc.y, { width: 300 });
    if (p.gstin) doc.text(`GSTIN: ${p.gstin}`, L);
    doc.fillColor('#111').moveDown(0.8).font('Helvetica-Bold').fontSize(10)
      .text(`Subject: Payment of outstanding amount ${inr(due)}`, L);
    doc.moveDown(0.6).font('Helvetica').fontSize(10).text('Dear Sir / Madam,', L).moveDown(0.4)
      .text(overdue.length
        ? `As per our records, the following bill${bills.length > 1 ? 's are' : ' is'} pending on your account. ${overdue.length} bill${overdue.length > 1 ? 's are' : ' is'} past the due date, totalling ${inr(overdueAmt)}. We request you to kindly arrange the payment at the earliest.`
        : `As per our records, ${inr(due)} is outstanding on your account. We request you to kindly arrange the payment on or before the due date.`, L, doc.y, { width: W, align: 'justify' });
    doc.moveDown(0.8);
    if (bills.length) {
      table(doc, [{ label: 'Bill No.', width: 105 }, { label: 'Bill Date', width: 80 }, { label: 'Due Date', width: 80 }, { label: 'Days Overdue', width: 80, align: 'right' }, { label: 'Ageing', width: 75 }, { label: 'Amount', width: 95, align: 'right' }], [
        ...bills.map((x) => [x.ref, td(x.date), td(x.dueDate || x.date), x.overdueDays > 0 ? String(x.overdueDays) : 'Not due', lab[ageing.slabOf(x.overdueDays, s)], inr(x.amount)]),
        { cells: ['Total pending', '', '', '', '', inr(bills.reduce((t, x) => t + x.amount, 0))], bold: true },
      ], d);
      // ageing summary: amount in each slab
      const amt = Array(s.length + 2).fill(0);
      for (const x of bills) amt[ageing.slabOf(x.overdueDays, s)] += x.amount;
      doc.moveDown(0.8).font('Helvetica-Bold').fontSize(10).fillColor(acc).text('Ageing summary', L).fillColor('black').moveDown(0.3);
      const w = Math.floor(W / lab.length);
      table(doc, lab.map((l) => ({ label: l, width: w, align: 'right' })), [amt.map((a) => (a ? inr(a) : '-'))], d);
    }
    if (Math.abs(bills.reduce((t, x) => t + x.amount, 0) - due) > 1) {
      doc.moveDown(0.5).font('Helvetica').fontSize(9).fillColor('#444').text(`Balance as per your ledger account: ${inr(due)} Dr (includes amounts not adjusted against bills).`, L).fillColor('black');
    }
    doc.moveDown(0.8).font('Helvetica').fontSize(10)
      .text('If the payment has already been made, please share the payment details so that we can update our records, and ignore this reminder.', L, doc.y, { width: W });
    footerQR(doc, payment, due);
    if (doc.y > 700) doc.addPage();
    doc.moveDown(1).font('Helvetica').fontSize(10).text('Thanking you,', L).moveDown(0.3).font('Helvetica-Bold').text(`For ${b.name || ''}`, L);
    doc.moveDown(2).font('Helvetica').fontSize(9).text(d.signatory || 'Authorised Signatory', L);
    footer(doc, d);
  });
}

function balanceSheetPdf(bs) {
  const d = design();
  const sum = (a) => a.reduce((s, x) => s + x.amount, 0);
  return toBuffer((doc) => {
    header(doc, 'BALANCE SHEET', `As on ${td(bs.asOn || new Date())}`, d);
    doc.font('Helvetica-Bold').fontSize(11).text('Liabilities');
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...bs.liabilities.map((l) => [l.name, inr(l.amount)]), { cells: ['Total', inr(sum(bs.liabilities))], bold: true }], d);
    doc.moveDown().font('Helvetica-Bold').fontSize(11).text('Assets', L);
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...bs.assets.map((l) => [l.name, inr(l.amount)]), { cells: ['Total', inr(sum(bs.assets))], bold: true }], d);
  });
}

function profitLossPdf(pl) {
  const d = design();
  const sum = (a) => a.reduce((s, x) => s + x.amount, 0);
  return toBuffer((doc) => {
    header(doc, 'PROFIT & LOSS ACCOUNT', `${pl.from || pl.to ? `Period: ${td(pl.from) || 'beginning of the year'} to ${td(pl.to) || td(new Date())}` : `Up to ${td(new Date())}`}`, d);
    doc.font('Helvetica-Bold').fontSize(11).text('Income');
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...pl.income.map((l) => [l.name, inr(l.amount)]), { cells: ['Total Income', inr(sum(pl.income))], bold: true }], d);
    doc.moveDown().font('Helvetica-Bold').fontSize(11).text('Expenses', L);
    table(doc, [{ label: 'Particulars', width: 365 }, { label: 'Amount', width: 150, align: 'right' }], [...pl.expenses.map((l) => [l.name, inr(l.amount)]), { cells: ['Total Expenses', inr(sum(pl.expenses))], bold: true }], d);
    doc.moveDown().font('Helvetica-Bold').fontSize(12).text(`${pl.netProfit >= 0 ? 'Net Profit' : 'Net Loss'}: ${inr(Math.abs(pl.netProfit))}`, L);
  });
}

module.exports = { voucherPdf, ledgerPdf, reminderLetterPdf, confirmationPdf, balanceSheetPdf, profitLossPdf, inr, inWords, sampleVoucher, sampleParty };
