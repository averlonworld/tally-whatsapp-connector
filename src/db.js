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
if (!cols.includes('party')) db.exec('ALTER TABLE messages ADD COLUMN party TEXT');
if (!cols.includes('company')) db.exec('ALTER TABLE messages ADD COLUMN company TEXT');
// voucher type of a sent voucher: numbers repeat across types (Receipt 2, Sales Order 2...)
if (!cols.includes('doc_vtype')) db.exec('ALTER TABLE messages ADD COLUMN doc_vtype TEXT');
const tcols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
if (!tcols.includes('replies')) db.exec("ALTER TABLE tickets ADD COLUMN replies TEXT DEFAULT '[]'");
if (!tcols.includes('updated_at')) db.exec('ALTER TABLE tickets ADD COLUMN updated_at TEXT');
if (!tcols.includes('ref')) db.exec('ALTER TABLE tickets ADD COLUMN ref TEXT');

if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  db.prepare('INSERT INTO users (name,email,password,role) VALUES (?,?,?,?)')
    .run('Administrator', config.adminEmail, bcrypt.hashSync(config.adminPassword, 10), 'admin');
}

module.exports = db;
