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

/* Several WhatsApp numbers: a Company number or one person's own number. Number 1 is the original one and keeps its
   linked session (data/wa-auth). wa_access: which team members see a number's chats: 'all' = every chat of that
   number, 'assigned' = unassigned chats and chats assigned to them. Admins see every number; the owner of an
   individual number sees all of its chats. */
db.exec(`
CREATE TABLE IF NOT EXISTS wa_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'company',
  owner_id INTEGER REFERENCES users(id), phone TEXT, is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS wa_access (
  account_id INTEGER NOT NULL, user_id INTEGER NOT NULL, level TEXT NOT NULL DEFAULT 'assigned',
  PRIMARY KEY (account_id, user_id)
);
`);
// what a member sees on a number: 'full' = the whole WhatsApp history, 'tally' = only messages sent from Tally (and their own)
if (!db.prepare('PRAGMA table_info(wa_access)').all().some((c) => c.name === 'scope')) db.exec("ALTER TABLE wa_access ADD COLUMN scope TEXT NOT NULL DEFAULT 'full'");
if (!db.prepare('SELECT 1 FROM wa_accounts LIMIT 1').get()) {
  db.prepare("INSERT INTO wa_accounts (id, name, kind, is_default) VALUES (1, 'Company WhatsApp', 'company', 1)").run();
  // team members keep what they had: unassigned chats and chats assigned to them
  db.prepare("INSERT OR IGNORE INTO wa_access (account_id, user_id, level) SELECT 1, id, 'assigned' FROM users WHERE role!='admin'").run();
}
// one chat per contact per number (was one per contact): rebuild the table keeping the ids
if (!db.prepare('PRAGMA table_info(conversations)').all().some((c) => c.name === 'account_id')) {
  db.pragma('foreign_keys = OFF'); // messages point at conversations: the standard SQLite table rebuild
  db.transaction(() => {
    db.exec(`CREATE TABLE conversations_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL DEFAULT 1,
      contact_id INTEGER NOT NULL REFERENCES contacts(id),
      assigned_to INTEGER REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'open', unread INTEGER NOT NULL DEFAULT 0,
      last_message TEXT, last_at TEXT DEFAULT CURRENT_TIMESTAMP,
      labels TEXT NOT NULL DEFAULT '',
      UNIQUE (account_id, contact_id)
    )`);
    db.exec(`INSERT INTO conversations_new (id, account_id, contact_id, assigned_to, status, unread, last_message, last_at, labels)
      SELECT id, 1, contact_id, assigned_to, status, unread, last_message, last_at, labels FROM conversations`);
    db.exec('DROP TABLE conversations');
    db.exec('ALTER TABLE conversations_new RENAME TO conversations');
  })();
  db.pragma('foreign_keys = ON');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_conv_account ON conversations(account_id, last_at)');
db.exec('CREATE INDEX IF NOT EXISTS idx_msg_conv ON messages(conversation_id, id)');
// group chats: who wrote each message
if (!db.prepare('PRAGMA table_info(messages)').all().some((c) => c.name === 'author')) db.exec('ALTER TABLE messages ADD COLUMN author TEXT');
// why a message could not be sent (shown under "Failed" in Sent History)
if (!db.prepare('PRAGMA table_info(messages)').all().some((c) => c.name === 'error')) db.exec('ALTER TABLE messages ADD COLUMN error TEXT');
if (!db.prepare('PRAGMA table_info(notifications)').all().some((c) => c.name === 'account_id')) db.exec('ALTER TABLE notifications ADD COLUMN account_id INTEGER');
if (!db.prepare('PRAGMA table_info(notifications)').all().some((c) => c.name === 'chat')) db.exec('ALTER TABLE notifications ADD COLUMN chat INTEGER NOT NULL DEFAULT 0');

// a workspace made in the portal has no default admin: its licence owner comes in from the portal (NO_DEFAULT_ADMIN=1)
if (process.env.NO_DEFAULT_ADMIN !== '1' && !db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  // the first admin must choose their own password at the first sign-in (the server enforces it)
  db.prepare('INSERT INTO users (name,email,password,role,must_change) VALUES (?,?,?,?,1)')
    .run('Administrator', config.adminEmail, bcrypt.hashSync(config.adminPassword, 10), 'admin');
}

module.exports = db;
