/**
 * The Bridge download that connects by itself carries its connection code at the very end of the .exe.
 *
 * Unsigned program: the code is simply added after it (Windows ignores what follows a program).
 * Code-signed program: its signature covers everything except its own signature block, which sits at the end of
 * the file. Adding bytes after that block would break the signature ("not valid"), so the code goes INSIDE the
 * block instead, after the signature itself, and the block's two size fields grow to match. The signed part of
 * the program is not touched and Windows still shows it as signed (the same way large installers carry their
 * download settings). The Bridge reads the code the same way in both cases: from the last bytes of its file.
 */
const fs = require('fs');

/** Where the signature block is, if the program has one at the end of the file: { dirAt, certAt, size } */
function signatureBlock(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const fileSize = fs.fstatSync(fd).size;
    const h = Buffer.alloc(1024);
    fs.readSync(fd, h, 0, h.length, 0);
    if (h.toString('latin1', 0, 2) !== 'MZ') return null;
    const pe = h.readUInt32LE(0x3c);
    if (pe + 24 + 160 > h.length || h.toString('latin1', pe, pe + 4) !== 'PE\0\0') return null;
    const opt = pe + 24;
    const magic = h.readUInt16LE(opt);
    const dirs = opt + (magic === 0x20b ? 112 : magic === 0x10b ? 96 : -1);
    if (dirs < opt) return null;
    const dirAt = dirs + 4 * 8; // data directory 4: the signature (attribute certificate table); a FILE offset
    const certAt = h.readUInt32LE(dirAt); const size = h.readUInt32LE(dirAt + 4);
    if (!certAt || !size || certAt + size !== fileSize) return null; // not signed, or something follows it
    const w = Buffer.alloc(8); fs.readSync(fd, w, 0, 8, certAt);
    if (w.readUInt32LE(0) !== size) return null; // one signature entry, filling the block
    return { dirAt, certAt, size };
  } finally { fs.closeSync(fd); }
}

/**
 * A leftover signature entry that no longer fits the program: node.exe comes signed by nodejs.org, and putting the
 * Bridge inside it (postject) leaves that signature behind, no longer at the end of the file and no longer valid.
 * Windows then calls the program unsigned, and its signing tool refuses it ("not a valid Win32 application").
 * Clears the entry (the old bytes stay, unused), so the program can be signed. Returns true when it cleared one.
 */
function clearStaleSignature(file) {
  const h = Buffer.alloc(1024);
  const fd = fs.openSync(file, 'r+');
  try {
    fs.readSync(fd, h, 0, h.length, 0);
    if (h.toString('latin1', 0, 2) !== 'MZ') return false;
    const pe = h.readUInt32LE(0x3c);
    if (pe + 24 + 160 > h.length || h.toString('latin1', pe, pe + 4) !== 'PE\0\0') return false;
    const opt = pe + 24; const magic = h.readUInt16LE(opt);
    if (magic !== 0x20b && magic !== 0x10b) return false;
    const dirAt = opt + (magic === 0x20b ? 112 : 96) + 4 * 8;
    if (!h.readUInt32LE(dirAt) && !h.readUInt32LE(dirAt + 4)) return false; // no entry
    if (signatureBlock(file)) return false; // a proper signature at the end: leave it
    fs.writeSync(fd, Buffer.alloc(8), 0, 8, dirAt);
    return true;
  } finally { fs.closeSync(fd); }
}

/**
 * The download with `tail` (the code) in it, as parts to send in order: { start, end } are byte ranges of the
 * file (end inclusive), Buffers are sent as they are. Also returns the total length.
 */
function withTail(file, tail) {
  const fileSize = fs.statSync(file).size;
  const sig = signatureBlock(file);
  if (!sig) return { parts: [{ start: 0, end: fileSize - 1 }, tail], length: fileSize + tail.length, signed: false };
  // the block's size stays a multiple of 8; pad with spaces BEFORE the code, so the code is still the very end
  const pad = (8 - (tail.length % 8)) % 8;
  const add = Buffer.concat([Buffer.alloc(pad, 0x20), tail]);
  const newSize = sig.size + add.length;
  const n = Buffer.alloc(4); n.writeUInt32LE(newSize, 0);
  return {
    parts: [
      { start: 0, end: sig.dirAt + 3 }, n, // data directory: address (unchanged) ... size (new)
      { start: sig.dirAt + 8, end: sig.certAt - 1 },
      n, // the signature entry's own length (new)
      { start: sig.certAt + 4, end: fileSize - 1 },
      add,
    ],
    length: fileSize + add.length,
    signed: true,
  };
}

/** Streams the parts to `out` (an HTTP response or a file stream), then ends it */
function send(file, parts, out) {
  let i = 0;
  const next = () => {
    if (i >= parts.length) return out.end();
    const p = parts[i++];
    if (Buffer.isBuffer(p)) { out.write(p) ? next() : out.once('drain', next); return; }
    if (p.end < p.start) return next();
    const s = fs.createReadStream(file, { start: p.start, end: p.end });
    s.on('error', () => (out.destroy ? out.destroy() : out.end()));
    s.on('end', next);
    s.pipe(out, { end: false });
  };
  next();
}

module.exports = { signatureBlock, clearStaleSignature, withTail, send };
