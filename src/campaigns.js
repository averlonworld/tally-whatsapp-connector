/**
 * Broadcast campaigns, saved message templates, and opt-out (WhatsApp Business style tools on the linked number).
 *
 * A campaign sends one message (text, optionally with an image or PDF) to many parties chosen from Tally: by group,
 * by name, by balance (receivable / payable) and minimum amount, plus extra numbers. Each message is personalised
 * with {party}, {balance}, {due}, {group}, {phone}, {business}. Sending goes one by one through the normal WhatsApp
 * queue, so the sending limits (pause between messages, per hour / per day caps) protect the number. Contacts who
 * reply STOP are opted out and skipped by every later campaign. Delivery and read status come from the inbox.
 */
const fs = require('fs');
const path = require('path');
const db = require('./db');
const tally = require('./tally');
const wa = require('./whatsapp');
const inbox = require('./inbox');
const companies = require('./companies');

db.exec(`
CREATE TABLE IF NOT EXISTS msg_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, body TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, body TEXT NOT NULL, audience TEXT NOT NULL DEFAULT '{}',
  media TEXT, status TEXT NOT NULL DEFAULT 'draft', company TEXT, error TEXT, created_by INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, started_at TEXT, finished_at TEXT
);
CREATE TABLE IF NOT EXISTS campaign_recipients (
  id INTEGER PRIMARY KEY AUTOINCREMENT, campaign_id INTEGER NOT NULL REFERENCES campaigns(id),
  party TEXT, phone TEXT, vars TEXT, status TEXT NOT NULL DEFAULT 'queued', error TEXT, message_id INTEGER,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cr_campaign ON campaign_recipients(campaign_id, status);
`);
const ccols = db.prepare('PRAGMA table_info(contacts)').all().map((c) => c.name);
if (!ccols.includes('opted_out')) db.exec('ALTER TABLE contacts ADD COLUMN opted_out INTEGER NOT NULL DEFAULT 0');
// WhatsApp number the campaign is sent from (empty = the main number)
if (!db.prepare('PRAGMA table_info(campaigns)').all().some((c) => c.name === 'account_id')) db.exec('ALTER TABLE campaigns ADD COLUMN account_id INTEGER');

const MEDIA_DIR = path.join(require('./config').dataDir, 'campaign-media');
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const digits = (p) => { let d = String(p || '').replace(/[^0-9]/g, ''); if (d.length === 10) d = '91' + d; return d.length >= 11 && d.length <= 15 ? d : ''; };
const fill = (tpl, v) => String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] !== undefined ? v[k] : m)).replace(/\n{3,}/g, '\n\n').trim();
const STOP_LINE = 'Reply STOP to stop these messages.';

/* ---------------------------------------------------------------- templates */
const listTemplates = () => db.prepare('SELECT * FROM msg_templates ORDER BY name').all();
function saveTemplate({ id, name, body }) {
  name = String(name || '').trim().slice(0, 80); body = String(body || '').trim().slice(0, 4000);
  if (!name || !body) throw new Error('Give the template a name and a message.');
  const dup = db.prepare('SELECT id FROM msg_templates WHERE lower(name)=lower(?) AND id IS NOT ?').get(name, id || null);
  if (dup) throw new Error('A template with this name already exists.');
  if (id) db.prepare('UPDATE msg_templates SET name=?, body=?, updated_at=CURRENT_TIMESTAMP WHERE id=?').run(name, body, id);
  else id = db.prepare('INSERT INTO msg_templates (name, body) VALUES (?,?)').run(name, body).lastInsertRowid;
  return db.prepare('SELECT * FROM msg_templates WHERE id=?').get(id);
}
const deleteTemplate = (id) => db.prepare('DELETE FROM msg_templates WHERE id=?').run(id);

/* ---------------------------------------------------------------- opt-out */
const optedOut = () => new Set(db.prepare('SELECT phone FROM contacts WHERE opted_out=1').all().map((x) => x.phone));
/** Incoming message: STOP / UNSUBSCRIBE opts the contact out, START opts back in. Returns true when it was one of those. */
function handleIncoming(jid, text) {
  const t = String(text || '').trim().toUpperCase().replace(/[^A-Z]/g, '');
  const stop = ['STOP', 'UNSUBSCRIBE', 'STOPALL', 'OPTOUT'].includes(t); const start = ['START', 'SUBSCRIBE', 'OPTIN'].includes(t);
  if (!stop && !start) return false;
  db.prepare('UPDATE contacts SET opted_out=? WHERE jid=?').run(stop ? 1 : 0, jid);
  return true;
}
function setOptOut(phone, out) {
  const jid = inbox.jidFromPhone(phone); if (!jid) throw new Error('Invalid number');
  inbox.upsertContact(jid, {});
  db.prepare('UPDATE contacts SET opted_out=? WHERE jid=?').run(out ? 1 : 0, jid);
}

/* ---------------------------------------------------------------- audience */
/**
 * audience: { groups: [], parties: [], balance: 'any'|'receivable'|'payable', minAmount, phones: '91..., 98...' }
 * Returns { list: [{party, phone, vars}], skipped: [{party, reason}] } for the current company.
 */
async function resolveAudience(a = {}) {
  const groups = (a.groups || []).map((g) => String(g).toLowerCase());
  const names = new Set((a.parties || []).map(String));
  const min = Math.max(0, Number(a.minAmount) || 0);
  const saved = Object.fromEntries(db.prepare('SELECT ledger, phone FROM ledger_phones').all().map((x) => [x.ledger, x.phone]));
  const out = optedOut();
  const list = []; const skipped = []; const seen = new Set();
  const add = (party, phone, vars) => {
    const d = digits(phone);
    if (!d) { skipped.push({ party, reason: 'No mobile number' }); return; }
    if (out.has(d)) { skipped.push({ party, reason: 'Opted out (replied STOP)' }); return; }
    if (seen.has(d)) return;
    seen.add(d); list.push({ party, phone: d, vars });
  };
  if (groups.length || names.size) {
    const ls = await tally.getLedgers();
    for (const l of ls) {
      const inGroup = groups.length && (groups.includes(String(l.group).toLowerCase()) || groups.includes(String(l.primaryGroup).toLowerCase()));
      if (!inGroup && !names.has(l.name)) continue;
      const bal = Number(l.closingBalance) || 0; // Tally: negative = Dr (the party owes us)
      if (a.balance === 'receivable' && !(bal < 0)) continue;
      if (a.balance === 'payable' && !(bal > 0)) continue;
      if (min && Math.abs(bal) < min) continue;
      add(l.name, l.phone || saved[l.name], { party: l.name, group: l.group || '', balance: `${inr(Math.abs(bal))} ${bal < 0 ? 'Dr' : bal > 0 ? 'Cr' : ''}`.trim(), due: bal < 0 ? inr(-bal) : inr(0) });
    }
  }
  for (const p of String(a.phones || '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean)) add('', p, { party: '', group: '', balance: '', due: '' });
  return { list, skipped };
}

/* ---------------------------------------------------------------- campaigns */
function saveMedia(media) {
  if (!media || !media.data) return null;
  const mime = String(media.mime || '');
  if (!/^image\/(png|jpe?g|webp)$/.test(mime) && mime !== 'application/pdf') throw new Error('Attach an image (JPG, PNG) or a PDF.');
  const buf = Buffer.from(String(media.data).replace(/^data:[^,]+,/, ''), 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new Error('The attachment is larger than 5 MB.');
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
  const file = `${Date.now()}_${String(media.name || 'file').replace(/[^a-z0-9.\-_]+/gi, '_').slice(-60)}`;
  fs.writeFileSync(path.join(MEDIA_DIR, file), buf);
  return { file, mime, name: String(media.name || file).slice(0, 120) };
}

async function create({ name, body, audience, media, addStop, userId, accountId }) {
  name = String(name || '').trim().slice(0, 100); body = String(body || '').trim().slice(0, 4000);
  if (!name) throw new Error('Give the campaign a name.');
  if (!body) throw new Error('Write the message.');
  if (addStop && !body.includes(STOP_LINE)) body += `\n\n${STOP_LINE}`;
  const { list, skipped } = await resolveAudience(audience);
  if (!list.length) throw new Error(`No one to send to${skipped.length ? `: ${skipped.length} skipped (no mobile number or opted out)` : ''}. Choose groups, parties or numbers.`);
  const m = saveMedia(media);
  const co = tally.currentCompany() || '';
  const acc = require('./accounts');
  const id = db.prepare('INSERT INTO campaigns (name, body, audience, media, company, created_by, account_id) VALUES (?,?,?,?,?,?,?)')
    .run(name, body, JSON.stringify(audience || {}), m ? JSON.stringify(m) : null, co, userId || null, accountId && acc.exists(accountId) ? Number(accountId) : null).lastInsertRowid;
  const ins = db.prepare('INSERT INTO campaign_recipients (campaign_id, party, phone, vars, status, error) VALUES (?,?,?,?,?,?)');
  db.transaction(() => {
    for (const x of list) ins.run(id, x.party, x.phone, JSON.stringify(x.vars), 'queued', null);
    for (const s of skipped) ins.run(id, s.party, '', '{}', 'skipped', s.reason);
  })();
  return get(id);
}

function counts(id) {
  const rows = db.prepare(`SELECT COALESCE(m.status, r.status) st, COUNT(*) n FROM campaign_recipients r LEFT JOIN messages m ON m.id=r.message_id
    WHERE r.campaign_id=? GROUP BY st`).all(id);
  const c = { total: 0, queued: 0, sending: 0, sent: 0, delivered: 0, read: 0, failed: 0, skipped: 0 };
  for (const r of rows) { const k = r.st === 'pending' ? 'sending' : r.st; c[k] = (c[k] || 0) + r.n; if (k !== 'skipped') c.total += r.n; }
  return c;
}
function get(id) {
  const c = db.prepare(`SELECT c.*, u.name created_by_name, a.name account_name FROM campaigns c LEFT JOIN users u ON u.id=c.created_by
    LEFT JOIN wa_accounts a ON a.id=c.account_id WHERE c.id=?`).get(id);
  if (!c) return null;
  return { ...c, audience: JSON.parse(c.audience || '{}'), media: c.media ? JSON.parse(c.media) : null, counts: counts(id) };
}
const list = () => db.prepare('SELECT id FROM campaigns ORDER BY id DESC LIMIT 200').all().map((r) => get(r.id));
const recipients = (id) => db.prepare(`SELECT r.id, r.party, r.phone, COALESCE(m.status, r.status) status, r.error, r.updated_at, m.conversation_id
  FROM campaign_recipients r LEFT JOIN messages m ON m.id=r.message_id WHERE r.campaign_id=? ORDER BY r.id`).all(id);

function launch(id) {
  const c = get(id); if (!c) throw new Error('Campaign not found');
  if (!require('./limits').own().campaigns) throw new Error('Campaigns are switched off. An admin can turn them on in Automation > Sending limits.');
  if (!['draft', 'paused'].includes(c.status)) throw new Error(`This campaign is ${c.status}.`);
  db.prepare("UPDATE campaigns SET status='running', started_at=COALESCE(started_at, datetime('now')), error=NULL WHERE id=?").run(id);
  kick();
  return get(id);
}
function pause(id) { db.prepare("UPDATE campaigns SET status='paused' WHERE id=? AND status='running'").run(id); return get(id); }
function cancel(id) {
  db.prepare("UPDATE campaigns SET status='cancelled', finished_at=datetime('now') WHERE id=? AND status IN ('draft','running','paused')").run(id);
  db.prepare("UPDATE campaign_recipients SET status='cancelled', updated_at=CURRENT_TIMESTAMP WHERE campaign_id=? AND status='queued'").run(id);
  return get(id);
}
function remove(id) {
  const c = get(id); if (!c) return;
  if (c.status === 'running') throw new Error('Pause or cancel the campaign first.');
  db.prepare('DELETE FROM campaign_recipients WHERE campaign_id=?').run(id);
  db.prepare('DELETE FROM campaigns WHERE id=?').run(id);
  if (c.media?.file) fs.rm(path.join(MEDIA_DIR, c.media.file), () => {});
}
function csv(id) {
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  return ['Party,Phone,Status,Error,Updated', ...recipients(id).map((r) => [r.party, r.phone ? '+' + r.phone : '', r.status, r.error, r.updated_at].map(q).join(','))].join('\r\n');
}

/* ---------------------------------------------------------------- sending */
let busy = false; let timer = null;
const later = (ms) => { clearTimeout(timer); timer = setTimeout(kick, ms); timer.unref?.(); };
function kick() { if (!busy) run().catch((e) => console.error('[campaigns]', e.message)); }

async function run() {
  busy = true;
  try {
    for (;;) {
      const c = db.prepare("SELECT * FROM campaigns WHERE status='running' ORDER BY id LIMIT 1").get();
      if (!c) return;
      const r = db.prepare("SELECT * FROM campaign_recipients WHERE campaign_id=? AND status='queued' ORDER BY id LIMIT 1").get(c.id);
      if (!r) {
        db.prepare("UPDATE campaigns SET status='done', finished_at=datetime('now') WHERE id=?").run(c.id);
        const n = counts(c.id);
        inbox.notify(c.created_by, `Campaign "${c.name}" finished`, `${n.sent + n.delivered + n.read} sent, ${n.failed} failed, ${n.skipped} skipped.`);
        continue;
      }
      const accountId = c.account_id && require('./accounts').exists(c.account_id) ? c.account_id : undefined; // removed number: main number
      if (!wa.isConnected(accountId)) { later(60000); return; } // try again in a minute
      // campaigns switched off, or this number's message quality is low: wait (checked again every 15 minutes)
      const block = require('./limits').campaignBlock(wa.limitStatus(accountId).accountId);
      if (block) { db.prepare('UPDATE campaigns SET error=? WHERE id=?').run(block, c.id); later(15 * 60000); return; }
      db.prepare("UPDATE campaign_recipients SET status='sending', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(r.id);
      try {
        const msg = await tally.withCompany(c.company, () => {
          const v = { ...JSON.parse(r.vars || '{}'), phone: '+' + r.phone, business: companies.business(c.company).name || '' };
          const text = fill(c.body, v);
          const media = c.media ? JSON.parse(c.media) : null;
          const opts = { accountId, phone: r.phone, text, contactName: r.party || undefined, ledger: r.party || undefined, party: r.party || undefined, docType: 'campaign', docRef: `campaign-${c.id}`, meta: { campaign: c.id } };
          if (media) {
            const buffer = fs.readFileSync(path.join(MEDIA_DIR, media.file));
            if (media.mime === 'application/pdf') opts.document = { buffer, fileName: media.name, docType: 'campaign', docRef: `campaign-${c.id}` };
            else opts.photo = { buffer, mime: media.mime };
          }
          return wa.send(opts);
        });
        db.prepare("UPDATE campaign_recipients SET status='sent', message_id=?, error=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(msg.id, r.id);
      } catch (e) {
        if (e.code === 'LIMIT' || e.code === 'OFFLINE' || /not active|subscription|paused/i.test(e.message)) {
          // sending limit reached / WhatsApp offline / plan paused: put it back and try again later
          db.prepare("UPDATE campaign_recipients SET status='queued', updated_at=CURRENT_TIMESTAMP WHERE id=?").run(r.id);
          db.prepare('UPDATE campaigns SET error=? WHERE id=?').run(e.message, c.id);
          later(e.code === 'LIMIT' ? 5 * 60000 : 60000);
          return;
        }
        db.prepare("UPDATE campaign_recipients SET status='failed', error=?, updated_at=CURRENT_TIMESTAMP WHERE id=?").run(String(e.message).slice(0, 300), r.id);
      }
    }
  } finally { busy = false; }
}

/** After a restart: messages that were being sent go back to the queue, running campaigns continue */
function start() {
  db.prepare("UPDATE campaign_recipients SET status='queued' WHERE status='sending'").run();
  later(5000);
}

module.exports = { listTemplates, saveTemplate, deleteTemplate, handleIncoming, setOptOut, optedOut, resolveAudience, create, get, list, recipients, launch, pause, cancel, remove, csv, start, kick, STOP_LINE };
