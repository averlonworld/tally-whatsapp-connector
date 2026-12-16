/**
 * Builds the Tally WhatsApp Bridge into one Windows program: bridge-dist/TallyWhatsAppBridge.exe
 * (a Node.js "single executable application": Windows node.exe with bridge/bridge.js inside; no Node.js to install).
 *
 *   npm run build:bridge                          on Windows: uses this Node's own node.exe
 *   node scripts/build-bridge.js --node node.exe  anywhere: a Windows node.exe of the SAME version as this Node
 *                                                 (the Docker image downloads it from nodejs.org, see Dockerfile)
 *
 * The program is switched to a windowless (GUI) app: double-clicking it opens its page in the browser, and it
 * keeps running in the background without a console window.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : ''; };
const root = path.join(__dirname, '..');
const nodeExe = arg('--node') || (process.platform === 'win32' ? process.execPath : '');
const out = path.resolve(arg('--out') || path.join(root, 'bridge-dist', 'TallyWhatsAppBridge.exe'));
if (!nodeExe || !fs.existsSync(nodeExe)) {
  console.error('Give a Windows node.exe of the same version as this Node: node scripts/build-bridge.js --node <node.exe>');
  process.exit(1);
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twc-bridge-'));
  const blob = path.join(tmp, 'bridge.blob');
  const seaCfg = path.join(tmp, 'sea-config.json');
  fs.writeFileSync(seaCfg, JSON.stringify({
    main: path.join(root, 'bridge', 'bridge.js'), output: blob,
    // no code cache / snapshot: the blob then works in a node.exe built for another platform (Docker builds on Linux)
    disableExperimentalSEAWarning: true, useCodeCache: false, useSnapshot: false,
  }));
  execFileSync(process.execPath, ['--experimental-sea-config', seaCfg], { stdio: 'inherit' });

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(nodeExe, out);
  const { inject } = require('postject');
  await inject(out, 'NODE_SEA_BLOB', fs.readFileSync(blob), { sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', overwrite: true });

  // PE header: Subsystem 3 (console) -> 2 (Windows GUI), so no console window opens
  const fd = fs.openSync(out, 'r+');
  try {
    const b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0x3c);
    const pe = b.readUInt32LE(0);
    const sig = Buffer.alloc(4); fs.readSync(fd, sig, 0, 4, pe);
    if (sig.toString('latin1') !== 'PE\0\0') throw new Error('Not a Windows program: ' + nodeExe);
    const subsystemAt = pe + 24 + 68; // optional header starts after the 4-byte signature and 20-byte file header
    const s = Buffer.alloc(2); s.writeUInt16LE(2, 0);
    fs.writeSync(fd, s, 0, 2, subsystemAt);
  } finally { fs.closeSync(fd); }
  // node.exe's own nodejs.org signature no longer fits the program: clear it, so the Bridge can be signed (sign-bridge.js)
  require('../src/exetag').clearStaleSignature(out);
  fs.rmSync(tmp, { recursive: true, force: true });
  const version = (fs.readFileSync(path.join(root, 'bridge', 'bridge.js'), 'utf8').match(/const VERSION = '([\d.]+)'/) || [])[1] || '';
  fs.writeFileSync(path.join(path.dirname(out), 'version.json'), JSON.stringify({ version })); // the connector tells Bridges about updates
  console.log(`Built ${out} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
}
main().catch((e) => { console.error('Build failed:', e.message); process.exit(1); });
