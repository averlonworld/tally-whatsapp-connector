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

/** Once a day: drop what only grows and is not needed any more (never chats, messages or settings).
 *  Tally PDF copies older than 30 days, finished send jobs older than 90 days, read notifications older than
 *  90 days, used or expired password-reset links. */
let tidiedDay = '';
function tidy() {
  if (tidiedDay === day()) return; tidiedDay = day();
  const out = { files: 0, jobs: 0, notifications: 0, resets: 0 };
  try {
    const dir = path.join(config.dataDir, 'tally-pdf');
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      try { const st = fs.statSync(p); if (st.isFile() && Date.now() - st.mtimeMs > 30 * 86400000) { fs.rmSync(p, { force: true }); out.files++; } } catch { /* */ }
    }
    out.jobs = db.prepare("DELETE FROM jobs WHERE status IN ('sent','failed') AND updated_at < datetime('now','-90 days')").run().changes;
    out.notifications = db.prepare("DELETE FROM notifications WHERE read=1 AND created_at < datetime('now','-90 days')").run().changes;
    out.resets = db.prepare("DELETE FROM password_resets WHERE used_at IS NOT NULL OR expires_at < datetime('now','-1 day')").run().changes;
    if (out.files + out.jobs + out.notifications + out.resets) console.log(`[tidy] removed ${out.files} old Tally PDF(s), ${out.jobs} old send job(s), ${out.notifications} old notification(s), ${out.resets} reset link(s)`);
  } catch (e) { console.error('[tidy]', e.message); }
  return out;
}

function start() {
  const tick = () => { tidy(); return run().catch(() => { /* logged; tried again next hour */ }); };
  setTimeout(tick, 60000); // shortly after start
  setInterval(tick, 3600000).unref(); // checks every hour, copies once a day
}

module.exports = { run, start, tidy, status, DIR };
