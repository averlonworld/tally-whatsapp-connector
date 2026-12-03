#!/usr/bin/env node
/**
 * Loads the test masters and vouchers (scripts/test-data/*.xml) into the Tally company "WA Test Company".
 *
 *   node scripts/import-test-data.js            masters + vouchers
 *   node scripts/import-test-data.js masters    masters only
 *   node scripts/import-test-data.js vouchers   vouchers only
 *
 * Safety: it only ever imports into a company named exactly "WA Test Company", and refuses to run unless that
 * company is open in Tally. Vouchers are skipped if the company already has any (use --force to add them again).
 * Tally address: TALLY_URL (default http://localhost:9000).
 */
const fs = require('fs');
const path = require('path');

const COMPANY = 'WA Test Company';
const URL = process.env.TALLY_URL || 'http://localhost:9000';
const DIR = path.join(__dirname, 'test-data');
const args = process.argv.slice(2);
const force = args.includes('--force');
const what = args.find((a) => !a.startsWith('--')) || 'all';

async function tally(xml) {
  const res = await fetch(URL, { method: 'POST', headers: { 'Content-Type': 'text/xml' }, body: xml });
  if (!res.ok) throw new Error(`Tally responded ${res.status}`);
  return (await res.text()).replace(/&#\d+;/g, '').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
}

const exportReq = (id, type, fetch, company) => `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${company ? `<SVCURRENTCOMPANY>${company}</SVCURRENTCOMPANY>` : ''}</STATICVARIABLES>
<TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;

const importReq = (report, body) => `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA>
<REQUESTDESC><REPORTNAME>${report}</REPORTNAME><STATICVARIABLES><SVCURRENTCOMPANY>${COMPANY}</SVCURRENTCOMPANY></STATICVARIABLES></REQUESTDESC>
<REQUESTDATA>${body}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

const tag = (xml, t) => (xml.match(new RegExp(`<${t}>([^<]*)</${t}>`, 'i')) || [])[1];

async function load(file, report) {
  const body = fs.readFileSync(path.join(DIR, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '').trim();
  const out = await tally(importReq(report, body));
  const r = { created: tag(out, 'CREATED'), altered: tag(out, 'ALTERED'), errors: tag(out, 'ERRORS'), exceptions: tag(out, 'EXCEPTIONS') };
  const lineErrors = [...out.matchAll(/<LINEERROR>([^<]*)<\/LINEERROR>/gi)].map((m) => m[1]);
  console.log(`${file}: created ${r.created ?? '?'}, altered ${r.altered ?? 0}, errors ${r.errors ?? '?'}, exceptions ${r.exceptions ?? 0}`);
  lineErrors.forEach((e) => console.log('  ! ' + e));
  if (!r.created && !lineErrors.length) console.log(out.slice(0, 1500));
  return Number(r.errors || 0) + Number(r.exceptions || 0) + lineErrors.length;
}

(async () => {
  const companies = await tally(exportReq('WACos', 'Company', 'Name'));
  const names = [...companies.matchAll(/<COMPANY NAME="([^"]*)"/g)].map((m) => m[1]);
  if (!names.includes(COMPANY)) {
    console.error(`Refusing: "${COMPANY}" is not open in Tally (open: ${names.join(', ') || 'none'}). Create/open it first.`);
    process.exit(2);
  }
  let problems = 0;
  if (what === 'all' || what === 'masters') problems += await load('masters.xml', 'All Masters');
  if (what === 'all' || what === 'vouchers') {
    const v = await tally(exportReq('WAVchCount', 'Voucher', 'VoucherNumber', COMPANY));
    const count = (v.match(/<VOUCHER /g) || []).length;
    if (count && !force) console.log(`vouchers.xml: skipped, "${COMPANY}" already has ${count} voucher(s). Use --force to import again.`);
    else problems += await load('vouchers.xml', 'Vouchers');
  }
  process.exit(problems ? 1 : 0);
})().catch((e) => { console.error('Import failed:', e.message); process.exit(1); });
