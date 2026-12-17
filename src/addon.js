/**
 * The Tally add-on as Tally Developer compiled it (tdl/WhatsAppConnector.tcp). Clients get this file instead of the
 * .tdl source: the dashboard's "Download & install add-on" and Bridge 1.5+. Bridges up to 1.4 still fetch the .tdl
 * (/download/tdl?bridge=1), which stays for them.
 *
 * Compile it again in TallyPrime Developer after every change to tdl/WhatsAppConnector.tdl (INSTALL.md).
 */
const fs = require('fs');
const path = require('path');

const FILE = process.env.ADDON_TCP || path.join(__dirname, '..', 'tdl', 'WhatsAppConnector.tcp');
const NAME = 'WhatsAppConnector.tcp';
// every compiled Tally file starts with these bytes (like PNG's: \x89 S D B \r \n \x1a \n)
const MAGIC = Buffer.from([0x89, 0x53, 0x44, 0x42]);
const looksCompiled = (b) => Buffer.isBuffer(b) && b.length > 1024 && b.subarray(0, MAGIC.length).equals(MAGIC);

let cache = { mtime: 0, buf: null };
/** the compiled add-on, or null when this connector has none (or the file is not a compiled Tally file) */
function tcp() {
  try {
    const st = fs.statSync(FILE);
    if (st.mtimeMs !== cache.mtime) {
      const b = fs.readFileSync(FILE);
      cache = { mtime: st.mtimeMs, buf: looksCompiled(b) ? b : null };
      if (!cache.buf) console.warn(`[addon] ${FILE} is not a compiled Tally add-on: the .tdl is offered instead`);
    }
    return cache.buf;
  } catch { return null; }
}

module.exports = { tcp, looksCompiled, NAME, MAGIC };
