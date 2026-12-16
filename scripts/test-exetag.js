/**
 * The connection code inside the Bridge download, for unsigned and code-signed programs (src/exetag.js).
 *
 *   node scripts/test-exetag.js
 *
 * On Windows it uses a copy of this PC's node.exe, which nodejs.org signs: Windows must still call the copy with the
 * code inside "Valid". Nothing is installed and no certificate is created.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { signatureBlock, clearStaleSignature, withTail, send } = require('../src/exetag');

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`PASS  ${name}`); } else { fail++; console.log(`FAIL  ${name}${detail !== undefined ? `  ->  ${JSON.stringify(detail).slice(0, 300)}` : ''}`); } };
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'twc-exetag-'));
const tail = (code) => Buffer.from(`\n<<TWB-PAIR>>${JSON.stringify({ server: 'https://example.test/w/demo', code })}<<END>>\n`, 'latin1');
// the Bridge's own reading (bridge/bridge.js embeddedCode): the last 4 KB of its file
const readCode = (file) => { const b = fs.readFileSync(file); const m = b.subarray(Math.max(0, b.length - 4096)).toString('latin1').match(/<<TWB-PAIR>>(\{[^<>]{1,1000}\})<<END>>\s*$/); return m ? JSON.parse(m[1]).code : null; };
const write = (file, out, dest) => new Promise((ok, no) => { const w = fs.createWriteStream(dest); w.on('finish', ok); w.on('error', no); send(file, out.parts, w); });
const winStatus = (file) => execFileSync('powershell', ['-NoProfile', '-Command', `(Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}').Status`], { encoding: 'utf8' }).trim();

(async () => {
  // ---- unsigned program: the code is simply added at the end
  const plain = path.join(TMP, 'plain.exe');
  fs.writeFileSync(plain, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(5000, 1)]));
  const o1 = withTail(plain, tail('ABCD-2345'));
  const d1 = path.join(TMP, 'plain-dl.exe'); await write(plain, o1, d1);
  check('unsigned: program, then the code', !o1.signed && fs.readFileSync(d1).equals(Buffer.concat([fs.readFileSync(plain), tail('ABCD-2345')])) && o1.length === fs.statSync(d1).size);
  check('unsigned: the Bridge finds the code', readCode(d1) === 'ABCD-2345');

  // ---- a signed program: the code goes inside its signature block
  const node = process.execPath;
  const sig = process.platform === 'win32' ? signatureBlock(node) : null;
  if (!sig) { console.log('SKIP  signed checks: needs Windows with the signed node.exe from nodejs.org'); return; }
  const signed = path.join(TMP, 'signed.exe'); fs.copyFileSync(node, signed);
  check('signed program found as signed', !!signatureBlock(signed));
  const before = winStatus(signed);
  check('Windows calls the original copy Valid', before === 'Valid', before);
  for (const code of ['ABCD-2345', 'WXYZ-6789', 'K7M4Q2XP']) { // different lengths of the 8-byte padding
    const t = tail(code);
    const o = withTail(signed, t);
    const d = path.join(TMP, `signed-${code}.exe`); await write(signed, o, d);
    const sz = fs.statSync(d).size; const now = signatureBlock(d);
    const st = winStatus(d);
    check(`signed + code ${code}: still Valid for Windows`, st === 'Valid', st);
    check(`signed + code ${code}: the Bridge finds the code`, readCode(d) === code);
    check(`signed + code ${code}: sizes add up (block multiple of 8, Content-Length right)`, o.signed && sz === o.length && now && now.size % 8 === 0 && now.size === sig.size + (sz - fs.statSync(signed).size));
    check(`signed + code ${code}: the signed part is unchanged`, fs.readFileSync(d).subarray(sig.certAt + 4, sig.certAt + sig.size).equals(fs.readFileSync(signed).subarray(sig.certAt + 4)));
  }
  // a built Bridge: node.exe's signature entry left behind with the program added after it (no longer at the end)
  const stale = path.join(TMP, 'stale.exe'); fs.writeFileSync(stale, Buffer.concat([fs.readFileSync(signed), Buffer.alloc(4096, 7)]));
  check('leftover signature entry: not taken for a signature', !signatureBlock(stale));
  check('leftover signature entry: cleared', clearStaleSignature(stale) && !clearStaleSignature(stale));
  check('cleared: the code is simply added at the end', withTail(stale, tail('ABCD-2345')).signed === false);
  check('a proper signature is never cleared', !clearStaleSignature(signed) && !!signatureBlock(signed));
  // what the old download did: the code after the block. Windows rejects it, so the check above means something
  const naive = path.join(TMP, 'naive.exe'); fs.writeFileSync(naive, Buffer.concat([fs.readFileSync(signed), tail('ABCD-2345')]));
  const ns = winStatus(naive);
  check('control: code simply added after a signed program is NOT Valid', ns !== 'Valid', ns);
})().catch((e) => { fail++; console.log('FAIL  test crashed: ' + (e.stack || e)); }).finally(() => {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* */ }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
});
