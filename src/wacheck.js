/**
 * Can this machine reach WhatsApp? Used by the "Check connection" button (POST /api/wa/check) and by
 * scripts/check-whatsapp.js. Checks DNS, the version list on GitHub, web.whatsapp.com, and that WhatsApp offers a
 * fresh, unlinked throwaway session a QR code. Nothing is linked and nothing is sent; the test session is deleted.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const why = (e) => e?.cause?.code || e?.code || e?.message || String(e);
let running = null; // one check at a time

async function run() {
  if (running) return running;
  running = check().finally(() => { running = null; });
  return running;
}

async function check() {
  const steps = [];
  const step = (name, ok, detail = '') => steps.push({ name, ok, detail });

  try { const a = await require('dns').promises.lookup('web.whatsapp.com', { all: true }); step('Find web.whatsapp.com (DNS)', true, [...new Set(a.map((x) => x.address))].join(', ')); }
  catch (e) { step('Find web.whatsapp.com (DNS)', false, why(e)); }

  try { const r = await fetch('https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/src/Defaults/baileys-version.json', { signal: AbortSignal.timeout(8000) }); step('WhatsApp version list (GitHub)', r.ok, r.ok ? (await r.json()).version.join('.') : 'HTTP ' + r.status); }
  catch (e) { step('WhatsApp version list (GitHub)', false, why(e) + ' (the connector then asks web.whatsapp.com)'); }

  try { const r = await fetch('https://web.whatsapp.com/', { signal: AbortSignal.timeout(8000) }); step('Open https://web.whatsapp.com', true, 'HTTP ' + r.status); }
  catch (e) { step('Open https://web.whatsapp.com', false, why(e)); }

  // a fresh session: WhatsApp should answer with a QR code
  const b = require('./walib').load(); // the same library the sessions use
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-check-'));
  try {
    let version;
    for (const f of [b.fetchLatestBaileysVersion, b.fetchLatestWaWebVersion]) { const r = await f?.({ timeout: 8000 }).catch(() => null); if (r?.isLatest) { version = r.version; break; } }
    const { state } = await b.useMultiFileAuthState(dir);
    const sock = (b.default || b.makeWASocket)({ auth: state, ...(version ? { version } : {}), logger: require('pino')({ level: 'silent' }), ...require('./wa-options').socketOptions() }); // exactly what the sessions use
    const res = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ ok: false, detail: 'no answer in 25 seconds' }), 25000);
      sock.ev.on('connection.update', ({ qr, connection, lastDisconnect }) => {
        if (qr) { clearTimeout(timer); resolve({ ok: true, detail: 'WhatsApp offered a QR code (version ' + (version ? version.join('.') : 'built-in') + ')' }); }
        else if (connection === 'close') {
          clearTimeout(timer);
          const e = lastDisconnect?.error;
          resolve({ ok: false, detail: `${e?.message || 'closed'}${e?.output?.statusCode ? ' · ' + e.output.statusCode : ''}` });
        }
      });
    });
    try { sock.ev.removeAllListeners?.(); sock.end(undefined); } catch { /* ignore */ }
    step('Connect to WhatsApp', res.ok, res.detail);
  } catch (e) { step('Connect to WhatsApp', false, why(e)); }
  finally { setTimeout(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }, 2000); }

  const ok = steps.every((s) => s.ok || s.name.includes('GitHub'));
  const summary = ok
    ? 'This server can reach WhatsApp.'
    : 'This server cannot reach WhatsApp. The server\'s firewall or hosting provider must allow outgoing HTTPS (port 443, and 5222) to web.whatsapp.com and *.whatsapp.net.';
  return { ok, summary, steps, at: new Date().toISOString() };
}

module.exports = { run };
