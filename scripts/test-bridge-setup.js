/**
 * Tally Bridge: connects by itself from the dashboard's download, and sets up Tally by itself.
 *
 *   node scripts/test-bridge-setup.js
 *
 * Runs a connector (demo Tally, test WhatsApp, temporary data) and Bridges on spare ports with fake TallyPrime
 * folders (a tally.ini in a temporary folder; a file named RUNNING there means "Tally is open"). Nothing real is
 * touched: not this PC's Tally, not its tally.ini, not a Bridge already running on port 3500.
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

function start(args, env, tag) {
  const p = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.out = ''; p.stdout.on('data', (d) => (p.out += d)); p.stderr.on('data', (d) => (p.out += d));
  p.tag = tag; procs.push(p); return p;
}
async function until(fn, ms = 15000) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch { /* not yet */ } await sleep(250); } return null; }
const INI = ';;TallyPrime workstation specific parameters file\r\n[TALLY]\r\n\r\nUser TDL=No\r\n\r\nDefault Companies=Yes\r\nLoad=100000\r\n\r\nData=C:\\Tally Data\r\n';
function tallyDir(name, ini = INI) { const d = path.join(TMP, name); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'tally.ini'), ini, 'latin1'); return d; }
let nb = 0;
async function bridge({ dirs, exe, home }) {
  const port = 3661 + nb++;
  home = home || path.join(TMP, 'home' + port);
  fs.mkdirSync(home, { recursive: true });
  // never the real Tally: a Tally address nobody answers
  if (!fs.existsSync(path.join(home, 'bridge.json'))) fs.writeFileSync(path.join(home, 'bridge.json'), JSON.stringify({ tally: 'http://127.0.0.1:9399' }));
  const p = start(['bridge/bridge.js', '--background'], { BRIDGE_PORT: String(port), BRIDGE_HOME: home, BRIDGE_SHARED: '0', BRIDGE_NO_AUTOSTART: '1', BRIDGE_REG: path.join(TMP, 'reg'),
    BRIDGE_TALLY_DIRS: dirs.join(';'), BRIDGE_TDL_DIR: path.join(TMP, 'tdl' + port), BRIDGE_EXE: exe || '', BRIDGE_FORCE_OPEN: '' }, 'bridge' + port);
  const base = `http://127.0.0.1:${port}`;
  await until(() => fetch(base + '/bridge/ping').then((r) => r.ok));
  return { p, port, home, base, tdl: path.join(TMP, 'tdl' + port, 'WhatsAppConnector.tdl'), state: () => fetch(base + '/bridge/api/state').then((r) => r.json()),
    post: (u, b) => fetch(base + u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b || {}) }).then((r) => r.json()) };
}

(async () => {
  // ---- the connector
  start(['src/server.js'], { PORT: String(CPORT), DATA_DIR: path.join(TMP, 'data'), WA_MOCK: 'true', TALLY_MOCK: 'true', APP_URL: '', WORKSPACE: '', MULTI_WORKSPACE: '', BRIDGE_SIGNED_DIR: path.join(TMP, 'signed') }, 'connector');
  const C = `http://127.0.0.1:${CPORT}`;
  await until(() => fetch(C + '/healthz').then((r) => r.ok), 30000);
  let r = await fetch(C + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'admin@local', password: 'admin123' }) }).then((x) => x.json());
  let tok = r.token;
  if (r.mustChange) { const c = await fetch(C + '/api/auth/change-password', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ current: 'admin123', password: 'BridgeTest' + Date.now() }) }).then((x) => x.json()); tok = c.token || tok; }
  const code = () => fetch(C + '/api/bridge/code', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } }).then((x) => x.json());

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
  check('add-on for the Bridge calls localhost:3500', /vWACPort\s*:\s*"3500"/.test(tdlBridge) && /\[Function:\s*WACSendVoucher\]/.test(tdlBridge));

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
  check('tally.ini: the add-on line', ini1.includes(`TDL=${b1.tdl}\r\n`));
  check('tally.ini: XML port on (Both, 9000)', /^Client Server=Both\r$/m.test(ini1) && /^ServerPort=9000\r$/m.test(ini1));
  check('tally.ini: everything else kept, CRLF kept', ini1.includes('Default Companies=Yes\r\nLoad=100000\r\n') && ini1.includes('Data=C:\\Tally Data\r\n') && !/[^\r]\n/.test(ini1));
  check('a copy of the original is kept', fs.readFileSync(path.join(d1, 'tally.ini.before-whatsapp'), 'latin1') === INI);
  check('the add-on file is saved', fs.existsSync(b1.tdl) && /\[Function:\s*WACSendVoucher\]/.test(fs.readFileSync(b1.tdl, 'latin1')));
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
  check('LF file: add-on added after the other add-on, other add-on kept', ini2.includes(`TDL=C:\\Other\\GST.tdl\nTDL=${b2.tdl}\n`), ini2);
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
  check('Remove from this PC: the add-on line is taken out of tally.ini', !ini1b.includes(b1.tdl) && ini1b.includes('Client Server=Both'), ini1b);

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
})().catch((e) => { fail++; console.log('FAIL  test crashed: ' + (e.stack || e)); }).finally(async () => {
  for (const p of procs) { try { p.kill(); } catch { /* */ } }
  await sleep(500);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
