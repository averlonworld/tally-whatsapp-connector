/**
 * Tally Prime / ERP 9 client using the built-in XML-over-HTTP server (default port 9000).
 * Set TALLY_MOCK=true to use sample data without Tally running.
 */
const { XMLParser } = require('fast-xml-parser');
const config = require('./config');
const mock = require('./tally-mock');
const settings = require('./settings');
const tcfg = () => settings.get('tally');
const bridge = require('./bridge');
const { AsyncLocalStorage } = require('async_hooks');

// Which Tally company a request is about. Several companies can be open in Tally; the add-on sends its company
// with every call and the worker / automation run each job inside withCompany(), so every XML request names it.
const als = new AsyncLocalStorage();
const withCompany = (company, fn) => als.run({ company: company || '' }, fn);
// Requests that must not name any company (the list of open companies itself)
const withoutCompany = (fn) => als.run({ company: '', none: true }, fn);
const currentCompany = () => { const s = als.getStore(); return s?.none ? '' : s?.company || tcfg().company || ''; };

// Tally puts object names in attributes (<LEDGER NAME="X">) and types on every value (<AMOUNT TYPE="Amount">),
// so attributes are parsed and then normalised: {#text, @_TYPE} -> value, @_NAME -> NAME.
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, parseAttributeValue: false, trimValues: true });
function normalise(node) {
  if (Array.isArray(node)) return node.map(normalise);
  if (!node || typeof node !== 'object') return node;
  const keys = Object.keys(node);
  if (keys.every((k) => k === '#text' || k.startsWith('@_'))) return node['#text'] !== undefined ? node['#text'] : '';
  const out = {};
  for (const k of keys) if (!k.startsWith('@_') && k !== '#text') out[k] = normalise(node[k]);
  if (out.NAME === undefined && node['@_NAME'] !== undefined) out.NAME = node['@_NAME'];
  return out;
}
const arr = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const num = (v) => { const n = parseFloat(String(v ?? '').replace(/[^0-9.\-]/g, '')); return isNaN(n) ? 0 : n; };
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const tdlStr = (s) => String(s ?? '').replace(/"/g, '');
const tDate = (d) => String(d || '').replace(/-/g, ''); // 2024-04-01 -> 20240401
const isoDate = (t) => { t = String(t || ''); return t.length === 8 ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}` : t; };

/** Raw XML exchange with Tally (also used by the self-test to save Tally's replies) */
const cleanXml = (t) => t.replace(/&#(?:[0-8]|1[0-9]|2[0-9]|3[01]);/g, '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
async function rawPost(xml) {
  // Tally on the client's PC with the connector online: through the Tally Bridge app on that PC (see bridge.js)
  if (bridge.paired()) return cleanXml(await bridge.tally(xml));
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(tcfg().url, { signal: ctrl.signal, method: 'POST', headers: { 'Content-Type': 'text/xml' }, body: xml });
    if (!res.ok) throw new Error(`Tally responded ${res.status}`);
    return cleanXml(await res.text());
  } finally { clearTimeout(timer); }
}
/* Companies open (loaded) in Tally, cached for a few seconds. A request naming a company that is not open makes
   Tally try to open it: while Tally is on Select Company or a company's login (user name / password) box that
   blocks the box and can freeze or crash Tally. So nothing names a company until Tally shows it is open. */
let openCache = { at: 0, list: [] };
async function openCompanies(maxAge = 15000) {
  if (Date.now() - openCache.at < maxAge) return openCache.list;
  const r = await withoutCompany(async () => post(collectionRequest('WACompanies', 'Company', 'Name')));
  openCache = { at: Date.now(), list: findList(r, 'COMPANY').map((c) => c.NAME).filter(Boolean) };
  return openCache.list;
}
const unesc = (s) => String(s).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
async function assertOpen(xml) {
  const m = /<SVCURRENTCOMPANY>([^<]*)<\/SVCURRENTCOMPANY>/i.exec(xml);
  if (!m || !m[1].trim()) return;
  const want = unesc(m[1]).trim().toLowerCase();
  const has = (list) => list.some((c) => String(c).trim().toLowerCase() === want);
  if (has(await openCompanies())) return;
  if (has(await openCompanies(0))) return; // just opened: look again before giving up
  throw Object.assign(new Error(`The company "${unesc(m[1]).trim()}" is not open in Tally. Open it in Tally and try again.`), { code: 'NOCOMPANY' });
}

async function post(xml) {
  await assertOpen(xml);
  const t0 = Date.now();
  let text;
  try { text = await rawPost(xml); } catch (e) {
    const what = /<ID>([^<]+)<\/ID>/.exec(xml)?.[1] || 'request';
    console.warn(`[tally] ${what} failed after ${((Date.now() - t0) / 1000).toFixed(1)} s: ${e.name === 'AbortError' ? 'Tally did not answer in time' : e.message}`);
    if (e.name === 'AbortError') throw new Error(`Tally did not answer in time (${what}). Check that Tally is open with the company, not busy in a voucher or message box, and that its XML port answers.`);
    throw e;
  }
  const ms = Date.now() - t0;
  if (ms > 5000) console.warn(`[tally] ${/<ID>([^<]+)<\/ID>/.exec(xml)?.[1] || 'request'} took ${(ms / 1000).toFixed(1)} s (${Math.round(text.length / 1024)} KB)`);
  if (/<LINEERROR>/i.test(text)) throw new Error('Tally: ' + (text.match(/<LINEERROR>([^<]*)/i)?.[1] || 'request error'));
  return normalise(parser.parse(text));
}

function collectionRequest(id, type, fetchList, filter, extraVars = {}, compute = '') {
  const vars = { SVEXPORTFORMAT: '$$SysName:XML', ...extraVars };
  if (currentCompany()) vars.SVCURRENTCOMPANY = currentCompany();
  const sv = Object.entries(vars).map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('');
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>
<BODY><DESC><STATICVARIABLES>${sv}</STATICVARIABLES><TDL><TDLMESSAGE>
<COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetchList}</FETCH>${compute ? `<COMPUTE>${esc(compute)}</COMPUTE>` : ''}${filter ? `<FILTER>${id}Filter</FILTER>` : ''}</COLLECTION>
${filter ? `<SYSTEM TYPE="Formulae" NAME="${id}Filter">${esc(filter)}</SYSTEM>` : ''}
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}

function findList(obj, key) {
  // Normal location: ENVELOPE > BODY > DATA > COLLECTION > <KEY>.
  // Tally also sends <DESC><CMPINFO><LEDGER>0</LEDGER>... counters - those are numbers, never records,
  // so only object values are accepted when searching elsewhere.
  const coll = obj?.ENVELOPE?.BODY?.DATA?.COLLECTION;
  if (coll && typeof coll === 'object' && coll[key] !== undefined) return arr(coll[key]).filter((x) => x && typeof x === 'object');
  return deepFind(obj, key);
}
function deepFind(obj, key) {
  if (!obj || typeof obj !== 'object') return [];
  if (obj[key] !== undefined) {
    const items = arr(obj[key]).filter((x) => x && typeof x === 'object');
    if (items.length) return items;
  }
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'CMPINFO') continue;
    const r = deepFind(v, key); if (r.length) return r;
  }
  return [];
}

function mapLedger(l) {
  return {
    name: l.NAME || l['LANGUAGENAME.LIST']?.['NAME.LIST']?.NAME || '',
    group: l.PARENT || '',
    primaryGroup: l.PRIMARYGRP || l.PARENT || '',
    phone: String(l.LEDGERMOBILE || l.LEDGERPHONE || '').replace(/[^0-9]/g, ''),
    email: l.EMAIL || '',
    gstin: l.PARTYGSTIN || '',
    address: arr(l['ADDRESS.LIST']?.ADDRESS).join(', '),
    closingBalance: num(l.CLOSINGBALANCE),
    openingBalance: num(l.OPENINGBALANCE),
  };
}

function mapVoucher(v) {
  const invEntries = arr(v['ALLINVENTORYENTRIES.LIST'] || v['INVENTORYENTRIES.LIST']);
  const items = invEntries.map((i) => ({
    name: i.STOCKITEMNAME, qty: String(i.BILLEDQTY || i.ACTUALQTY || '').trim(),
    rate: String(i.RATE || '').trim(), amount: Math.abs(num(i.AMOUNT)), discount: num(i.DISCOUNT) || 0,
  }));
  // The sales/purchase ledger behind each item line is already counted in the items (it is not a tax,
  // even when it is called e.g. "Sales GST").
  const itemLedgers = new Set(invEntries.flatMap((i) => arr(i['ACCOUNTINGALLOCATIONS.LIST']).map((a) => a.LEDGERNAME)));
  const ledgers = arr(v['ALLLEDGERENTRIES.LIST'] || v['LEDGERENTRIES.LIST']).map((l) => ({
    name: l.LEDGERNAME, amount: num(l.AMOUNT),
  }));
  const party = v.PARTYLEDGERNAME || v.PARTYNAME || '';
  const partyEntry = ledgers.find((l) => l.name === party);
  // Item invoices: every other line (taxes, freight, round off, discount) is printed after the subtotal, signed
  // so that subtotal + lines = total. Without items only tax ledgers are listed.
  const sign = partyEntry ? (partyEntry.amount < 0 ? 1 : -1) : 0;
  const isTax = (n) => /gst|tax|cess|vat/i.test(n || '') && !/^(sales|purchase)\b/i.test(n || '');
  const taxes = ledgers.filter((l) => l.name !== party && !itemLedgers.has(l.name) && (items.length ? true : isTax(l.name)))
    .map((l) => ({ name: l.name, amount: sign ? l.amount * sign : Math.abs(l.amount) }));
  const type = v.VOUCHERTYPENAME || '';
  return {
    id: v.MASTERID || '', date: isoDate(v.DATE), number: v.VOUCHERNUMBER, type, kind: kindOf(type, v.VCHKIND), party,
    narration: v.NARRATION || '', reference: v.REFERENCE || '', placeOfSupply: String(v.PLACEOFSUPPLY || '').trim(),
    items, taxes, total: Math.abs(partyEntry ? partyEntry.amount : num(v.AMOUNT)), dispatch: dispatchOf(v),
  };
}

/** What a voucher is, whatever the type is called: the Tally base type ("Tax Invoice" under Sales -> Sales),
    and Quotation / Proforma Invoice told apart by the name of their voucher type. */
function kindOf(type, base) {
  if (/quot/i.test(type)) return 'Quotation';
  if (/pro-?\s?forma|performa/i.test(type)) return 'Proforma Invoice';
  return String(base || '').trim() || type;
}
const VCH_KIND = 'VchKind : if $$IsSales:$VoucherTypeName then "Sales" else if $$IsPurchase:$VoucherTypeName then "Purchase" else if $$IsReceipt:$VoucherTypeName then "Receipt" else if $$IsPayment:$VoucherTypeName then "Payment" else if $$IsCreditNote:$VoucherTypeName then "Credit Note" else if $$IsDebitNote:$VoucherTypeName then "Debit Note" else if $$IsSalesOrder:$VoucherTypeName then "Sales Order" else if $$IsPurcOrder:$VoucherTypeName then "Purchase Order" else if $$IsDelNote:$VoucherTypeName then "Delivery Note" else if $$IsRcptNote:$VoucherTypeName then "Receipt Note" else ""';
const DISPATCH_FETCH = 'EWayBillDetails.*,BasicShippedBy,BasicFinalDestination,BasicShipDocumentNo,BasicShipVesselNo,BillOfLadingNo,BillOfLadingDate,BasicOrderRef';

/** E-Way Bill and dispatch details (Delivery Note / Sales): Tally's e-Way Bill screen, else the Dispatch Details */
function dispatchOf(v) {
  const s = (x) => String(x ?? '').trim();
  const ew = arr(v['EWAYBILLDETAILS.LIST'])[0] || {};
  const tr = arr(ew['TRANSPORTDETAILS.LIST'])[0] || {};
  const d = {
    ewayNo: s(ew.BILLNUMBER), ewayDate: isoDate(s(ew.BILLDATE)), ewayValidUpto: isoDate(s(ew.VALIDUPTO || ew.BILLVALIDUPTO)),
    transporter: s(tr.TRANSPORTERNAME) || s(v.BASICSHIPPEDBY), transporterId: s(tr.TRANSPORTERID),
    vehicle: s(tr.VEHICLENUMBER) || s(v.BASICSHIPVESSELNO), mode: s(tr.TRANSPORTMODE).replace(/^\d+\s*-\s*/, ''),
    distance: s(tr.DISTANCE), lrNo: s(tr.DOCUMENTNUMBER) || s(v.BILLOFLADINGNO) || s(v.BASICSHIPDOCUMENTNO),
    lrDate: isoDate(s(tr.DOCUMENTDATE) || s(v.BILLOFLADINGDATE)), destination: s(v.BASICFINALDESTINATION),
  };
  return Object.values(d).some(Boolean) ? d : null;
}

async function getLedgers() {
  if (config.tally.mock) return mock.ledgers;
  const r = await post(collectionRequest('WALedgers', 'Ledger',
    'Name,Parent,LedgerMobile,LedgerPhone,Email,PartyGSTIN,Address,ClosingBalance,OpeningBalance', '', {}, 'PrimaryGrp : $_PrimaryGroup'));
  return findList(r, 'LEDGER').map(mapLedger);
}

async function getLedger(name, vars = {}) {
  if (config.tally.mock) return mock.ledgers.find((l) => l.name === name) || null;
  const r = await post(collectionRequest('WALedger', 'Ledger',
    'Name,Parent,LedgerMobile,LedgerPhone,Email,PartyGSTIN,Address,ClosingBalance,OpeningBalance',
    `$Name = "${tdlStr(name)}"`, vars, 'PrimaryGrp : $_PrimaryGroup'));
  // TDL "=" ignores case and punctuation, so prefer the exact name among the matches
  const all = findList(r, 'LEDGER').map(mapLedger);
  return pickExact(all, (l) => l.name, name);
}

/** HSN/SAC of the voucher's stock items (from the item masters; the invoice line says "As per Masters") */
async function addHsn(v) {
  if (!v || !v.items.length || config.tally.mock) return v;
  try {
    const names = [...new Set(v.items.map((i) => i.name).filter(Boolean))];
    const r = await post(collectionRequest('WAItemHsn', 'StockItem', 'Name,GSTDetails.*,HSNDetails.*',
      names.map((n) => `$Name = "${tdlStr(n)}"`).join(' OR ')));
    const map = {};
    for (const s of findList(r, 'STOCKITEM')) {
      const all = [...arr(s['GSTDETAILS.LIST']), ...arr(s['HSNDETAILS.LIST'])];
      const code = all.map((g) => String(g.HSNCODE || g.HSN || '').trim()).filter(Boolean).pop();
      const name = s.NAME || s['@_NAME'] || arr(s['NAME.LIST'])[0]?.NAME;
      if (name && code) map[String(name).trim()] = code;
    }
    v.items.forEach((i) => { i.hsn = map[i.name] || ''; });
  } catch { /* HSN is optional */ }
  return v;
}

async function getVoucher(number, type) {
  if (config.tally.mock) return mock.vouchers.find((v) => v.number === number && (!type || v.type === type)) || null;
  const filter = `$VoucherNumber = "${tdlStr(number)}"` + (type ? ` AND $VoucherTypeName = "${tdlStr(type)}"` : '');
  const r = await post(collectionRequest('WAVoucher', 'Voucher',
    'Date,VoucherNumber,VoucherTypeName,PartyLedgerName,PartyName,Amount,Narration,Reference,PlaceOfSupply,AllInventoryEntries.*,AllLedgerEntries.*,InventoryEntries.*,LedgerEntries.*,' + DISPATCH_FETCH,
    filter, {}, VCH_KIND));
  // "TS/001" and "TS-001" are equal to TDL's "=": prefer the exact number
  return addHsn(pickExact(findList(r, 'VOUCHER').map(mapVoucher), (v) => v.number, number));
}

/** Lookups by Tally MasterID (sent by the TDL add-on: numeric, so no URL-encoding problems) */
async function getVoucherById(id) {
  if (config.tally.mock) return mock.vouchers.find((v) => String(v.id) === String(id)) || null;
  const r = await post(collectionRequest('WAVoucherId', 'Voucher',
    'MasterID,Date,VoucherNumber,VoucherTypeName,PartyLedgerName,PartyName,Amount,Narration,Reference,PlaceOfSupply,AllInventoryEntries.*,AllLedgerEntries.*,InventoryEntries.*,LedgerEntries.*,' + DISPATCH_FETCH,
    `$MasterID = ${Number(id)}`, {}, VCH_KIND));
  const v = findList(r, 'VOUCHER')[0];
  return v ? addHsn(mapVoucher(v)) : null;
}
async function getLedgerById(id) {
  if (config.tally.mock) return mock.ledgers.find((l) => String(l.id) === String(id)) || null;
  const r = await post(collectionRequest('WALedgerId', 'Ledger',
    'MasterID,Name,Parent,LedgerMobile,LedgerPhone,Email,PartyGSTIN,Address,ClosingBalance,OpeningBalance',
    `$MasterID = ${Number(id)}`, {}, 'PrimaryGrp : $_PrimaryGroup'));
  const l = findList(r, 'LEDGER')[0];
  return l ? mapLedger(l) : null;
}

async function getVouchers({ type, from, to, party } = {}) {
  if (config.tally.mock) {
    return mock.vouchers.filter((v) => (!type || v.type === type) && (!party || v.party === party)
      && (!from || v.date >= from) && (!to || v.date <= to));
  }
  const vars = {};
  if (from) vars.SVFROMDATE = tDate(from);
  if (to) vars.SVTODATE = tDate(to);
  const f = [];
  if (type) f.push(`$VoucherTypeName = "${tdlStr(type)}"`);
  if (party) f.push(`$PartyLedgerName = "${tdlStr(party)}"`);
  const r = await post(collectionRequest('WAVouchers', 'Voucher',
    'MasterID,Date,VoucherNumber,VoucherTypeName,PartyLedgerName,Amount,AllLedgerEntries.*,LedgerEntries.*', f.join(' AND '), vars));
  return findList(r, 'VOUCHER').map(mapVoucher).sort((a, b) => b.date.localeCompare(a.date));
}

/** Among loose TDL matches, prefer the exact value, then a case-insensitive one, then the first */
function pickExact(list, key, want) {
  const w = String(want ?? '');
  return list.find((x) => key(x) === w) || list.find((x) => String(key(x)).toLowerCase() === w.toLowerCase()) || list[0] || null;
}

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }; // local date (UTC was the day before until 5:30 AM in India)
const daysBetween = (a, b) => Math.floor((new Date(b) - new Date(a)) / 86400000);

function mapBill(b) {
  const date = isoDate(b.BILLDATE);
  const credit = parseInt(String(b.BILLCREDITPERIOD || '').replace(/[^0-9]/g, ''), 10) || 0;
  const due = date ? new Date(new Date(date).getTime() + credit * 86400000).toISOString().slice(0, 10) : '';
  return { ref: b.NAME, party: b.PARENT, date, dueDate: due, amount: Math.abs(num(b.CLOSINGBALANCE)),
    overdueDays: due ? Math.max(0, daysBetween(due, today())) : 0 };
}

async function getBills() {
  if (config.tally.mock) return mock.bills.map((b) => ({ ...b, overdueDays: Math.max(0, daysBetween(b.dueDate, today())) }));
  try {
    const r = await post(collectionRequest('WABills', 'Bills', 'Name,Parent,ClosingBalance,BillDate,BillCreditPeriod', '$$IsDr:$ClosingBalance'));
    return findList(r, 'BILL').map(mapBill).filter((b) => b.amount > 0);
  } catch { return []; }
}

/** Receivables grouped by party: Sundry Debtors with a Dr balance, plus pending bills where available */
async function getOutstanding() {
  const [ledgers, bills] = await Promise.all([getLedgers(), getBills()]);
  const ageing = require('./ageing'); const slabs = ageing.slabs();
  const byParty = {};
  for (const b of bills) (byParty[b.party] = byParty[b.party] || []).push(b);
  return ledgers
    .filter((l) => /sundry debtors/i.test(l.primaryGroup || l.group) && l.closingBalance < 0)
    .map((l) => {
      const pb = (byParty[l.name] || []).sort((a, b) => a.date.localeCompare(b.date));
      const o = { party: l.name, phone: l.phone, group: l.group, amount: -l.closingBalance, bills: pb,
        maxOverdue: pb.reduce((m, b) => Math.max(m, b.overdueDays), 0) };
      return { ...o, ...ageing.forParty(o, slabs) }; // amounts per ageing slab
    })
    .sort((a, b) => b.amount - a.amount);
}

async function getLedgerStatement(ledger, from, to) {
  if (config.tally.mock) return mock.ledgerStatement(ledger, from, to);
  // Same source as Tally's own Ledger report: every voucher that posts to this ledger (journals too), and
  // nothing that doesn't (Sales/Purchase Orders, optional vouchers). Selecting by PartyLedgerName counted orders
  // as dues and missed journals. The whole history is read (from 1900) and the period is applied here, because
  // Tally's period variables are not applied reliably to these collections.
  const vars = { SVFROMDATE: '19000401', SVTODATE: to ? tDate(to) : '99991231' };
  const req = collectionRequest('WALedgerVch', 'Vouchers : Ledger',
    'Date,VoucherNumber,VoucherTypeName,PartyLedgerName,Narration,AllLedgerEntries.*,LedgerEntries.*', '', vars)
    // CHILDOF is a formula: quote the name, or "No Mobile Traders" is read as the logical value No and Tally
    // shows a modal "Bad formula" error (and stops answering until someone clicks OK).
    .replace('<TYPE>Vouchers : Ledger</TYPE>', `<TYPE>Vouchers : Ledger</TYPE><CHILDOF>${esc(`"${tdlStr(ledger)}"`)}</CHILDOF>`);
  const [info, r] = await Promise.all([getLedger(ledger), post(req)]);
  const moves = findList(r, 'VOUCHER').map((v) => {
    const entries = arr(v['ALLLEDGERENTRIES.LIST'] || v['LEDGERENTRIES.LIST']);
    const amt = entries.filter((x) => x.LEDGERNAME === ledger).reduce((s, x) => s + num(x.AMOUNT), 0); // negative = debit
    return { date: isoDate(v.DATE), type: v.VOUCHERTYPENAME, number: v.VOUCHERNUMBER, narration: v.NARRATION || '', amt };
  }).filter((m) => !to || m.date <= to).sort((a, b) => a.date.localeCompare(b.date));
  // Opening = the ledger's opening balance (books beginning) + everything before the period
  let running = (info?.openingBalance || 0) + moves.filter((m) => from && m.date < from).reduce((s, m) => s + m.amt, 0);
  const opening = running;
  const rows = moves.filter((m) => !from || m.date >= from).map((m) => {
    running += m.amt;
    return { date: m.date, type: m.type, number: m.number, narration: m.narration,
      debit: m.amt < 0 ? -m.amt : 0, credit: m.amt > 0 ? m.amt : 0, balance: running };
  });
  return { ledger: info || { name: ledger }, from, to, opening, rows, closing: running };
}

const isPrimary = (parent) => !parent || /^\W*Primary$/.test(parent);

/**
 * Primary groups (for BS / P&L) plus stock values. Revenue groups don't include stock, but Tally's P&L
 * debits Opening Stock and credits Closing Stock (the Stock-in-Hand group, an asset: Dr = negative).
 */
async function getGroups(vars) {
  const r = await post(collectionRequest('WAGroups', 'Group', 'Name,Parent,ClosingBalance,OpeningBalance,IsRevenue,IsDeemedPositive', '', vars));
  const all = findList(r, 'GROUP').map((g) => ({
    name: g.NAME, parent: g.PARENT || '', amount: num(g.CLOSINGBALANCE), opening: num(g.OPENINGBALANCE),
    revenue: String(g.ISREVENUE).toLowerCase() === 'yes',
  }));
  const stock = all.find((g) => /^stock[- ]in[- ]hand$/i.test(g.name));
  const primary = all.filter((g) => isPrimary(g.parent));
  primary.openingStock = stock ? -stock.opening : 0;
  primary.closingStock = stock ? -stock.amount : 0;
  return primary;
}

async function getBalanceSheet(asOn) {
  if (config.tally.mock) return mock.balanceSheet;
  const groups = await getGroups(asOn ? { SVTODATE: tDate(asOn) } : {});
  const bs = groups.filter((g) => !g.revenue && g.amount !== 0);
  // current period result (income Cr positive, expenses Dr negative, stock adjusted) appears as "Profit & Loss A/c", like in Tally
  const pnl = groups.filter((g) => g.revenue).reduce((s, g) => s + g.amount, 0) + groups.closingStock - groups.openingStock;
  const liabilities = bs.filter((g) => g.amount > 0).map((g) => ({ name: g.name, amount: g.amount }));
  const assets = bs.filter((g) => g.amount < 0).map((g) => ({ name: g.name, amount: -g.amount }));
  if (Math.abs(pnl) >= 0.01) (pnl > 0 ? liabilities : assets).push({ name: 'Profit & Loss A/c', amount: Math.abs(pnl) });
  return { asOn, liabilities, assets };
}

async function getProfitLoss(from, to) {
  if (config.tally.mock) return mock.profitLoss;
  // Same request as the Balance Sheet (to-date only): asking Tally for group balances with a from-date as well
  // made TallyPrime 7 hang at 100% CPU. Revenue group balances up to the to-date are the year-to-date P&L.
  const all = await getGroups(to ? { SVTODATE: tDate(to) } : {});
  from = '';
  const groups = all.filter((g) => g.revenue && g.amount !== 0);
  const income = groups.filter((g) => g.amount > 0).map((g) => ({ name: g.name, amount: g.amount }));
  const expenses = groups.filter((g) => g.amount < 0).map((g) => ({ name: g.name, amount: -g.amount }));
  if (Math.abs(all.openingStock) >= 0.01) expenses.unshift({ name: 'Opening Stock', amount: all.openingStock });
  if (Math.abs(all.closingStock) >= 0.01) income.push({ name: 'Closing Stock', amount: all.closingStock });
  const sum = (a) => a.reduce((s, x) => s + x.amount, 0);
  return { from, to, income, expenses, netProfit: sum(income) - sum(expenses) };
}

// where Tally is read from: the Tally Bridge (names of the PCs online) or the Tally address in Settings
const where = () => { if (!bridge.paired()) return tcfg().url; const b = bridge.summary(); return `Tally Bridge${b.names.length ? ': ' + b.names.join(', ') : ' (offline)'}`; };
async function ping() {
  if (config.tally.mock) return { connected: true, mock: true, company: 'Demo Company (mock)' };
  try {
    const open = await openCompanies(0); // names no company, so it never makes Tally open one
    const cur = currentCompany();
    const company = open.find((c) => c.toLowerCase() === cur.toLowerCase()) || open[0] || '';
    return { connected: true, mock: false, company, open, url: where(), ...(open.length ? {} : { error: 'No company is open in Tally' }) };
  } catch (e) {
    return { connected: false, mock: false, url: where(), error: e.name === 'AbortError' ? 'Timed out' : (e.cause?.code === 'ECONNREFUSED' ? 'Tally is not running or XML port is closed' : e.message) };
  }
}

/** Companies currently open (loaded) in Tally */
/**
 * Serial number of the TallyPrime licence ($$LicenseInfo:SerialNumber). Educational mode has none (0), and with no
 * company open Tally returns no row: both give serial ''. Read without naming a company, so Tally never opens one.
 */
let serialCache = { at: 0, v: null };
async function getSerial(maxAge = 5 * 60000) {
  if (config.tally.mock) return { serial: String(process.env.TALLY_MOCK_SERIAL ?? '700000001').replace(/[^0-9]/g, ''), edu: false };
  if (serialCache.v && Date.now() - serialCache.at < maxAge) return serialCache.v;
  const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>WASerial</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE>
<COLLECTION NAME="WASerial" ISMODIFY="No"><TYPE>Company</TYPE><FETCH>Name</FETCH><COMPUTE>WASN : $$LicenseInfo:SerialNumber</COMPUTE><COMPUTE>WAEDU : $$LicenseInfo:IsEducationalMode</COMPUTE></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
  const r = await withoutCompany(async () => post(xml));
  const c = findList(r, 'COMPANY')[0] || {};
  const sn = String(c.WASN || '').replace(/[^0-9]/g, '').replace(/^0+/, '');
  const v = { serial: sn, edu: /^yes$/i.test(String(c.WAEDU || '')) };
  serialCache = { at: Date.now(), v };
  return v;
}

async function getCompanies() {
  if (config.tally.mock) return ['Demo Company (mock)'];
  return [...await openCompanies(5000)];
}

module.exports = { kindOf, withCompany, withoutCompany, currentCompany, getCompanies, getSerial, rawPost, collectionRequest, ping, getLedgers, getLedger, getVoucher, getVouchers, getVoucherById, getLedgerById, getLedgerStatement, getBalanceSheet, getProfitLoss, getBills, getOutstanding };
