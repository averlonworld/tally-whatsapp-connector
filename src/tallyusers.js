/**
 * Tally users and the WhatsApp numbers each of them may send from.
 *
 * The Tally add-on sends the name of the user logged in to Tally ($$CmpUserName) with every call, so each Tally user
 * shows up here the first time they use WhatsApp from Tally (the admin can also add a name before that).
 * When the admin turns the rule on (Settings > Tally users), everything sent from Tally goes out only from the
 * numbers given to the logged-in Tally user: Tally's "Send from WhatsApp number" lists only those, and a user
 * without a number cannot send. Tally without user logins (no security) sends no name: the rule does not apply there.
 */
const db = require('./db');
const accounts = require('./accounts');

db.exec(`
CREATE TABLE IF NOT EXISTS tally_users (
  name TEXT PRIMARY KEY COLLATE NOCASE, companies TEXT NOT NULL DEFAULT '',
  first_seen TEXT DEFAULT CURRENT_TIMESTAMP, last_seen TEXT
);
CREATE TABLE IF NOT EXISTS tally_user_numbers (
  tally_user TEXT NOT NULL COLLATE NOCASE, account_id INTEGER NOT NULL,
  PRIMARY KEY (tally_user, account_id)
);
`);

const clean = (s) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
const enabled = () => require('./companies').cfg().tallyUserRule === 'on';

/** The add-on reported this Tally user (in company co) */
const lastSeen = new Map();
function seen(name, co) {
  name = clean(name); if (!name) return;
  if (Date.now() - (lastSeen.get(name.toLowerCase() + '|' + co) || 0) < 60000) return; // at most once a minute
  lastSeen.set(name.toLowerCase() + '|' + co, Date.now());
  const row = db.prepare('SELECT companies FROM tally_users WHERE name=?').get(name);
  const list = new Set(String(row?.companies || '').split('\n').filter(Boolean)); if (co) list.add(String(co).slice(0, 120));
  db.prepare(`INSERT INTO tally_users (name, companies, last_seen) VALUES (?,?,CURRENT_TIMESTAMP)
    ON CONFLICT(name) DO UPDATE SET companies=excluded.companies, last_seen=CURRENT_TIMESTAMP`).run(name, [...list].join('\n'));
}

/** Account ids this Tally user may send from (numbers that still exist) */
function numbersFor(name) {
  return db.prepare('SELECT n.account_id id FROM tally_user_numbers n JOIN wa_accounts a ON a.id=n.account_id WHERE n.tally_user=? ORDER BY a.is_default DESC, a.id')
    .all(clean(name)).map((r) => r.id);
}

function list() {
  const nums = db.prepare('SELECT tally_user, account_id FROM tally_user_numbers').all();
  return db.prepare('SELECT * FROM tally_users ORDER BY name COLLATE NOCASE').all().map((u) => ({
    name: u.name, companies: String(u.companies || '').split('\n').filter(Boolean), firstSeen: u.first_seen, lastSeen: u.last_seen,
    numbers: nums.filter((n) => n.tally_user.toLowerCase() === u.name.toLowerCase() && accounts.exists(n.account_id)).map((n) => n.account_id),
  }));
}
function add(name) {
  name = clean(name); if (!name) throw new Error('Type the Tally user name exactly as it is in Tally (Users and Passwords).');
  db.prepare('INSERT OR IGNORE INTO tally_users (name) VALUES (?)').run(name);
  return name;
}
function setNumbers(name, ids) {
  name = clean(name);
  if (!db.prepare('SELECT 1 FROM tally_users WHERE name=?').get(name)) throw new Error('Tally user not found');
  const keep = [...new Set((ids || []).map(Number))].filter((id) => accounts.exists(id));
  db.transaction(() => {
    db.prepare('DELETE FROM tally_user_numbers WHERE tally_user=?').run(name);
    const ins = db.prepare('INSERT INTO tally_user_numbers (tally_user, account_id) VALUES (?,?)');
    for (const id of keep) ins.run(name, id);
  })();
}
function remove(name) {
  name = clean(name);
  db.prepare('DELETE FROM tally_user_numbers WHERE tally_user=?').run(name);
  db.prepare('DELETE FROM tally_users WHERE name=?').run(name);
}

/** Does the rule apply to this call? (on, and Tally sent a user name) */
const applies = (tu) => enabled() && !!clean(tu);

/**
 * The number a send from Tally must use, or null when the rule does not apply (then the usual choice stands).
 * acc: the number name picked on Tally's Send on WhatsApp screen. Throws when the user may not send.
 */
function resolve({ tu, acc, co }) {
  if (!applies(tu)) return null;
  const name = clean(tu);
  const ids = numbersFor(name);
  if (!ids.length) throw new Error(`Tally user "${name}" has no WhatsApp number to send from. Ask the admin to give one in the connector: Settings > Tally users.`);
  if (acc && String(acc).trim()) {
    const a = accounts.list().find((x) => x.name.toLowerCase() === String(acc).trim().toLowerCase() && ids.includes(x.id));
    if (!a) throw new Error(`Tally user "${name}" may not send from "${String(acc).trim()}". Allowed: ${ids.map((id) => accounts.get(id)?.name).join(', ')}.`);
    return a.id;
  }
  const own = accounts.forCompany(co);
  return ids.includes(own) ? own : ids[0];
}

module.exports = { seen, list, add, setNumbers, remove, numbersFor, enabled, applies, resolve };
