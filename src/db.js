const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const config = require('./config');

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, 'docs'), { recursive: true });
const db = new Database(path.join(config.dataDir, 'connector.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'agent', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  jid TEXT UNIQUE NOT NULL, phone TEXT, name TEXT, ledger TEXT,
  type TEXT DEFAULT 'customer', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contact_id INTEGER UNIQUE NOT NULL REFERENCES contacts(id),
  assigned_to INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'open', unread INTEGER NOT NULL DEFAULT 0,
  last_message TEXT, last_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  wa_id TEXT, direction TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text',
  body TEXT, file_name TEXT, doc_type TEXT, doc_ref TEXT,
  status TEXT NOT NULL DEFAULT 'pending', cost REAL NOT NULL DEFAULT 0,
  sent_by INTEGER REFERENCES users(id), created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_msg_wa ON messages(wa_id);
-- wallet_tx: left from the old prepaid wallet (billing is by subscription now); kept so old data stays readable
CREATE TABLE IF NOT EXISTS wallet_tx (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL, amount REAL NOT NULL, balance_after REAL NOT NULL,
  note TEXT, message_id INTEGER, user_id INTEGER, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS payment_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_no TEXT, party TEXT, amount REAL, url TEXT, provider TEXT,
  status TEXT DEFAULT 'created', created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER, title TEXT, body TEXT, read INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS ledger_phones (ledger TEXT PRIMARY KEY, phone TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger_cc (ledger TEXT PRIMARY KEY, phones TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS auto_seen (key TEXT PRIMARY KEY, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  remote_id TEXT,
  type TEXT,
  subject TEXT,
  message TEXT,
  status TEXT DEFAULT 'OPEN',
  error TEXT,
  created_by INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, req TEXT NOT NULL, label TEXT, party TEXT,
  status TEXT NOT NULL DEFAULT 'queued', error TEXT, attempts INTEGER NOT NULL DEFAULT 0, message_id INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reminders_log (id INTEGER PRIMARY KEY AUTOINCREMENT, party TEXT, amount REAL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
`);

// migrations
const cols = db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name);
if (!cols.includes('meta')) db.exec('ALTER TABLE messages ADD COLUMN meta TEXT');
const cvcols = db.prepare('PRAGMA table_info(conversations)').all().map((c) => c.name);
if (!cvcols.includes('labels')) db.exec("ALTER TABLE conversations ADD COLUMN labels TEXT NOT NULL DEFAULT ''"); // comma separated
if (!cols.includes('party')) db.exec('ALTER TABLE messages ADD COLUMN party TEXT');
if (!cols.includes('company')) db.exec('ALTER TABLE messages ADD COLUMN company TEXT');
// voucher type of a sent voucher: numbers repeat across types (Receipt 2, Sales Order 2...)
if (!cols.includes('doc_vtype')) db.exec('ALTER TABLE messages ADD COLUMN doc_vtype TEXT');
// Vouchers sent before doc_vtype existed: take the type from the PDF name ("Receipt_4.pdf" -> Receipt), so an old
// Receipt 4 is not mistaken for a new Sales 4 ("already sent") and the Sent Log can name the type
{
  const safe = (s) => String(s || '').replace(/[^a-z0-9\-_]+/gi, '_');
  const old = db.prepare("SELECT id, doc_ref, file_name FROM messages WHERE doc_type='voucher' AND doc_vtype IS NULL AND file_name IS NOT NULL").all();
  const set = db.prepare('UPDATE messages SET doc_vtype=? WHERE id=?');
  for (const m of old) {
    const tail = `_${safe(m.doc_ref)}.pdf`;
    if (m.doc_ref && m.file_name.endsWith(tail) && m.file_name.length > tail.length) set.run(m.file_name.slice(0, -tail.length).replace(/_/g, ' '), m.id);
  }
}
// Linking an Inbox chat to a ledger used to save WhatsApp's internal id of a hidden number (contact jid "...@lid")
// as the ledger's phone, so documents went to a number that does not exist: drop those
db.exec("DELETE FROM ledger_phones WHERE phone IN (SELECT phone FROM contacts WHERE jid LIKE '%@lid' AND phone IS NOT NULL)");
const ucols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!ucols.includes('last_login')) db.exec('ALTER TABLE users ADD COLUMN last_login TEXT');
// 1 = must choose a new password at the next sign-in (a password an admin set for someone else)
if (!ucols.includes('must_change')) db.exec('ALTER TABLE users ADD COLUMN must_change INTEGER NOT NULL DEFAULT 0');
// sessions signed in before this time stop working (set whenever the password changes)
if (!ucols.includes('pw_changed_at')) db.exec('ALTER TABLE users ADD COLUMN pw_changed_at TEXT');
// "Forgot password?" links: only a SHA-256 of the token is kept
db.exec(`CREATE TABLE IF NOT EXISTS password_resets (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL, used_at TEXT, ip TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`);
const tcols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
if (!tcols.includes('replies')) db.exec("ALTER TABLE tickets ADD COLUMN replies TEXT DEFAULT '[]'");
if (!tcols.includes('updated_at')) db.exec('ALTER TABLE tickets ADD COLUMN updated_at TEXT');
if (!tcols.includes('ref')) db.exec('ALTER TABLE tickets ADD COLUMN ref TEXT');

if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  db.prepare('INSERT INTO users (name,email,password,role) VALUES (?,?,?,?)')
    .run('Administrator', config.adminEmail, bcrypt.hashSync(config.adminPassword, 10), 'admin');
}

module.exports = db;
