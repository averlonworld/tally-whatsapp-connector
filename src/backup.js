/**
 * Daily database backup: a consistent copy of data/connector.db (chats, contacts, settings, users, jobs) in
 * data/backups/connector-YYYY-MM-DD.db, made while the connector runs (SQLite online backup). The last
 * BACKUP_DAYS copies are kept (default 7; 0 switches backups off).
 *
 * The copies sit in the same data folder (Docker volume): they protect against mistakes and a damaged database.
 * Against losing the server or its disk, also copy the data folder / volume to another place (see INSTALL.md).
 */
const fs = require('fs');
const path = require('path');
const config = require('./config');
const db = require('./db');

const DIR = path.join(config.dataDir, 'backups');
const KEEP = Math.max(0, Number(process.env.BACKUP_DAYS ?? 7) || 0);
const day = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const status = { last: null, file: '', error: '' };

/** Make today's copy (once a day) and drop copies older than the last KEEP */
async function run({ force = false } = {}) {
  if (!KEEP) return { skipped: 'Backups are off (BACKUP_DAYS=0)' };
  fs.mkdirSync(DIR, { recursive: true });
  const file = path.join(DIR, `connector-${day()}.db`);
  if (!force && fs.existsSync(file)) return { skipped: 'Already made today', file };
  const tmp = file + '.part';
  try {
    await db.backup(tmp);
    fs.renameSync(tmp, file);
    Object.assign(status, { last: new Date().toISOString(), file, error: '' });
    console.log(`[backup] database copied to ${file}`);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* */ }
    Object.assign(status, { error: e.message });
    console.error('[backup] failed:', e.message);
    throw e;
  }
  const old = fs.readdirSync(DIR).filter((f) => /^connector-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) { try { fs.rmSync(path.join(DIR, f), { force: true }); } catch { /* */ } }
  return { file, removed: old.length };
}

function start() {
  const tick = () => run().catch(() => { /* logged; tried again next hour */ });
  setTimeout(tick, 60000); // shortly after start
  setInterval(tick, 3600000).unref(); // checks every hour, copies once a day
}

module.exports = { run, start, status, DIR };
