/**
 * WhatsApp numbers linked to the connector, and who may see their chats.
 *
 * kind 'company': a shared business number; kind 'personal': one team member's own WhatsApp (owner_id).
 * Access per number: admins see every number; the owner of a personal number sees all of its chats; everyone else
 * needs a wa_access row: level 'all' (every chat of the number, groups included) or 'assigned' (unassigned chats and
 * chats assigned to them). No row = the number is hidden from them.
 * Scope per member and number: 'full' (the whole WhatsApp history) or 'tally' (only messages sent from Tally - documents,
 * reminders, Alt+W messages - the customer's replies from the first Tally message on, and what they sent themselves;
 * chats with none of those are hidden). Phone messages and other team members' messages stay hidden.
 */
const db = require('./db');

const LEVELS = ['all', 'assigned'];
const SCOPES = ['full', 'tally'];
/** SQL: message (alias m) that came from Tally: sent from Tally, or a Tally document / reminder sent by the connector */
const TALLY_MSG = (m = 'm') => `(json_extract(${m}.meta, '$.source')='tally' OR (${m}.direction='out' AND ${m}.doc_type IS NOT NULL AND ${m}.doc_type!='campaign'))`;
/** SQL: the chat (alias cv) has a message from Tally */
const HAS_TALLY = (cv = 'cv') => `EXISTS (SELECT 1 FROM messages tx WHERE tx.conversation_id=${cv}.id AND ${TALLY_MSG('tx')})`;
/** SQL: incoming message (alias m) that came at or after the chat's first Tally message: the customer's reply */
const REPLY_MSG = (m = 'm') => `(${m}.direction='in' AND ${m}.created_at >= (SELECT MIN(ty.created_at) FROM messages ty WHERE ty.conversation_id=${m}.conversation_id AND ${TALLY_MSG('ty')}))`;
function isTallyMsg(m) {
  if (!m) return false;
  let src = null; try { src = JSON.parse(m.meta || 'null')?.source; } catch { /* */ }
  return src === 'tally' || (m.direction === 'out' && !!m.doc_type && m.doc_type !== 'campaign');
}
const listeners = [];
const changed = () => { for (const f of listeners) { try { f(); } catch (e) { console.error('[accounts]', e.message); } } };

const list = () => db.prepare(`SELECT a.*, u.name owner_name FROM wa_accounts a LEFT JOIN users u ON u.id=a.owner_id
  ORDER BY a.is_default DESC, a.id`).all();
const get = (id) => db.prepare('SELECT a.*, u.name owner_name FROM wa_accounts a LEFT JOIN users u ON u.id=a.owner_id WHERE a.id=?').get(Number(id));
const defaultId = () => db.prepare('SELECT id FROM wa_accounts ORDER BY is_default DESC, id LIMIT 1').get()?.id || 1;
const exists = (id) => !!db.prepare('SELECT 1 FROM wa_accounts WHERE id=?').get(Number(id));
/** accountId from a request, or the default number */
const pick = (id) => (id && exists(id) ? Number(id) : defaultId());

function clean({ name, kind, ownerId }, old = {}) {
  const k = kind === undefined ? old.kind || 'company' : kind === 'personal' ? 'personal' : 'company';
  const n = String(name ?? old.name ?? '').trim().slice(0, 60);
  let owner = ownerId === undefined ? old.owner_id || null : ownerId ? Number(ownerId) : null;
  if (k === 'personal') {
    if (!owner || !db.prepare('SELECT 1 FROM users WHERE id=?').get(owner)) throw new Error('Choose whose WhatsApp number this is.');
  } else owner = null;
  if (!n) throw new Error('Give the number a name, e.g. "Sales WhatsApp" or "Rahul (personal)".');
  // names are how Tally picks a number ("Send from"): keep them unique
  if (db.prepare('SELECT 1 FROM wa_accounts WHERE lower(name)=lower(?) AND id!=?').get(n, old.id || 0)) throw new Error(`There is already a number named "${n}". Choose another name.`);
  return { name: n, kind: k, owner };
}

function create(body) {
  const c = clean(body);
  const id = db.prepare('INSERT INTO wa_accounts (name, kind, owner_id) VALUES (?,?,?)').run(c.name, c.kind, c.owner).lastInsertRowid;
  changed();
  return get(id);
}
function update(id, body) {
  const old = get(id); if (!old) throw new Error('Number not found');
  const c = clean(body, old);
  if (old.is_default && c.kind === 'personal') throw new Error('The main number must stay a Company number. Make another number the main one first.');
  db.prepare('UPDATE wa_accounts SET name=?, kind=?, owner_id=? WHERE id=?').run(c.name, c.kind, c.owner, old.id);
  changed();
  return get(id);
}
function setDefault(id) {
  const a = get(id); if (!a) throw new Error('Number not found');
  if (a.kind === 'personal') throw new Error('Tally and automation send from the main number, so it must be a Company number.');
  db.transaction(() => { db.prepare('UPDATE wa_accounts SET is_default=0').run(); db.prepare('UPDATE wa_accounts SET is_default=1 WHERE id=?').run(Number(id)); })();
  changed();
}
function setPhone(id, phone) { db.prepare('UPDATE wa_accounts SET phone=? WHERE id=?').run(phone || null, Number(id)); }
/**
 * Deletes every chat the connector kept for this number: conversations, their messages (so also its Sent Log rows) and
 * its notifications. The chats stay on the phone. Used when the number is logged out or another phone takes it over,
 * so the next person who links it does not see the previous one's chats. Returns how many chats were deleted.
 */
function clearChats(id) {
  const n = db.prepare('SELECT COUNT(*) n FROM conversations WHERE account_id=?').get(Number(id)).n;
  db.transaction(() => {
    db.prepare('DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE account_id=?)').run(Number(id));
    db.prepare('DELETE FROM conversations WHERE account_id=?').run(Number(id));
    db.prepare('DELETE FROM notifications WHERE account_id=?').run(Number(id));
  })();
  return n;
}
/** Removes the number and the chats the connector kept for it (they stay on the phone) */
function remove(id) {
  const a = get(id); if (!a) return;
  if (a.is_default) throw new Error('This is the main number (used by Tally and automation). Make another number the main one first.');
  db.transaction(() => {
    clearChats(a.id);
    db.prepare('DELETE FROM wa_access WHERE account_id=?').run(a.id);
    db.prepare('DELETE FROM wa_accounts WHERE id=?').run(a.id);
  })();
  changed();
}

/**
 * WhatsApp number a Tally company sends from: the Company number chosen for it (Settings > Companies), else the main
 * number. A team member's own number is never used for a Tally company.
 */
function forCompany(name) {
  const id = Number(name ? require('./companies').profile(name).accountId : 0) || 0;
  if (id) { const a = get(id); if (a && a.kind === 'company') return a.id; }
  return defaultId();
}
/** Company number by its name or id (Tally's "Send from" choice), or null */
function companyNumber(nameOrId) {
  const v = String(nameOrId ?? '').trim(); if (!v) return null;
  const a = /^[0-9]+$/.test(v) ? get(v) : db.prepare('SELECT * FROM wa_accounts WHERE lower(name)=lower(?)').get(v);
  return a && a.kind === 'company' ? a : null;
}
/** Tally companies sending from each number: { accountId: [names] } */
function companiesByAccount() {
  const c = require('./companies').cfg(); const out = {};
  for (const name of c.known || []) { const id = forCompany(name); (out[id] = out[id] || []).push(name); }
  return out;
}

/** Team members and their access to one number */
function access(id) {
  const a = get(id);
  return db.prepare(`SELECT u.id, u.name, u.email, u.role, u.active, x.level, x.scope FROM users u
    LEFT JOIN wa_access x ON x.user_id=u.id AND x.account_id=? ORDER BY u.role='admin' DESC, u.name`).all(Number(id))
    .map((u) => { const fixed = u.role === 'admin' ? 'admin' : a && a.owner_id === u.id ? 'owner' : '';
      return { ...u, level: fixed ? 'all' : u.level || 'none', scope: fixed ? 'full' : u.scope || 'full', fixed }; });
}
/** rows: [{ userId, level: 'all' | 'assigned' | 'none', scope: 'full' | 'tally' }] */
function setAccess(id, rows) {
  if (!exists(id)) throw new Error('Number not found');
  const del = db.prepare('DELETE FROM wa_access WHERE account_id=? AND user_id=?');
  const put = db.prepare(`INSERT INTO wa_access (account_id, user_id, level, scope) VALUES (?,?,?,?)
    ON CONFLICT(account_id, user_id) DO UPDATE SET level=excluded.level, scope=excluded.scope`);
  db.transaction(() => {
    for (const r of rows || []) {
      const uid = Number(r.userId); if (!uid) continue;
      if (LEVELS.includes(r.level)) put.run(Number(id), uid, r.level, SCOPES.includes(r.scope) ? r.scope : 'full'); else del.run(Number(id), uid);
    }
  })();
  changed();
}

/** Numbers a user can see: [{ id, level }] */
function forUser(user) {
  if (!user) return [];
  if (user.role === 'admin') return db.prepare('SELECT id FROM wa_accounts').all().map((a) => ({ id: a.id, level: 'all', scope: 'full', manage: true }));
  const own = db.prepare('SELECT id FROM wa_accounts WHERE owner_id=?').all(user.id).map((a) => ({ id: a.id, level: 'all', scope: 'full', manage: true }));
  const ids = new Set(own.map((a) => a.id));
  const granted = db.prepare('SELECT account_id id, level, scope FROM wa_access WHERE user_id=? AND account_id IN (SELECT id FROM wa_accounts)').all(user.id)
    .filter((a) => !ids.has(a.id)).map((a) => ({ ...a, scope: a.scope === 'tally' ? 'tally' : 'full', manage: false }));
  return [...own, ...granted];
}
const levelFor = (user, accountId) => forUser(user).find((a) => a.id === Number(accountId))?.level || null;
const scopeFor = (user, accountId) => forUser(user).find((a) => a.id === Number(accountId))?.scope || 'full';
function scopeOf(userId, accountId) {
  const u = db.prepare('SELECT id, role FROM users WHERE id=?').get(Number(userId));
  return u ? scopeFor(u, accountId) : 'full';
}
/** A Tally-only member may read this message too: an incoming reply in a chat that already has a Tally message */
function isReply(m) {
  if (!m || m.direction !== 'in') return false;
  const first = db.prepare(`SELECT MIN(created_at) t FROM messages m WHERE m.conversation_id=? AND ${TALLY_MSG('m')}`).get(m.conversation_id)?.t;
  return !!first && String(m.created_at) >= first;
}
const hasTally = (convId) => !!db.prepare(`SELECT 1 FROM messages m WHERE m.conversation_id=? AND ${TALLY_MSG('m')} LIMIT 1`).get(Number(convId));
/** Numbers on which the user sees Tally messages only */
const tallyOnly = (user) => (user?.role === 'admin' ? [] : forUser(user).filter((a) => a.scope === 'tally').map((a) => a.id));
/** SQL condition on messages (alias m, chat alias cv) limiting them to what the user may read */
function msgWhere(user, m = 'm', cv = 'cv') {
  const ids = tallyOnly(user);
  if (!ids.length) return { sql: '1=1', args: [] };
  return { sql: `(${cv}.account_id NOT IN (${ids.join(',')}) OR ${TALLY_MSG(m)} OR ${m}.sent_by=? OR ${REPLY_MSG(m)})`, args: [user.id] };
}
/** May link / unlink the number: admins, and the owner of an individual number */
const canManage = (user, accountId) => !!forUser(user).find((a) => a.id === Number(accountId) && a.manage);

/** SQL condition on conversations (alias cv) limiting them to what the user may see */
function convWhere(user, alias = 'cv') {
  if (user?.role === 'admin') return { sql: '1=1', args: [] };
  const acc = forUser(user);
  const parts = []; const args = [];
  for (const level of LEVELS) {
    for (const scope of SCOPES) {
      const ids = acc.filter((a) => a.level === level && (a.scope || 'full') === scope).map((a) => a.id);
      if (!ids.length) continue;
      let p = `${alias}.account_id IN (${ids.join(',')})`;
      if (level === 'assigned') { p += ` AND (${alias}.assigned_to IS NULL OR ${alias}.assigned_to=?)`; args.push(user.id); }
      // Tally messages only: chats without a Tally message (or one they sent) stay hidden
      if (scope === 'tally') { p += ` AND EXISTS (SELECT 1 FROM messages tm WHERE tm.conversation_id=${alias}.id AND (${TALLY_MSG('tm')} OR tm.sent_by=?))`; args.push(user.id); }
      parts.push(`(${p})`);
    }
  }
  return { sql: parts.length ? `(${parts.join(' OR ')})` : '0', args };
}
function canConv(user, convId) {
  const w = convWhere(user);
  return !!db.prepare(`SELECT 1 FROM conversations cv WHERE cv.id=? AND ${w.sql}`).get(Number(convId), ...w.args);
}

module.exports = { forCompany, companyNumber, companiesByAccount, list, get, defaultId, exists, pick, create, update, setDefault, setPhone, clearChats, remove, access, setAccess, forUser, levelFor, scopeFor, scopeOf, tallyOnly, msgWhere, isTallyMsg, isReply, hasTally, TALLY_MSG, HAS_TALLY, REPLY_MSG, canManage, convWhere, canConv, onChange: (f) => listeners.push(f), LEVELS, SCOPES };
