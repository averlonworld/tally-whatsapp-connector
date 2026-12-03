/**
 * Self-test against your REAL Tally (read-only: nothing is changed in Tally, nothing is sent on WhatsApp).
 *
 *   npm run selftest                 (uses TALLY_URL / TALLY_COMPANY from .env or Settings)
 *   npm run selftest -- --party "Sharma Traders" --voucher INV-101
 *
 * Checks every way the connector reads Tally, times each step, creates sample PDFs and saves
 * Tally's raw XML replies to data/selftest/ so problems can be diagnosed quickly.
 */
process.env.TALLY_MOCK = 'false';
const fs = require('fs');
const path = require('path');
const http = require('http');
const config = require('../src/config');
const tally = require('../src/tally');
const pdf = require('../src/pdf');
const settings = require('../src/settings');

const args = process.argv.slice(2);
const arg = (name) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : ''; };
const OUT = path.join(config.dataDir, 'selftest');
fs.mkdirSync(OUT, { recursive: true });

const results = [];
const C = { PASS: '\x1b[32mPASS\x1b[0m', WARN: '\x1b[33mWARN\x1b[0m', FAIL: '\x1b[31mFAIL\x1b[0m', INFO: '\x1b[36mINFO\x1b[0m' };
function log(status, name, detail = '', ms) {
  results.push({ status, name, detail, ms });
  console.log(`${C[status]}  ${name.padEnd(38)} ${ms !== undefined ? String(ms + ' ms').padStart(8) + '  ' : '          '}${detail}`);
}
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    const ms = Date.now() - t0;
    const [status, detail] = Array.isArray(r) ? r : ['PASS', r || ''];
    log(ms > 8000 && status === 'PASS' ? 'WARN' : status, name, ms > 8000 ? `${detail} (slow)` : detail, ms);
    return r;
  } catch (e) {
    log('FAIL', name, e.name === 'AbortError' ? 'timed out after 20 s' : (e.cause?.code || '') + ' ' + e.message, Date.now() - t0);
    return null;
  }
}
async function saveRaw(name, id, type, fetch, filter, vars, compute) {
  try { fs.writeFileSync(path.join(OUT, `raw-${name}.xml`), await tally.rawPost(tally.collectionRequest(id, type, fetch, filter, vars, compute))); } catch { /* ignore */ }
}
const inr = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = new Date().toISOString().slice(0, 10);

(async () => {
  const t = settings.get('tally');
  console.log(`\nTally WhatsApp Connector - self-test against ${t.url}${t.company ? ` (company: ${t.company})` : ''}\nRead-only. Output folder: ${OUT}\n`);

  // 1. Connection
  const ping = await step('Tally XML port reachable', async () => {
    const p = await tally.ping();
    if (!p.connected) throw new Error(p.error + ' -> In Tally: F1 > Settings > Connectivity > Client/Server = Both, Port 9000');
    return `company: ${p.company || '(active company)'}`;
  });
  if (!ping) return finish();

  // 2. Companies
  await step('Loaded companies', async () => {
    const raw = await tally.rawPost(tally.collectionRequest('STCompanies', 'Company', 'Name, StartingFrom, BooksFrom'));
    fs.writeFileSync(path.join(OUT, 'raw-companies.xml'), raw);
    const names = [...raw.matchAll(/<COMPANY NAME="([^"]+)"/g)].map((m) => m[1]);
    if (names.length > 1 && !t.company) return ['WARN', `${names.length} companies open (${names.join(', ')}). Set the company name in Settings > Tally connection so the right one is used.`];
    return names.join(', ') || 'active company';
  });

  // 3. Ledgers & mobile numbers
  let ledgers = [];
  await step('Ledgers & parties', async () => {
    await saveRaw('ledgers', 'STLedgers', 'Ledger', 'Name,Parent,LedgerMobile,LedgerPhone,ClosingBalance', '', {}, 'PrimaryGrp : $_PrimaryGroup');
    ledgers = await tally.getLedgers();
    const parties = ledgers.filter((l) => /sundry (debtors|creditors)/i.test(l.primaryGroup || l.group));
    const subGroups = parties.filter((l) => !/sundry (debtors|creditors)/i.test(l.group)).length;
    const noPrimary = ledgers.length && ledgers.every((l) => !l.primaryGroup || l.primaryGroup === l.group);
    const detail = `${ledgers.length} ledgers, ${parties.length} customers/suppliers${subGroups ? ` (${subGroups} in sub-groups)` : ''}`;
    if (!parties.length) return ['WARN', detail + ' - no ledgers found under Sundry Debtors/Creditors'];
    if (noPrimary && subGroups === 0) return ['PASS', detail + ' (primary group detection: could not confirm, fine if you have no sub-groups)'];
    return detail;
  });
  const parties = ledgers.filter((l) => /sundry (debtors|creditors)/i.test(l.primaryGroup || l.group));
  await step('Mobile No. on party ledgers', async () => {
    const withMob = parties.filter((l) => l.phone);
    const bad = withMob.filter((l) => l.phone.length < 10 || l.phone.length > 13);
    const pct = parties.length ? Math.round(withMob.length / parties.length * 100) : 0;
    const detail = `${withMob.length} of ${parties.length} have a number (${pct}%)${bad.length ? `; ${bad.length} look invalid e.g. ${bad.slice(0, 3).map((l) => `${l.name}: ${l.phone}`).join(', ')}` : ''}`;
    if (!withMob.length) return ['WARN', detail + ' - fill Mobile No. in party ledgers (with country code) to send'];
    const no10 = withMob.filter((l) => l.phone.length === 10).length;
    return [bad.length ? 'WARN' : 'PASS', detail + (no10 ? `; ${no10} have no country code (91 will be assumed)` : '')];
  });

  // 4. Vouchers
  let sales = [];
  const vtype = arg('vtype') || 'Sales';
  await step(`${vtype} vouchers (last 90 days)`, async () => {
    const from = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);
    await saveRaw('vouchers', 'STVouchers', 'Voucher', 'MasterID,Date,VoucherNumber,VoucherTypeName,PartyLedgerName,Amount', `$VoucherTypeName = "${vtype}"`, { SVFROMDATE: from.replace(/-/g, ''), SVTODATE: today.replace(/-/g, '') });
    sales = await tally.getVouchers({ type: vtype, from, to: today });
    if (!sales.length) return ['WARN', `no ${vtype} vouchers in the last 90 days (use --vtype "<your sales voucher type>" if it has another name)`];
    const noId = sales.filter((v) => !v.id).length;
    return [noId ? 'WARN' : 'PASS', `${sales.length} found, latest ${sales[0].number} (${sales[0].date})${noId ? `; ${noId} without MasterID` : ''}`];
  });

  const vnum = arg('voucher') || sales[0]?.number;
  let voucher = null;
  if (vnum) {
    voucher = await step(`Voucher ${vnum} by number`, async () => {
      const v = await tally.getVoucher(vnum, arg('voucher') ? undefined : vtype);
      if (!v) throw new Error('not found');
      fs.writeFileSync(path.join(OUT, `voucher-${String(vnum).replace(/[^\w-]/g, '_')}.json`), JSON.stringify(v, null, 2));
      const issues = [];
      if (!v.party) issues.push('no party');
      if (!(v.total > 0)) issues.push('total is 0');
      if (!v.items.length) issues.push('no stock items (fine for accounting-only invoices)');
      return [issues.length && !(issues.length === 1 && issues[0].startsWith('no stock')) ? 'WARN' : 'PASS', `${v.type}, ${v.party}, ${v.items.length} items, ${v.taxes.length} tax lines, total ${inr(v.total)}${issues.length ? ' - ' + issues.join(', ') : ''}`];
    }) && await tally.getVoucher(vnum, arg('voucher') ? undefined : vtype);
    if (voucher?.id) {
      await step('Voucher by MasterID (used by Alt+W)', async () => {
        const v = await tally.getVoucherById(voucher.id);
        if (!v) throw new Error(`MasterID ${voucher.id} lookup returned nothing - Alt+W falls back to the voucher number`);
        return v.number === voucher.number ? `MasterID ${voucher.id} -> ${v.number}` : ['WARN', `MasterID ${voucher.id} returned ${v.number}`];
      });
    } else log('WARN', 'Voucher by MasterID (used by Alt+W)', 'no MasterID available; Alt+W will use the voucher number instead');
  }

  // 5. Bills / outstanding
  let outstanding = [];
  await step('Bill-wise pending bills', async () => {
    await saveRaw('bills', 'STBills', 'Bills', 'Name,Parent,ClosingBalance,BillDate,BillCreditPeriod', '$$IsDr:$ClosingBalance');
    const bills = await tally.getBills();
    if (!bills.length) return ['WARN', 'none returned - reminders will show the total outstanding without bill list (enable bill-wise details on party ledgers for bill lists)'];
    const overdue = bills.filter((b) => b.overdueDays > 0).length;
    return `${bills.length} pending bills, ${overdue} overdue`;
  });
  await step('Outstanding receivables', async () => {
    outstanding = await tally.getOutstanding();
    if (!outstanding.length) return ['WARN', 'no debtors with a Dr balance'];
    const total = outstanding.reduce((s, o) => s + o.amount, 0);
    return `${outstanding.length} parties, total ${inr(total)}; top: ${outstanding[0].party} ${inr(outstanding[0].amount)}`;
  });

  // 6. Statement
  const partyName = arg('party') || outstanding[0]?.party || parties[0]?.name;
  let statement = null;
  if (partyName) {
    statement = await step(`Ledger statement: ${partyName}`, async () => {
      const st = await tally.getLedgerStatement(partyName);
      const l = ledgers.find((x) => x.name === partyName);
      const diff = l ? Math.abs(Math.abs(st.closing) - Math.abs(l.closingBalance)) : 0;
      const detail = `${st.rows.length} entries, opening ${inr(st.opening)}, closing ${inr(Math.abs(st.closing))} ${st.closing < 0 ? 'Dr' : 'Cr'}`;
      if (l && diff > 1) return ['WARN', `${detail} - differs from ledger closing ${inr(Math.abs(l.closingBalance))} by ${inr(diff)} (journal/contra entries may be missing from the statement)`];
      return detail;
    }) && await tally.getLedgerStatement(partyName);
  }

  // Statements drive reminder amounts: every party's statement must end on Tally's own ledger balance
  // (catches orders counted as dues, missing journals...)
  if (parties.length) {
    await step('Statement = ledger balance (10 parties)', async () => {
      const bad = [];
      const sample = parties.filter((p) => Math.abs(p.closingBalance) >= 0.01).slice(0, 10);
      for (const p of sample) {
        const st = await tally.getLedgerStatement(p.name);
        if (Math.abs(st.closing - p.closingBalance) > 1) bad.push(`${p.name}: statement ${inr(st.closing)} vs Tally ${inr(p.closingBalance)}`);
      }
      if (bad.length) return ['FAIL', bad.join('; ')];
      return `${sample.length} checked, all match`;
    });
  }

  // 7. Reports
  let bs = null; let pl = null;
  bs = await step('Balance Sheet', async () => {
    const r = await tally.getBalanceSheet(today);
    const a = r.assets.reduce((s, x) => s + x.amount, 0); const li = r.liabilities.reduce((s, x) => s + x.amount, 0);
    if (!r.assets.length && !r.liabilities.length) return ['WARN', 'empty'];
    const diff = Math.abs(a - li);
    return [diff > 1 ? 'WARN' : 'PASS', `assets ${inr(a)}, liabilities ${inr(li)}${diff > 1 ? ` (differ by ${inr(diff)}: P&L/opening difference may not be included)` : ''}`];
  }) && await tally.getBalanceSheet(today);
  pl = await step('Profit & Loss', async () => {
    const r = await tally.getProfitLoss();
    if (!r.income.length && !r.expenses.length) return ['WARN', 'empty'];
    return `net ${r.netProfit >= 0 ? 'profit' : 'loss'} ${inr(Math.abs(r.netProfit))}`;
  }) && await tally.getProfitLoss();

  // 8. PDFs
  await step('Sample PDFs', async () => {
    const made = [];
    if (voucher) { fs.writeFileSync(path.join(OUT, 'sample-voucher.pdf'), await pdf.voucherPdf(voucher, ledgers.find((l) => l.name === voucher.party), null)); made.push('voucher'); }
    if (statement) { fs.writeFileSync(path.join(OUT, 'sample-statement.pdf'), await pdf.ledgerPdf(statement, null, 0)); made.push('statement'); }
    if (bs) { fs.writeFileSync(path.join(OUT, 'sample-balance-sheet.pdf'), await pdf.balanceSheetPdf(bs)); made.push('balance sheet'); }
    if (pl) { fs.writeFileSync(path.join(OUT, 'sample-profit-loss.pdf'), await pdf.profitLossPdf(pl)); made.push('P&L'); }
    return made.length ? `${made.join(', ')} -> open them in ${OUT} and compare with Tally` : ['WARN', 'nothing to render'];
  });

  // 9. Speed (Tally answers while idle)
  await step('Response time (5 quick requests)', async () => {
    const t0 = Date.now(); for (let i = 0; i < 5; i++) await tally.ping();
    const avg = Math.round((Date.now() - t0) / 5);
    return [avg > 3000 ? 'WARN' : 'PASS', `average ${avg} ms per request`];
  });

  // 10. Connector + add-on bridge (if the connector is running)
  await new Promise((resolve) => {
    const t0 = Date.now();
    http.get({ host: '127.0.0.1', port: config.port, path: '/tdl/status?t=1', timeout: 3000 }, (res) => {
      let b = ''; res.on('data', (d) => (b += d)); res.on('end', () => {
        const wa = b.match(/<WHATSAPP>([^<]*)/)?.[1] || '?';
        log(/Linked/.test(wa) ? 'PASS' : 'WARN', 'Connector & Tally add-on bridge', `running on port ${config.port}; WhatsApp: ${wa}`, Date.now() - t0); resolve();
      });
    }).on('error', () => { log('INFO', 'Connector & Tally add-on bridge', `connector not running on port ${config.port} (start it to test the add-on)`); resolve(); })
      .on('timeout', function () { this.destroy(); });
  });

  finish();
})();

function finish() {
  const n = (s) => results.filter((r) => r.status === s).length;
  const summary = `\n${n('PASS')} passed, ${n('WARN')} warnings, ${n('FAIL')} failed.`;
  console.log(summary + (n('FAIL') ? '  Fix the FAIL items first.' : n('WARN') ? '  Review the warnings.' : '  Everything looks good.'));
  const report = results.map((r) => `${r.status.padEnd(5)} ${r.name.padEnd(38)} ${r.ms !== undefined ? (r.ms + ' ms').padStart(8) : ''.padStart(8)}  ${r.detail}`).join('\n');
  fs.writeFileSync(path.join(OUT, 'report.txt'), `Self-test ${new Date().toISOString()}\nTally: ${settings.get('tally').url}\n\n${report}\n${summary}\n`);
  console.log(`Report saved: ${path.join(OUT, 'report.txt')}\n`);
  process.exit(n('FAIL') ? 1 : 0);
}
