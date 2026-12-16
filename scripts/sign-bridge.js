/**
 * Code-signs the Tally WhatsApp Bridge, so Windows shows your company as its publisher instead of
 * "Unknown publisher" / "Windows protected your PC".
 *
 *   set BRIDGE_SIGN_CMD=<your signing command, with {file} where the .exe goes>
 *   npm run sign:bridge                      signs bridge-dist\TallyWhatsAppBridge.exe (build it first: npm run build:bridge)
 *   node scripts/sign-bridge.js <exe>        signs another copy
 *
 * Examples of BRIDGE_SIGN_CMD (the certificate stays on its USB token or in the signing service; nothing secret is
 * stored here):
 *   signtool sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /a "{file}"        certificate on a USB token
 *   signtool sign /fd sha256 /tr http://timestamp.digicert.com /td sha256 /sha1 <thumbprint> "{file}"
 *   CodeSignTool sign -username=... -credential_id=... -input_file_path="{file}" -override    cloud signing (SSL.com)
 *
 * It then checks the signature and copies the signed program and its version.json to bridge-signed\, ready for the
 * server: put both files in the server's data/bridge-signed/ folder (INSTALL.md, "Code-signing the Bridge"). The
 * server then offers that copy, and still adds the connection code to each download without breaking the signature.
 */
const fs = require('fs');
const path = require('path');
const { execSync, execFileSync } = require('child_process');
const { signatureBlock, clearStaleSignature } = require('../src/exetag');

const root = path.join(__dirname, '..');
const exe = path.resolve(process.argv[2] || path.join(root, 'bridge-dist', 'TallyWhatsAppBridge.exe'));
const cmd = process.env.BRIDGE_SIGN_CMD || '';

function fail(msg) { console.error(msg); process.exit(1); }

function signBridge(file = exe) {
  if (!fs.existsSync(file)) fail(`Not found: ${file}\nBuild it first: npm run build:bridge`);
  if (!cmd.includes('{file}')) fail('Set BRIDGE_SIGN_CMD to your signing command, with {file} where the program goes (see the top of scripts/sign-bridge.js).');
  if (signatureBlock(file)) fail(`${file} is already signed. Build it again (npm run build:bridge), then sign it once.`);
  if (clearStaleSignature(file)) console.log('Cleared the leftover node.exe signature entry (it no longer fit the program).');
  console.log('Signing', file);
  execSync(cmd.split('{file}').join(file), { stdio: 'inherit' });

  if (!signatureBlock(file)) fail('The signing command finished, but the program has no signature at its end. Check the command.');
  if (process.platform === 'win32') {
    const ps = `$s = Get-AuthenticodeSignature -LiteralPath '${file.replace(/'/g, "''")}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`;
    const [status, subject] = execFileSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim().split('|');
    console.log(`Windows says: ${status}${subject ? ` (${subject})` : ''}`);
    if (status !== 'Valid') fail('Windows does not accept this signature (it must say Valid). Check the certificate and the timestamp server.');
  }

  const out = path.join(root, 'bridge-signed');
  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(file, path.join(out, 'TallyWhatsAppBridge.exe'));
  const ver = path.join(path.dirname(file), 'version.json');
  if (fs.existsSync(ver)) fs.copyFileSync(ver, path.join(out, 'version.json'));
  else fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({ version: (fs.readFileSync(path.join(root, 'bridge', 'bridge.js'), 'utf8').match(/const VERSION = '([\d.]+)'/) || [])[1] || '' }));
  console.log(`Signed. Copy both files in ${out} to the server's data/bridge-signed/ folder.`);
}

if (require.main === module) signBridge();
module.exports = { signBridge };
