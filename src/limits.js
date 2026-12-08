/**
 * Sending limits for each linked WhatsApp number, following the rules of Meta's WhatsApp Business messaging limits
 * (developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits).
 *
 * New-contact limit (Meta: "unique users outside a customer service window, in a moving 24 hours"):
 *   how many different people a number may message first in the last 24 hours. Not used up by a message to someone
 *   who wrote in the last 24 hours (customer service window), by further messages to someone already counted, by groups,
 *   or by messages typed on the phone itself.
 *
 * Tiers, like Meta's: 250 for every number, then 2,000, 10,000 and 100,000.
 *   250 -> 2,000:   2,000 different people reached (delivered) in the last 30 days, with high quality.
 *   2,000 and more: at least half of the current limit used in the last 7 days, with high quality.
 *   One step at a time, at most one step a day.
 *
 * Quality (High / Medium / Low), from the first messages of the last 7 days: how many were never delivered (blocked
 * numbers and numbers not on WhatsApp stay undelivered) and how many people replied STOP. While quality is Low the
 * number's campaigns wait; Low for 7 days in a row moves the number down one tier.
 *
 * Burst protection stays: a pause between messages and a per-hour cap. The admin can set a lower daily cap, never a higher one.
 */
const db = require('./db');
const settings = require('./settings');

const TIERS = [250, 2000, 10000, 100000];
const DAY = 86400000;
const DEMO = String(process.env.WA_MOCK).toLowerCase() === 'true';
const QUALITY_MIN_SAMPLE = 20; // fewer first messages than this in 7 days: too few to judge, counted as high
const QUALITY = { high: { undelivered: 0.10, stop: 0.02 }, medium: { undelivered: 0.20, stop: 0.05 } };

db.exec(`CREATE TABLE IF NOT EXISTS wa_limits (
  account_id INTEGER PRIMARY KEY, tier INTEGER NOT NULL DEFAULT 250, changed_at TEXT, low_since TEXT,
  quality TEXT, checked_at TEXT, history TEXT NOT NULL DEFAULT '[]'
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_msg_conv_time ON messages(conversation_id, direction, created_at)');
db.exec('CREATE INDEX IF NOT EXISTS idx_msg_dir_time ON messages(direction, created_at)');

/* ---- what counts: first messages = sent by the connector to a person who had not written in the 24 hours before */
const real = DEMO ? '1=1' : "(m.wa_id IS NULL OR m.wa_id NOT LIKE 'DEMO%')";
const FIRST = `FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts ct ON ct.id=cv.contact_id
  WHERE m.direction='out' AND cv.account_id=@id AND ct.jid NOT LIKE '%@g.us' AND ${real}
  AND (m.meta IS NULL OR json_extract(m.meta, '$.source') IS NOT 'phone')
  AND NOT EXISTS (SELECT 1 FROM messages i WHERE i.conversation_id=m.conversation_id AND i.direction='in'
    AND i.created_at <= m.created_at AND i.created_at > datetime(m.created_at, '-1 day'))`;
const q = (sql) => { const st = db.prepare(sql); return (p) => st.get(p); };
const qPeople = q(`SELECT COUNT(DISTINCT m.conversation_id) n ${FIRST} AND m.status!='failed' AND m.created_at >= datetime('now', @since)`);
const qDelivered = q(`SELECT COUNT(DISTINCT m.conversation_id) n ${FIRST} AND m.status IN ('delivered','read') AND m.created_at >= datetime('now', @since)`);
const qSample = q(`SELECT COUNT(*) n, SUM(CASE WHEN m.status IN ('delivered','read') THEN 0 ELSE 1 END) bad ${FIRST}
  AND m.created_at >= datetime('now', '-7 days') AND m.created_at <= datetime('now', '-6 hours')`);
const qStops = q(`SELECT COUNT(DISTINCT m.conversation_id) n FROM messages m JOIN conversations cv ON cv.id=m.conversation_id
  WHERE m.direction='in' AND cv.account_id=@id AND m.created_at >= datetime('now', '-7 days') AND ${real}
  AND upper(replace(replace(trim(m.body), ' ', ''), '-', '')) IN ('STOP','STOPALL','UNSUBSCRIBE','OPTOUT')`);
const qHour = q(`SELECT COUNT(*) n FROM messages m JOIN conversations cv ON cv.id=m.conversation_id
  WHERE m.direction='out' AND m.status!='failed' AND cv.account_id=@id AND m.created_at >= datetime('now', '-1 hour') AND ${real}
  AND (m.meta IS NULL OR json_extract(m.meta, '$.source') IS NOT 'phone')`);
// is this person free to message without using the limit? (wrote in the last 24 hours, or already counted today)
const qWindow = q(`SELECT 1 x FROM messages m JOIN conversations cv ON cv.id=m.conversation_id JOIN contacts ct ON ct.id=cv.contact_id
  WHERE cv.account_id=@id AND ct.jid=@jid AND m.direction='in' AND m.created_at > datetime('now', '-1 day') LIMIT 1`);
const qCounted = q(`SELECT 1 x ${FIRST} AND ct.jid=@jid AND m.status!='failed' AND m.created_at >= datetime('now', '-1 day') LIMIT 1`);

/* ---- settings */
function own() {
  const l = settings.get('limits');
  // older installs saved perDay (all messages, default 250); a value other than the old default becomes the admin's own cap
  const cap = l.newPerDay !== undefined ? Number(l.newPerDay) : Number(l.perDay) && Number(l.perDay) !== 250 ? Number(l.perDay) : 0;
  return { gapSeconds: Math.max(0, Number(l.gapSeconds) || 0), perHour: Math.max(0, Number(l.perHour) || 0), newPerDay: Math.max(0, Math.floor(cap) || 0), campaigns: l.campaigns !== false };
}

/* ---- tier and quality per number */
function row(id) {
  let r = db.prepare('SELECT * FROM wa_limits WHERE account_id=?').get(id);
  if (!r) { db.prepare('INSERT INTO wa_limits (account_id, tier) VALUES (?, ?)').run(id, TIERS[0]); r = db.prepare('SELECT * FROM wa_limits WHERE account_id=?').get(id); }
  return r;
}

function quality(id) {
  const s = qSample({ id }); const people = qPeople({ id, since: '-7 days' }).n; const stops = qStops({ id }).n;
  const undelivered = s.n ? (s.bad || 0) / s.n : 0; const stop = people ? stops / people : 0;
  const out = { undelivered: Math.round(undelivered * 100), stop: Math.round(stop * 100), sample: s.n, stops };
  if (s.n < QUALITY_MIN_SAMPLE) return { level: 'high', ...out, note: 'Not enough messages yet to judge' };
  const fits = (t) => undelivered < t.undelivered && stop < t.stop;
  return { level: fits(QUALITY.high) ? 'high' : fits(QUALITY.medium) ? 'medium' : 'low', ...out };
}

const at = (iso) => (iso ? new Date(iso.replace(' ', 'T') + (iso.endsWith('Z') ? '' : 'Z')).getTime() : 0);
/** Look at the last days and move the number up or down a tier when Meta's rules say so. Returns the row. */
function evaluate(id, now = Date.now()) {
  const r = row(id); const qa = quality(id);
  let tier = TIERS.includes(r.tier) ? r.tier : TIERS[0]; let changed = r.changed_at; let lowSince = r.low_since; let event = null;
  const iso = new Date(now).toISOString();
  if (qa.level === 'low') {
    lowSince = lowSince || iso;
    if (now - at(lowSince) >= 7 * DAY && tier > TIERS[0]) { tier = TIERS[TIERS.indexOf(tier) - 1]; changed = iso; lowSince = iso; event = 'down'; }
  } else lowSince = null;
  const next = TIERS[TIERS.indexOf(tier) + 1];
  if (!event && next && qa.level === 'high' && (!changed || now - at(changed) >= DAY)) {
    const ok = tier === TIERS[0] ? qDelivered({ id, since: '-30 days' }).n >= 2000 : qPeople({ id, since: '-7 days' }).n >= tier / 2;
    if (ok) { tier = next; changed = iso; event = 'up'; }
  }
  const history = JSON.parse(r.history || '[]');
  if (event) {
    history.push({ at: iso, tier, why: event === 'up' ? 'quality high and enough people reached' : 'quality low for 7 days' });
    try {
      const name = require('./accounts').get(id)?.name || `number ${id}`;
      require('./inbox').notify(null, event === 'up' ? `WhatsApp limit raised: ${name}` : `WhatsApp limit lowered: ${name}`,
        event === 'up' ? `${name} may now message ${tier.toLocaleString('en-IN')} new people a day.` : `Too many messages were not delivered or people replied STOP. ${name} may now message ${tier.toLocaleString('en-IN')} new people a day.`);
    } catch { /* notification is a nice-to-have */ }
  }
  db.prepare('UPDATE wa_limits SET tier=?, changed_at=?, low_since=?, quality=?, checked_at=?, history=? WHERE account_id=?')
    .run(tier, changed, lowSince, JSON.stringify(qa), iso, JSON.stringify(history.slice(-20)), id);
  return { ...r, tier, changed_at: changed, low_since: lowSince, quality: qa, history };
}
const current = (id) => { const r = row(id); return Date.now() - at(r.checked_at) > 3600000 ? evaluate(id) : { ...r, quality: JSON.parse(r.quality || 'null') || quality(id) }; };

/* ---- status and checks */
function status(id) {
  const o = own(); const r = current(id);
  const perDay = o.newPerDay ? Math.min(o.newPerDay, r.tier) : r.tier;
  const next = TIERS[TIERS.indexOf(r.tier) + 1];
  return {
    ...o, accountId: id, tier: r.tier, perDay, day: qPeople({ id, since: '-1 day' }).n, hour: qHour({ id }).n,
    quality: r.quality, nextTier: next || null,
    nextNeeds: !next ? null : r.tier === TIERS[0]
      ? { what: 'people reached in 30 days', have: qDelivered({ id, since: '-30 days' }).n, need: 2000 }
      : { what: 'people messaged first in 7 days', have: qPeople({ id, since: '-7 days' }).n, need: r.tier / 2 },
    changedAt: r.changed_at, lowSince: r.low_since,
  };
}

const err = (msg) => Object.assign(new Error(msg), { code: 'LIMIT' });
/** Throws (code LIMIT) when this number may not send to this person now. Without a person: is today's new-contact limit full? */
function check(id, jid) {
  const s = status(id);
  if (s.perHour > 0 && s.hour >= s.perHour) throw err(`Hourly WhatsApp limit reached: ${s.hour} of ${s.perHour} messages in the last hour. The rest are sent automatically after a short wait.`);
  if (jid && (jid.endsWith('@g.us') || qWindow({ id, jid }) || qCounted({ id, jid }))) return s;
  if (s.day >= s.perDay) {
    throw err(`Daily WhatsApp limit reached: ${s.day} of ${s.perDay.toLocaleString('en-IN')} new people messaged in the last 24 hours (WhatsApp's limit for this number${s.newPerDay && s.newPerDay < s.tier ? ', lowered by your setting' : ''}). Customers who wrote to you in the last 24 hours can still be messaged. The rest go out automatically when the limit resets; the limit rises as the number builds a good record.`);
  }
  return s;
}

/** Campaigns may run from this number? Returns null, or the reason they wait. */
function campaignBlock(id) {
  if (!own().campaigns) return 'Campaigns are switched off (dashboard > Automation > Sending limits).';
  const qa = current(id).quality;
  if (qa?.level === 'low') return `Paused: message quality of this number is low (${qa.undelivered}% not delivered, ${qa.stop}% replied STOP in 7 days). Campaigns continue when quality improves.`;
  return null;
}

let timer = null;
function start() {
  const run = () => { for (const a of require('./accounts').list()) { try { evaluate(a.id); } catch (e) { console.error('[limits]', e.message); } } };
  setTimeout(run, 30000).unref?.();
  timer = setInterval(run, 3600000); timer.unref?.();
}

module.exports = { TIERS, QUALITY, own, status, check, evaluate, quality, campaignBlock, start };
