/**
 * Can this machine reach WhatsApp? For when the dashboard says "Cannot reach WhatsApp".
 * Checks DNS, the version list on GitHub, web.whatsapp.com, and that WhatsApp hands a fresh, unlinked session a
 * QR code. Nothing is linked and nothing is sent; the test session is thrown away.
 *
 *   docker exec tally-whatsapp-connector node scripts/check-whatsapp.js
 *   node scripts/check-whatsapp.js            (Windows install, in the connector folder)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ok = (what, more = '') => console.log(`OK      ${what}${more ? '  ' + more : ''}`);
const bad = (what, more = '') => { console.log(`FAILED  ${what}${more ? '  ' + more : ''}`); failed = true; };
let failed = false;
const why = (e) => e?.cause?.code || e?.code || e?.message || String(e);

(async () => {
  try { const a = await require('dns').promises.lookup('web.whatsapp.com', { all: true }); ok('DNS web.whatsapp.com', a.map((x) => x.address).join(', ')); }
  catch (e) { bad('DNS web.whatsapp.com', why(e)); }

  try { const r = await fetch('https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json', { signal: AbortSignal.timeout(10000) }); r.ok ? ok('GitHub version list', (await r.json()).version.join('.')) : bad('GitHub version list', 'HTTP ' + r.status); }
  catch (e) { bad('GitHub version list', why(e) + ' (the connector then asks web.whatsapp.com)'); }

  try { const r = await fetch('https://web.whatsapp.com/', { signal: AbortSignal.timeout(10000) }); ok('https://web.whatsapp.com', 'HTTP ' + r.status); }
  catch (e) { bad('https://web.whatsapp.com', why(e)); }

  // a fresh session: WhatsApp should answer with a QR code
  const b = require('@whiskeysockets/baileys');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-check-'));
  const done = (code) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } process.exit(code); };
  let version;
  for (const f of [b.fetchLatestBaileysVersion, b.fetchLatestWaWebVersion]) { const r = await f({ timeout: 10000 }).catch(() => null); if (r?.isLatest) { version = r.version; break; } }
  const { state } = await b.useMultiFileAuthState(dir);
  const sock = (b.default || b.makeWASocket)({ auth: state, ...(version ? { version } : {}), logger: require('pino')({ level: 'silent' }), browser: b.Browsers.windows('Tally Connector') });
  const timer = setTimeout(() => { bad('WhatsApp connection', 'no answer in 30 s'); done(1); }, 30000);
  let finished = false;
  sock.ev.on('connection.update', ({ qr, connection, lastDisconnect }) => {
    if (finished) return;
    if (qr) { finished = true; clearTimeout(timer); ok('WhatsApp connection', 'a QR code was offered (version ' + (version || 'built-in').toString().replace(/,/g, '.') + ')'); try { sock.end(undefined); } catch { /* ignore */ } console.log(failed ? '\nWhatsApp works, but see the line above.' : '\nAll good: this machine can reach WhatsApp.'); done(0); }
    if (connection === 'close') {
      finished = true; clearTimeout(timer);
      const e = lastDisconnect?.error; bad('WhatsApp connection', `${e?.message || 'closed'}${e?.output?.statusCode ? ' (' + e.output.statusCode + ')' : ''}`);
      console.log('\nThis machine cannot hold a connection to WhatsApp. Check its firewall / outgoing traffic to web.whatsapp.com and *.whatsapp.net on port 443 (and 5222).');
      done(1);
    }
  });
})().catch((e) => { console.log('FAILED ', why(e)); process.exit(1); });
