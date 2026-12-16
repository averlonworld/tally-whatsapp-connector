/**
 * Portal -> workspace sign-in hand-off (gateway.js). The portal has checked the Licentic password; it seals the
 * Licentic session for one workspace with that workspace's own secret (AES-256-GCM: unreadable and tamper-proof),
 * valid for 2 minutes and one use. The browser carries it in the address fragment (#handoff=...), which is never
 * sent to a server or written to a log; the workspace opens it and signs the person in.
 */
const crypto = require('crypto');

const keyOf = (secret) => crypto.createHash('sha256').update(String(secret)).digest();
const TTL_MS = 2 * 60 * 1000;

/** { email, name, lt, lr, ws } -> token */
function seal(secret, data) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(JSON.stringify({ ...data, exp: Date.now() + TTL_MS, n: crypto.randomBytes(12).toString('base64url') }), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url');
}

const used = new Map(); // nonce -> expiry: each token works once
/** token -> data, or throws */
function open(secret, token) {
  let d;
  try {
    const b = Buffer.from(String(token || ''), 'base64url');
    const dc = crypto.createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0, 12));
    dc.setAuthTag(b.subarray(12, 28));
    d = JSON.parse(Buffer.concat([dc.update(b.subarray(28)), dc.final()]).toString('utf8'));
  } catch { throw Object.assign(new Error('This sign-in link is not valid. Open the portal and choose your workspace again.'), { status: 401 }); }
  if (!(d.exp > Date.now())) throw Object.assign(new Error('This sign-in link has expired. Open the portal and choose your workspace again.'), { status: 401 });
  for (const [n, exp] of used) if (exp < Date.now()) used.delete(n);
  if (used.has(d.n)) throw Object.assign(new Error('This sign-in link was already used. Open the portal and choose your workspace again.'), { status: 401 });
  used.set(d.n, d.exp);
  return d;
}

module.exports = { seal, open };
