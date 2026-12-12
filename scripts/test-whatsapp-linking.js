/**
 * Linking WhatsApp, with a fake WhatsApp library (nothing real is contacted):
 *  - an unscanned QR code (WhatsApp ends it: 408) brings a new code at once, not "Cannot reach WhatsApp"; after
 *    3 unscanned codes the connector stops and waits for "Show a new QR code"
 *  - "restart required" (515) reconnects at once; many in a row with a saved session means it is broken: a fresh
 *    session starts by itself (new QR code), instead of retrying for ever
 *  - the WhatsApp version is looked up once, not before every attempt
 *
 *   node scripts/test-whatsapp-linking.js        (also part of: npm test)
 */
const os = require('os');
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'twc-wa-'));
process.env.DATA_DIR = DIR; process.env.WA_MOCK = 'false'; process.env.TALLY_MOCK = 'true'; process.env.BACKUP_DAYS = '0';

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`PASS  ${name}`); } else { fail++; console.log(`FAIL  ${name}${detail !== undefined ? `  ->  ${JSON.stringify(detail).slice(0, 300)}` : ''}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---- the fake WhatsApp library: each new connection plays the next scripted ending */
const sockets = []; let lookups = 0; let script = () => {};
const fake = {
  DisconnectReason: { loggedOut: 401, timedOut: 408, restartRequired: 515 },
  useMultiFileAuthState: async (dir) => ({ state: { creds: fs.existsSync(path.join(dir, 'creds.json')) ? { me: { id: '919800000000:1@s.whatsapp.net' } } : {}, keys: {} }, saveCreds: async () => {} }),
  fetchLatestBaileysVersion: async () => { lookups++; return { version: [2, 3000, 1], isLatest: true }; },
  makeWASocket: () => {
    const sock = { ev: new EventEmitter(), end() {}, user: null };
    sockets.push(sock);
    setTimeout(() => script(sock), 20);
    return sock;
  },
};
fake.default = fake.makeWASocket;
// the same fake for Baileys 6.7 and 7 (WA_BAILEYS=7 runs this test against the Baileys 7 code paths)
for (const name of ['@whiskeysockets/baileys', 'baileys7']) require.cache[require.resolve(name)] = { id: 'fake-' + name, filename: 'fake', loaded: true, exports: fake };
const close = (sock, code, message) => sock.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: code }, message } } });

(async () => {
  const wa = require('../src/whatsapp');
  const lic = require('../src/licence'); lic.status = () => ({ active: true }); lic.numberLimit = () => null; lic.assertActive = () => {}; // as with an active plan
  const auth = path.join(DIR, 'wa-auth');
  try {
    console.log('\n# Nobody scans the QR code');
    script = (sock) => { sock.ev.emit('connection.update', { qr: 'QR-' + sockets.length }); setTimeout(() => close(sock, 408, 'QR refs attempts ended'), 30); };
    wa.startAccount(1);
    await sleep(3500);
    let st = wa.getState(1);
    check('a new QR code comes at once after an unscanned one (3 codes in about 2 s, no long waits)', sockets.length === 3, sockets.length);
    check('then it stops and waits ("QR code expired"), with no "Cannot reach WhatsApp" error', st.qrExpired === true && !st.error && st.status === 'disconnected', st);
    await sleep(1500);
    check('no more attempts while waiting', sockets.length === 3, sockets.length);
    script = (sock) => sock.ev.emit('connection.update', { qr: 'QR-again' });
    wa.link(1);
    await sleep(400);
    st = wa.getState(1);
    check('"Show a new QR code" shows one straight away', sockets.length === 4 && st.status === 'qr' && !st.qrExpired, st);
    check('the WhatsApp version was looked up once, not before every attempt', lookups === 1, lookups);

    console.log('\n# WhatsApp cannot be reached (no internet: also 408, but no QR code was shown)');
    let before0 = sockets.length;
    script = (sock) => close(sock, 408, 'WebSocket Error (getaddrinfo ENOTFOUND web.whatsapp.com)');
    wa.startAccount(1);
    await sleep(2500);
    st = wa.getState(1);
    check('a network failure is shown as such and retried (not taken for an expired QR code)', !st.qrExpired && /ENOTFOUND/.test(st.error || '') && sockets.length > before0, st);
    script = (sock) => sock.ev.emit('connection.update', { qr: 'QR-back' });
    await sleep(6500);
    check('when the network is back, a QR code appears by itself', wa.getState(1).status === 'qr', wa.getState(1));

    console.log('\n# WhatsApp keeps answering "restart required" (515) for a saved session');
    fs.mkdirSync(auth, { recursive: true }); fs.writeFileSync(path.join(auth, 'creds.json'), '{}'); // a linked number
    const before = sockets.length;
    script = (sock) => close(sock, 515, 'Stream Errored (restart required)');
    wa.startAccount(1);
    await sleep(3200);
    check('it reconnects at once after each 515 (4 tries in about 2 s)', sockets.length - before >= 4, sockets.length - before);
    check('after 4 in a row the broken session is dropped (a fresh one starts)', !fs.existsSync(path.join(auth, 'creds.json')));
    script = (sock) => sock.ev.emit('connection.update', { qr: 'QR-fresh' });
    await sleep(1500);
    st = wa.getState(1);
    check('a new QR code is shown, with a note to remove the old linked device', st.status === 'qr' && /Linked devices/.test(st.notice || ''), st);

    console.log('\n# A 515 right after scanning (normal) connects');
    fs.mkdirSync(auth, { recursive: true }); fs.writeFileSync(path.join(auth, 'creds.json'), '{}');
    let n = 0;
    script = (sock) => { n++; if (n === 1) close(sock, 515, 'Stream Errored (restart required)'); else { sock.user = { id: '919800000000:1@s.whatsapp.net', name: 'Shop' }; sock.ev.emit('connection.update', { connection: 'open' }); } };
    wa.startAccount(1);
    await sleep(1500);
    st = wa.getState(1);
    check('connected after one restart, notice cleared', st.status === 'connected' && !st.notice && !st.error, st);

    console.log('\n# Replying to a chat whose number WhatsApp hides (id "...@lid")');
    const live = sockets[sockets.length - 1];
    const sent = [];
    live.onWhatsApp = async () => [{ exists: false }]; // WhatsApp's lookup knows only phone numbers
    live.sendMessage = async (jid, content) => { sent.push(jid); return { key: { id: 'MSG' + sent.length } }; };
    let r = null; let err = null;
    try { r = await wa.send({ jid: '63827660021897@lid', text: 'Hello' }); } catch (e) { err = e.message; }
    check('the reply is sent (no "is not on WhatsApp")', !err && r?.status === 'sent' && sent[0] === '63827660021897@lid', err || r);
    err = null;
    try { await wa.send({ phone: '919999999999', text: 'Hello' }); } catch (e) { err = e.message; }
    check('a real phone number that is not on WhatsApp is still refused', /is not on WhatsApp/.test(err || ''), err);
    require('../src/inbox').realPhone('63827660021897@lid', '919876543210');
    const c = require('../src/db').prepare("SELECT phone FROM contacts WHERE jid='63827660021897@lid'").get();
    check('when WhatsApp tells the real number behind a hidden id, it is kept', c?.phone === '919876543210', c);
    const inbox = require('../src/inbox');
    inbox.upsertContact('111222333444555@lid', {}, 1);
    live.ev.emit('contacts.upsert', [{ id: '111222333444555@lid', jid: '919811111111@s.whatsapp.net', name: 'Ravi Traders' }, { id: '919822222222@s.whatsapp.net' }]);
    const c2 = require('../src/db').prepare("SELECT phone, name FROM contacts WHERE jid='111222333444555@lid'").get();
    check("the phone's contact list gives the real number and saved name of a hidden contact", c2?.phone === '919811111111' && c2?.name === 'Ravi Traders', c2);
    inbox.upsertContact('999888777666555@lid', {}, 1);
    live.ev.emit('lid-mapping.update', { lid: '999888777666555@lid', pn: '919833333333@s.whatsapp.net' });
    const c3 = require('../src/db').prepare("SELECT phone FROM contacts WHERE jid='999888777666555@lid'").get();
    check('Baileys 7 hidden-id mappings give the real number', c3?.phone === '919833333333', c3);
  } catch (e) { console.error(e); fail++; }
  console.log(`\n${pass} passed, ${fail} failed`);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* */ }
  process.exit(fail ? 1 : 0);
})();
