/**
 * Which WhatsApp library the connector uses. Default: Baileys 6.7 (@whiskeysockets/baileys, the "legacy" line).
 * WA_BAILEYS=7 in .env: Baileys 7 (installed as "baileys7"), the maintained line, with WhatsApp's newer addressing
 * of hidden numbers. Both read the same saved sessions (data/wa-auth...), so switching needs no new QR scan.
 */
const V7 = String(process.env.WA_BAILEYS || '').trim() === '7';
let lib = null;

function load() {
  if (lib) return lib;
  lib = require(V7 ? 'baileys7' : '@whiskeysockets/baileys');
  let version = '';
  try { version = require(`${V7 ? 'baileys7' : '@whiskeysockets/baileys'}/package.json`).version; } catch { /* exports may hide it */ }
  console.log(`  WhatsApp library: Baileys ${version || (V7 ? '7' : '6.7')}${V7 ? ' (WA_BAILEYS=7)' : ''}`);
  return lib;
}

module.exports = { load, v7: V7 };
