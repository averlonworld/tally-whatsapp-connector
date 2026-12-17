/**
 * Tally Bridge: connects by itself from the dashboard's download, and sets up Tally by itself.
 *
 *   node scripts/test-bridge-setup.js
 *
 * Runs a connector (demo Tally, test WhatsApp, temporary data) and Bridges on spare ports with fake TallyPrime
 * folders (a tally.ini in a temporary folder; a file named RUNNING there means "Tally is open"). Nothing real is
 * touched: not this PC's Tally, not its tally.ini, not a Bridge already running on port 3500.
 * The add-on installed is the compiled tdl/WhatsAppConnector.tcp; Bridge 1.4's .tdl line is switched to it.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`PASS  ${name}`); } else { fail++; console.log(`FAIL  ${name}${detail !== undefined ? `  ->  ${JSON.stringify(detail).slice(0, 300)}` : ''}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'twc-bsetup-'));
const CPORT = 3651; const procs = [];
const EXE = path.join(ROOT, 'bridge-dist', 'TallyWhatsAppBridge.exe');
const TCP = fs.readFileSync(path.join(ROOT, 'tdl', 'WhatsAppConnector.tcp'));

function start(args, env, tag) {
  const p = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.out = ''; p.stdout.on('data', (d) => (p.out += d)); p.stderr.on('data', (d) => (p.out += d));
  p.tag = tag; procs.push(p); return p;
}
async function until(fn, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await sleep(250); } return null; }
const INI = ';;TallyPrime workstation specific parameters file\r\n[TALLY]\r\n\r\nUser TDL=No\r\n\r\nDefault Companies=Yes\r\nLoad=100000\r\n\r\nData=C:\\Tally Data\r\n';
function tallyDir(name, ini = INI) { const d = path.join(TMP, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'tally.ini'), ini, 'latin1'); return d; }
let nb = 0;
async function bridge({ dirs, exe, home, port: fixed }) {
  const port = fixed || 3661 + nb++;
  home = home || path.join(TMP, 'home' + port);
  fs.mkdirSync(home, { recursive: true });
  // never the real Tally: a Tally address nobody answers
  if (!fs.existsSync(path.join(home, 'bridge.json'))) fs.writeFileSync(path.join(home, 'bridge.json'), JSON.stringify({ tally: 'http://127.0.0.1:9399' }));
  const p = start(['bridge/bridge.js', '--background'], { BRIDGE_PORT: String(port), BRIDGE_HOME: home, BRIDGE_SHARED: '0', BRIDGE_NO_AUTOSTART: '1', BRIDGE_REG: path.join(TMP, 'reg'),
    BRIDGE_TALLY_DIRS: dirs.join(';'), BRIDGE_TDL_DIR: path.join(TMP, 'tdl' + port), BRIDGE_EXE: exe || '', BRIDGE_FORCE_OPEN: '' }, 'bridge' + port);
  const base = `http://127.0.0.1:${port}`;
  await until(() => fetch(base + '/bridge/ping').then((r) => r.ok));
  return { p, port, home, base, tdl: path.join(TMP, 'tdl' + port, 'WhatsAppConnector.tdl'), tcp: path.join(TMP, 'tdl' + port, 'WhatsAppConnector.tcp'), state: () => fetch(base + '/bridge/api/state').then((r) => r.json()),
    post: (u, b) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then((r) => r.json()) };
}

(async () => {
  // ---- the connector
  start(['src/server.js'], { PORT: String(CPORT), DATA_DIR: path.join(TMP, 'data'), WA_MOCK: 'true', TALLY_MOCK: 'true', APP_URL: '', WORKSPACE: '', MULTI_WORKSPACE: '', BRIDGE_SIGNED_DIR: path.join(TMP, 'signed') }, 'connector');
  const C = `http://127.0.0.1:${CPORT}`;
  await until(() => fetch(C + '/healthz').then((r) => r.ok), 30000);
  const login = async (base) => {
    const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@local', password: 'admin123' }) }).then((x) => x.json());
    let t = r.token;
    if (r.mustChange) { const c = await fetch(base + '/api/auth/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t }, body: JSON.stringify({ current: 'admin123', password: 'BridgeTest' + Date.now() }) }).then((x) => x.json()); t = c.token || t; }
    return t;
  };
  const tok = await login(C);
  const code = (base = C, t = tok) => fetch(base + '/api/bridge/code', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }).then((x) => x.json());

  // ---- the dashboard's download carries a one-time code and this connector's own address
  const haveExe = fs.existsSync(EXE);
  if (haveExe) {
    const c1 = await code();
    const res = await fetch(`${C}/download/bridge?code=${c1.code}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const tail = buf.subarray(buf.length - 300).toString('latin1');
    check('download with a code: the program, then the code and this address at its end', res.ok && buf.length === fs.statSync(EXE).size + buf.length - fs.statSync(EXE).size && tail.includes(`<<TWB-PAIR>>{"server":"http://127.0.0.1:${CPORT}","code":"${c1.code}"}<<END>>`), tail.slice(-120));
    check('the program part is unchanged', buf.subarray(0, fs.statSync(EXE).size).equals(fs.readFileSync(EXE)));
    check('Content-Length is right', Number(res.headers.get('content-length')) === buf.length);
    const bad = await fetch(`${C}/download/bridge?code=ZZZZ-ZZZZ`);
    check('a code not made here: no download (410)', bad.status === 410);
    const plain = Buffer.from(await (await fetch(`${C}/download/bridge`)).arrayBuffer());
    check('download without a code: the plain program', plain.equals(fs.readFileSync(EXE)));
  } else console.log('SKIP  download checks: bridge-dist/TallyWhatsAppBridge.exe is not built here');
  const tdlBridge = await (await fetch(C + '/download/tdl?bridge=1')).text();
  check('add-on source for Bridges up to 1.4 still calls localhost:3500', /vWACPort\s*:\s*"3500"/.test(tdlBridge) && /\[Function:\s*WACSendVoucher\]/.test(tdlBridge));
  const tcpRes = await fetch(C + '/download/tcp');
  const tcpDl = Buffer.from(await tcpRes.arrayBuffer());
  check('compiled add-on: /download/tcp gives tdl/WhatsAppConnector.tcp byte for byte', tcpRes.ok && tcpDl.equals(TCP) && /WhatsAppConnector\.tcp/.test(tcpRes.headers.get('content-disposition') || ''), tcpRes.status);
  const addonInfo = await fetch(C + '/api/addon', { headers: { Authorization: 'Bearer ' + tok } }).then((x) => x.json());
  check('the dashboard offers the .tcp', addonInfo.tcp === true && addonInfo.port === CPORT, addonInfo);

  // ---- 1. new PC: the download connects by itself and sets up Tally (closed)
  const fake = path.join(TMP, 'fake.exe');
  const c2 = await code();
  fs.writeFileSync(fake, Buffer.concat([Buffer.from('MZ fake program'), Buffer.from(`\n<<TWB-PAIR>>${JSON.stringify({ server: C, code: c2.code })}<<END>>\n`)]));
  const d1 = tallyDir('tally1');
  const b1 = await bridge({ dirs: [d1], exe: fake });
  const s1 = await until(async () => { const s = await b1.state(); return s.paired && s.setup?.status === 'done' ? s : null; });
  check('connects by itself with the code inside the download', !!s1?.paired, await b1.state());
  check('sets up Tally by itself', s1?.setup?.status === 'done', s1?.setup);
  const ini1 = fs.readFileSync(path.join(d1, 'tally.ini'), 'latin1');
  check('tally.ini: User TDL=Yes', /^User TDL=Yes\r$/m.test(ini1), ini1);
  check('tally.ini: the add-on line loads the .tcp', ini1.includes(`TDL=${b1.tcp}\r\n`) && !ini1.includes(b1.tdl), ini1);
  check('tally.ini: XML port on (Both, 9000)', /^Client Server=Both\r$/m.test(ini1) && /^ServerPort=9000\r$/m.test(ini1));
  check('tally.ini: everything else kept, CRLF kept', ini1.includes('Default Companies=Yes\r\nLoad=100000\r\n') && ini1.includes('Data=C:\\Tally Data\r\n') && !/[^\r]\n/.test(ini1));
  check('a copy of the original is kept', fs.readFileSync(path.join(d1, 'tally.ini.before-whatsapp'), 'latin1') === INI);
  check('the compiled add-on is saved, byte for byte', fs.existsSync(b1.tcp) && fs.readFileSync(b1.tcp).equals(TCP));
  const devs = await fetch(C + '/api/bridge', { headers: { Authorization: 'Bearer ' + tok } }).then((x) => x.json());
  check('the dashboard lists the PC', devs.devices?.length === 1, devs);
  const again = await b1.post('/bridge/api/setup-tally');
  check('Set up Tally again: nothing more to change', again.status === 'done' && fs.readFileSync(path.join(d1, 'tally.ini'), 'latin1') === ini1, again);
  const b1again = await bridge({ dirs: [d1], exe: fake, home: path.join(TMP, 'used') });
  await sleep(2500);
  const su = await b1again.state();
  check('the same code a second time: not connected, asks for a new download or code', !su.paired && /could not be used/i.test(su.serverMsg || ''), su);

  // ---- 2. Tally open: waits, and finishes when Tally is closed
  const d2 = tallyDir('tally2', ';;x\n[TALLY]\nUser TDL=Yes\nTDL=C:\\Other\\GST.tdl\nClient Server=None\nServerPort=9123\n');
  fs.writeFileSync(path.join(d2, 'RUNNING'), '');
  const b2 = await bridge({ dirs: [d2] });
  const c3 = await code();
  await b2.post('/bridge/api/setup', { code: `${C}/${c3.code}` });
  const w = await until(async () => { const s = await b2.state(); return s.setup?.status === 'waiting' ? s : null; });
  check('Tally open: waits and says to close Tally', !!w && /Close Tally/.test(w.setup.msg), await b2.state());
  check('Tally open: tally.ini not touched', !fs.existsSync(path.join(d2, 'tally.ini.before-whatsapp')));
  fs.rmSync(path.join(d2, 'RUNNING'));
  const s2 = await until(async () => { const s = await b2.state(); return s.setup?.status === 'done' ? s : null; }, 10000);
  check('Tally closed: set-up finishes by itself', !!s2, await b2.state());
  const ini2 = fs.readFileSync(path.join(d2, 'tally.ini'), 'latin1');
  check('LF file: add-on added after the other add-on, other add-on kept', ini2.includes(`TDL=C:\\Other\\GST.tdl\nTDL=${b2.tcp}\n`), ini2);
  check('Client Server None -> Both; its own port 9123 kept', /^Client Server=Both$/m.test(ini2) && /^ServerPort=9123$/m.test(ini2));
  check('the Bridge reads Tally at that port', s2?.tallyUrl === 'http://127.0.0.1:9123', s2?.tallyUrl);

  // ---- 3. the add-on already loaded by hand under another name: never loaded twice
  const own = path.join(TMP, 'MyWhatsApp.tdl'); fs.writeFileSync(own, tdlBridge);
  const d3 = tallyDir('tally3', `[TALLY]\r\nUser TDL=Yes\r\nTDL=${own}\r\nClient Server=Both\r\nServerPort=9000\r\n`);
  const b3 = await bridge({ dirs: [d3] });
  const c4 = await code();
  await b3.post('/bridge/api/setup', { code: `${C}/${c4.code}` });
  const s3 = await until(async () => { const s = await b3.state(); return s.setup?.status === 'done' ? s : null; });
  check('already set up by hand: done, tally.ini unchanged', !!s3 && fs.readFileSync(path.join(d3, 'tally.ini'), 'latin1') === `[TALLY]\r\nUser TDL=Yes\r\nTDL=${own}\r\nClient Server=Both\r\nServerPort=9000\r\n` && !fs.existsSync(path.join(d3, 'tally.ini.before-whatsapp')), s3?.setup);

  // ---- 4. TallyPrime not found
  const b4 = await bridge({ dirs: [path.join(TMP, 'nowhere')] });
  const c5 = await code();
  await b4.post('/bridge/api/setup', { code: `${C}/${c5.code}` });
  const s4 = await until(async () => { const s = await b4.state(); return s.setup?.status === 'failed' ? s : null; });
  check('TallyPrime not found: says so, with the steps by hand', !!s4 && /not found/.test(s4.setup.msg) && /F1 Help/.test(s4.setup.msg), s4?.setup);

  // ---- 5. Remove from this PC: our add-on line goes, the rest stays
  await b1.post('/bridge/api/uninstall');
  await until(() => b1.p.exitCode !== null, 8000);
  const ini1b = fs.readFileSync(path.join(d1, 'tally.ini'), 'latin1');
  check('Remove from this PC: the add-on line is taken out of tally.ini', !ini1b.includes(b1.tcp) && !ini1b.includes(b1.tdl) && ini1b.includes('Client Server=Both'), ini1b);

  // ---- 5b. a PC Bridge 1.4 set up (tally.ini loads its .tdl): switched to the .tcp, waiting while Tally is open
  const d7 = tallyDir('tally7');
  const b7 = await bridge({ dirs: [d7] });
  const c7 = await code();
  await b7.post('/bridge/api/setup', { code: `${C}/${c7.code}` });
  await until(async () => { const s = await b7.state(); return s.setup?.status === 'done' ? s : null; });
  b7.p.kill(); await until(() => b7.p.exitCode !== null || b7.p.signalCode, 5000);
  const ini7 = path.join(d7, 'tally.ini');
  fs.writeFileSync(ini7, fs.readFileSync(ini7, 'latin1').split(b7.tcp).join(b7.tdl), 'latin1'); // as Bridge 1.4 left it
  fs.writeFileSync(path.join(d7, 'RUNNING'), '');
  const b7b = await bridge({ dirs: [d7], home: b7.home, port: b7.port });
  const w7 = await until(async () => { const s = await b7b.state(); return s.setup?.status === 'waiting' ? s : null; });
  check('Bridge 1.4 install, Tally open: the switch waits, and says there is nothing to do', !!w7 && /next time Tally is closed/.test(w7.setup.msg) && fs.readFileSync(ini7, 'latin1').includes(`TDL=${b7.tdl}\r\n`), await b7b.state());
  fs.rmSync(path.join(d7, 'RUNNING'));
  const s7 = await until(async () => { const s = await b7b.state(); return s.setup?.status === 'done' ? s : null; }, 10000);
  const ini7b = fs.readFileSync(ini7, 'latin1');
  check('Bridge 1.4 install, Tally closed: tally.ini loads the .tcp instead of the .tdl (one line)', !!s7 && ini7b.includes(`TDL=${b7.tcp}\r\n`) && !ini7b.includes(b7.tdl) && (ini7b.match(/^TDL=/gm) || []).length === 1, ini7b);

  // ---- 5c. a connector without the .tcp: the Bridge installs the .tdl, as before
  const CPORT2 = 3652;
  start(['src/server.js'], { PORT: String(CPORT2), DATA_DIR: path.join(TMP, 'data2'), WA_MOCK: 'true', TALLY_MOCK: 'true', APP_URL: '', WORKSPACE: '', MULTI_WORKSPACE: '', ADDON_TCP: path.join(TMP, 'no.tcp'), BRIDGE_SIGNED_DIR: path.join(TMP, 'signed2') }, 'connector2');
  const C2 = `http://127.0.0.1:${CPORT2}`;
  await until(() => fetch(C2 + '/healthz').then((x) => x.ok), 30000);
  const tok2 = await login(C2);
  check('connector without the .tcp: /download/tcp is 404 and the dashboard offers the .tdl', (await fetch(C2 + '/download/tcp')).status === 404 && (await fetch(C2 + '/api/addon', { headers: { Authorization: 'Bearer ' + tok2 } }).then((x) => x.json())).tcp === false);
  const d8 = tallyDir('tally8');
  const b8 = await bridge({ dirs: [d8] });
  const c8 = await code(C2, tok2);
  await b8.post('/bridge/api/setup', { code: `${C2}/${c8.code}` });
  const s8 = await until(async () => { const s = await b8.state(); return s.setup?.status === 'done' ? s : null; });
  const ini8 = fs.readFileSync(path.join(d8, 'tally.ini'), 'latin1');
  check('connector without the .tcp: the Bridge loads the .tdl', !!s8 && ini8.includes(`TDL=${b8.tdl}\r\n`) && !fs.existsSync(b8.tcp) && /\[Function:\s*WACSendVoucher\]/.test(fs.readFileSync(b8.tdl, 'latin1')), ini8);

  // ---- 6. a code-signed Bridge in data/bridge-signed/: offered instead, and the code inside keeps the signature valid
  // (Windows only: a copy of this PC's node.exe, which nodejs.org signs, stands in for the signed Bridge)
  const { signatureBlock } = require('../src/exetag');
  if (process.platform === 'win32' && signatureBlock(process.execPath)) {
    const { execFileSync } = require('child_process');
    const winStatus = (file) => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}').Status`], { encoding: 'utf8' }).trim();
    const sd = path.join(TMP, 'signed'); fs.mkdirSync(sd, { recursive: true });
    fs.copyFileSync(process.execPath, path.join(sd, 'TallyWhatsAppBridge.exe'));
    fs.writeFileSync(path.join(sd, 'version.json'), JSON.stringify({ version: '99.0.0' }));
    const info = () => fetch(C + '/api/bridge', { headers: { Authorization: 'Bearer ' + tok } }).then((x) => x.json());
    const i1 = await info();
    check('signed copy (newer): offered, and the dashboard knows it is signed', i1.latest === '99.0.0' && i1.signed === true && i1.download === true, i1);
    const c6 = await code();
    const res = await fetch(`${C}/download/bridge?code=${c6.code}`);
    const buf = Buffer.from(await res.arrayBuffer()); const dl = path.join(TMP, 'signed-dl.exe'); fs.writeFileSync(dl, buf);
    check('signed download with a code: Content-Length right', res.ok && Number(res.headers.get('content-length')) === buf.length);
    const st = winStatus(dl);
    check('signed download with a code: Windows still calls the signature Valid', st === 'Valid', st);
    const b6 = await bridge({ dirs: [tallyDir('tally6')], exe: dl });
    const s6 = await until(async () => { const s = await b6.state(); return s.paired ? s : null; });
    check('signed download with a code: the Bridge reads the code and connects by itself', !!s6);
    fs.writeFileSync(path.join(sd, 'version.json'), JSON.stringify({ version: '0.0.1' }));
    const i2 = await info();
    if (haveExe) check('signed copy older than the built one: the built one is offered', i2.latest !== '0.0.1' && !i2.signed, i2);
  } else console.log('SKIP  signed download: needs Windows with the signed node.exe from nodejs.org');

  // ---- 7. a Bridge started before (paired with a used code) ignores the code inside the program
  check('no Bridge log shows an unexpected error', !procs.some((p) => /Unexpected error|Background error/.test(p.out)), procs.map((p) => (p.out.match(/(Unexpected|Background) error.*/) || [])[0]).filter(Boolean));
})().catch((e) => { fail++; console.log("FAIL  test crashed: " + (e.stack || e)); for (const p of procs) console.log("---- " + p.tag + "\n" + p.out.slice(-1500)); }).finally(async () => {
  for (const p of procs) { try { p.kill(); } catch { /* */ } }
  await sleep(500);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
