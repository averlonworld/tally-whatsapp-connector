/**
 * Subscription licensing through Licentic (https://dashboard.licentic.org).
 *
 * This is the only way to pay: the connector's Licentic product code is built in (LICENTIC_PRODUCT in .env overrides it).
 * Without a product nothing can be sent ("subscription not set up"). Safe mode (WA_MOCK=true) only simulates WhatsApp,
 * so it does not check the subscription. The customer signs in with their own Licentic customer account (a free-plan form shows only if
 * LICENTIC_FREE_PLAN is set), so no Licentic organization API key is ever stored on the customer's PC: the connector only
 * reads that customer's own licences (GET /api/renewal/my-licenses, plus /api/license/own-licenses for licences assigned by hand).
 *
 * One plan per TallyPrime serial number, priced per user, with WhatsApp numbers as an add-on:
 *  - The main plan's quantity (Licentic maxLimits "user-limit", chosen at checkout; 1 when not set) is the number of
 *    dashboard users (admin and team members who sign in). Admins come first, then the oldest members; members beyond
 *    the paid users cannot sign in, and no member can be added or re-enabled beyond them.
 *  - The main plan includes 1 WhatsApp number (INCLUDED_NUMBERS). More numbers are bought as a separate Licentic plan whose name
 *    contains "number" (e.g. "Extra WhatsApp number"; LICENTIC_NUMBERS_PLAN in .env names it exactly). Its quantity
 *    is the number of extra numbers; every active add-on licence of this account (not bound to another Tally serial)
 *    counts. The main number and the numbers added first use the paid places; numbers beyond them are paused.
 * Every company of that serial is covered.
 * The first time the plan is active with Tally running, it is bound to Tally's serial number (kept per licence key, also
 * after signing out); on a Tally with another serial it does not work ("each Tally serial needs its own plan").
 *
 * When the subscription has ended (or cannot be verified for 72 hours), WhatsApp is paused: messages are refused,
 * the WhatsApp session is disconnected (kept linked, no new QR needed) and the dashboard and Tally show "buy a plan".
 * After renewing, "Check again" (or the 6-hourly check) resumes everything.
 */
const settings = require('./settings');
const inbox = require('./inbox');

const URL_ = (process.env.LICENTIC_URL || 'https://dashboard.licentic.org').replace(/\/+$/, '');
// This connector's product in Licentic (code from its Products page). Built in, so every install checks the right
// product without extra setup; LICENTIC_PRODUCT in .env overrides it (e.g. a test product in a Licentic sandbox).
const DEFAULT_PRODUCT = 'TALLY-WHATSAPP-CONNECTOR_UFPP';
const PRODUCT = (process.env.LICENTIC_PRODUCT || DEFAULT_PRODUCT).trim(); // product code (pricing, sign-up)
const PRODUCT_NAME = (process.env.LICENTIC_PRODUCT_NAME || '').trim(); // product name as on the licence
const FREE_PLAN = (process.env.LICENTIC_FREE_PLAN || '').trim(); // empty = no free plan (paid subscription only)
// add-on plan for extra WhatsApp numbers: its exact name, else any plan whose name contains "number"
const NUMBERS_PLAN = (process.env.LICENTIC_NUMBERS_PLAN || '').trim().toLowerCase();
const isNumbersPlan = (name) => { const n = String(name || '').trim().toLowerCase(); return !!n && (NUMBERS_PLAN ? n === NUMBERS_PLAN : /number/.test(n)); };
const INCLUDED_NUMBERS = 1; // WhatsApp numbers included in the main (per-user) plan
const TENANT = process.env.LICENTIC_TENANT || '';
const GRACE_MS = 72 * 3600 * 1000; // offline tolerance since the last successful check
const KEY = 'licentic'; // stored outside settings.DEFAULTS so tokens never reach the dashboard's settings feed

const SAFE = String(process.env.WA_MOCK).toLowerCase() === 'true'; // simulated WhatsApp: nothing is really sent
const configured = () => !!PRODUCT;
const load = () => { try { return JSON.parse(settings.raw(KEY) || '{}'); } catch { return {}; } };
const store = (s) => { settings.setRaw(KEY, JSON.stringify(s)); return s; };

async function call(method, path, body, token) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(URL_ + path, {
      method, signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.message || data.error?.message || `Licentic answered ${res.status}`), { status: res.status, code: data.code || data.error?.code });
    // the refresh token comes as a cookie for browsers; API clients keep it from the header
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
    const rt = cookies.map((c) => /(?:^|,\s*)refreshToken=([^;]+)/.exec(c)?.[1]).find(Boolean);
    return { ...data, _refreshToken: rt ? decodeURIComponent(rt) : undefined };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Licentic did not answer. Check the internet connection.');
    if (!e.status) throw new Error(`Cannot reach Licentic (${e.cause?.code || e.message}). Check the internet connection.`);
    throw e;
  } finally { clearTimeout(t); }
}

/* ---------------------------------------------------------------- account */
async function login(email, password, mfaCode, mfaToken) {
  const r = mfaToken
    ? await call('POST', '/api/user/login/mfa', { mfaToken, code: mfaCode })
    : await call('POST', '/api/user/login', { email: String(email).trim().toLowerCase(), password, role: 'customer', ...(TENANT ? { tenant: TENANT } : {}) });
  if (r.mfaRequired) return { mfaRequired: true, mfaToken: r.mfaToken };
  const s = load();
  store({ ...s, email: r.user?.email || email || s.email, name: r.user?.name || s.name || '', token: r.token, refreshToken: r._refreshToken || s.refreshToken || '', signedInAt: new Date().toISOString() });
  return check({ force: true });
}

/** Free plan from inside the connector: Licentic creates the account and emails a link to set the password */
async function register({ name, mobile, email }) {
  if (!configured()) throw new Error(NOT_SET_UP);
  if (!FREE_PLAN) throw new Error('There is no free plan. Buy a subscription below, then sign in with the account Licentic emails you.');
  const r = await call('POST', '/api/external/register', { name, mobile, email: String(email).trim().toLowerCase(), productId: PRODUCT, plan: FREE_PLAN });
  const s = load();
  const l = r.license || {};
  store({ ...s, email: r.user?.email || email, name, token: '', refreshToken: '', licenseKey: l.licenseKey || '', plan: l.plan || FREE_PLAN, status: l.status || 'active',
    endDate: l.endDate || '', lastOk: new Date().toISOString(), message: r.message || '' });
  await check({ force: true }).catch(() => {});
  return { message: r.message || 'Registered. Check your email to set a password.', emailSent: r.emailSent };
}

async function logout() {
  const s = load();
  if (s.refreshToken) await call('POST', '/api/user/logout', { refreshToken: s.refreshToken }, s.token).catch(() => {});
  store({});
  return check({ force: true });
}

async function refresh(s) {
  if (!s.refreshToken) throw Object.assign(new Error('Please sign in to Licentic again.'), { status: 401 });
  const r = await call('POST', '/api/user/refresh', { refreshToken: s.refreshToken });
  return store({ ...s, token: r.token, refreshToken: r._refreshToken || s.refreshToken });
}

/* ---------------------------------------------------------------- licence state */
const matchesProduct = (l) => {
  const p = String(l.product || '').toLowerCase();
  if (PRODUCT_NAME) return p === PRODUCT_NAME.toLowerCase();
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const code = norm(PRODUCT.replace(/_[A-Za-z0-9]{3,5}$/, '')); // TALLY-WHATSAPP-CONNECTOR_NDPH -> "tallywhatsappconnector"
  // A product id (not a code) is matched by this product's own name only: other WhatsApp products of the same
  // seller (e.g. "Averlon WhatsApp Connector" for Bitrix24) must not unlock this connector.
  return norm(p) === (/^[a-f0-9]{24}$/i.test(PRODUCT) ? 'tallywhatsappconnector' : code);
};

let checking = null;
let lastActive = null;
function check({ force = false } = {}) {
  if (!configured()) { applyState(); return Promise.resolve(status()); }
  if (checking && !force) return checking;
  checking = (async () => {
    let s = load();
    if (s.token || s.refreshToken) {
      try {
        let r;
        try { r = await call('GET', '/api/renewal/my-licenses', null, s.token); } catch (e) {
          if (e.status !== 401) throw e;
          s = await refresh(s);
          r = await call('GET', '/api/renewal/my-licenses', null, s.token);
        }
        // my-licenses lists only licences bought at checkout; own-licenses also has the ones the seller assigned by hand
        let ownOk = true;
        const own = await call('GET', '/api/license/own-licenses', null, s.token).catch(() => { ownOk = false; return {}; });
        const ownList = own.licenses || own.data?.licenses || [];
        const bought = [...(r.licenses?.active || []), ...(r.licenses?.expiringSoon || []), ...(r.licenses?.expired || [])];
        const keys = new Set(bought.map((l) => l.licenseKey).filter(Boolean));
        const assigned = ownList.filter((l) => !l.licenseKey || !keys.has(l.licenseKey)).map((l) => ({
          product: l.productId?.name || '', licenseType: l.licenseTypeId?.name || '', licenseKey: l.licenseKey || '', status: l.status,
          endDate: l.endDate, autoRenewEnabled: !!l.autoRenew?.enabled }));
        const mineAll = [...bought, ...assigned].filter((l) => l.endDate && matchesProduct(l));
        const all = mineAll.filter((l) => !isNumbersPlan(l.licenseType)); // the main (per-user) plan
        const addonList = mineAll.filter((l) => isNumbersPlan(l.licenseType)); // extra WhatsApp numbers
        all.sort((a, b) => (a.status === 'active') - (b.status === 'active') || new Date(a.endDate) - new Date(b.endDate));
        // one plan per Tally serial: prefer the active licence already bound to this Tally's serial, then one not bound yet
        const cur = currentSerial(); const bound = bindings();
        const usable = (l) => l.status === 'active' && new Date(l.endDate) > new Date();
        const mine = cur && all.filter(usable).find((l) => l.licenseKey && bound[l.licenseKey] === cur);
        const free = all.filter(usable).find((l) => !l.licenseKey || !bound[l.licenseKey]);
        const best = mine || (cur ? free : null) || all.pop();
        // users this licence pays for (the full licence from own-licenses carries maxLimits)
        const fullOf = (l) => (l?.licenseKey ? ownList.find((x) => x.licenseKey === l.licenseKey) : null);
        // own-licenses not answered this time (network): keep the counts last read for the same licences, never drop to 1
        const prev = load();
        const same = !ownOk && prev.licenseKey && prev.licenseKey === best?.licenseKey;
        const users = same && Number(prev.users) > 0 ? Number(prev.users) : numbersOf(fullOf(best) || best);
        // extra-number add-ons usable here: unbound, or bound to this Tally (or to the main plan's Tally when Tally is not open)
        const target = cur || (best?.licenseKey ? bound[best.licenseKey] : '') || '';
        const prevAddons = Array.isArray(prev.addons) ? prev.addons : [];
        const addons = addonList.filter(usable).filter((l) => !l.licenseKey || !bound[l.licenseKey] || !target || bound[l.licenseKey] === target).map((l) => {
          const old = prevAddons.find((a) => a.key && a.key === l.licenseKey);
          return { key: l.licenseKey || '', plan: l.licenseType || '', endDate: l.endDate, count: !ownOk && old ? old.count : numbersOf(fullOf(l) || l) };
        });
        s = store({ ...prev, plan: best?.licenseType || '', status: best ? best.status : 'none', endDate: best?.endDate || '', licenseKey: best?.licenseKey || '',
          users, addons, numbers: undefined,
          autoRenew: !!best?.autoRenewEnabled, lastOk: new Date().toISOString(), lastCheck: new Date().toISOString(), message: best ? '' : 'No subscription for this product on your account yet.' });
      } catch (e) {
        s = store({ ...load(), lastCheck: new Date().toISOString(), message: e.status === 401 ? 'Your Licentic sign-in has expired. Please sign in again.' : e.message });
      }
    }
    bindSerial();
    applyState();
    return status();
  })().finally(() => { checking = null; });
  return checking;
}

/** Quantity of a licence: Licentic's user limit (users on the main plan, extra numbers on the add-on), at least 1 */
function numbersOf(l) {
  const m = l?.maxLimits || {};
  for (const k of ['user-limit', 'users', 'user']) { const v = Number(m instanceof Map ? m.get(k) : m[k]); if (v > 0) return Math.floor(v); }
  return 1;
}
/** Numbers set up in the connector, in the order they get the paid places: main number first, then oldest */
const numberOrder = () => require('./accounts').list().map((a) => a.id);
/** Extra numbers from add-on licences still running */
const extraNumbers = (s = load()) => (Array.isArray(s.addons) ? s.addons : []).filter((a) => a.endDate && new Date(a.endDate) > new Date()).reduce((n, a) => n + (Number(a.count) || 0), 0);
/** Paid WhatsApp numbers: the included one plus add-ons (Infinity in safe mode, where nothing is checked).
 *  A state saved before per-user pricing (numbers, no users) keeps its old count until the next check. */
const paidNumbers = (s = load()) => (SAFE ? Infinity : s.users === undefined && Number(s.numbers) > 0 ? Number(s.numbers) : INCLUDED_NUMBERS + extraNumbers(s));
/** Paid dashboard users (Infinity in safe mode, or before any plan was read) */
const paidUsers = (s = load()) => (SAFE || !(Number(s.users) > 0) ? Infinity : Math.floor(Number(s.users)));
/** Why this WhatsApp number cannot be used although the plan is active (beyond the numbers paid for), else null */
function numberLimit(accountId) {
  const paid = paidNumbers(); if (!Number.isFinite(paid)) return null;
  const pos = numberOrder().indexOf(Number(accountId));
  if (pos < 0 || pos < paid) return null;
  return `Your plan pays for ${paid} WhatsApp number${paid === 1 ? '' : 's'} and this is number ${pos + 1}. Add WhatsApp numbers to your plan (Subscription > Add WhatsApp numbers), or remove a number you no longer use.`;
}
/* ---- Users: admins first, then the oldest members, take the paid places */
const userOrder = () => require('./db').prepare("SELECT id FROM users WHERE active=1 ORDER BY role='admin' DESC, id").all().map((u) => u.id);
/** Why this dashboard login cannot be used (beyond the users the plan pays for), else null */
function userLimit(userId) {
  const paid = paidUsers(); if (!Number.isFinite(paid)) return null;
  const pos = userOrder().indexOf(Number(userId));
  if (pos < 0 || pos < paid) return null;
  return `Your company's plan pays for ${paid} user${paid === 1 ? '' : 's'} and this login is not one of them. Ask your admin to add users to the plan (Subscription > Add users).`;
}
/** Throws when one more active user does not fit in the plan */
function assertUserSeat() {
  const paid = paidUsers(); if (!Number.isFinite(paid)) return;
  const used = userOrder().length;
  if (used >= paid) throw Object.assign(new Error(`Your plan pays for ${paid} user${paid === 1 ? '' : 's'} and ${used === 1 ? 'it is' : `all ${used} are`} in use. Add users to the plan (Subscription > Add users), or disable a member first.`), { status: 402 });
}

/* ---- Tally serial binding: { licenseKey: serial } in settings raw 'licenceSerials' (not cleared by signing out) */
const currentSerial = () => require('./companies').serialInfo().serial;
const bindings = () => { try { return JSON.parse(settings.raw('licenceSerials') || '{}'); } catch { return {}; } };
const boundSerial = (s = load()) => (s.licenseKey ? bindings()[s.licenseKey] || '' : '');
/** The plan is active and Tally is running with a serial: bind the plan to that serial (once) */
function bindSerial() {
  const s = load(); const cur = currentSerial();
  if (!cur || !s.licenseKey || SAFE) return;
  if (s.status !== 'active' || !s.endDate || new Date(s.endDate) <= new Date()) return;
  const b = bindings(); const add = {};
  if (!b[s.licenseKey]) add[s.licenseKey] = cur;
  // extra-number add-ons go with the main plan's Tally
  const target = b[s.licenseKey] || cur;
  for (const a of Array.isArray(s.addons) ? s.addons : []) if (a.key && !b[a.key] && target === cur) add[a.key] = cur;
  if (!Object.keys(add).length) return;
  settings.setRaw('licenceSerials', JSON.stringify({ ...b, ...add }));
  console.log(`[licence] plan bound to Tally serial ${cur}`);
}
const maskSn = (x) => (x ? String(x).replace(/.(?=.{3})/g, '•') : '');

function evaluate(s = load()) {
  if (SAFE) return { active: true, reason: 'SAFE_MODE' };
  if (!configured()) return { active: false, reason: 'NOT_SET_UP' };
  if (!s.email) return { active: false, reason: 'NO_ACCOUNT' };
  if (!s.endDate) return { active: false, reason: 'NO_PLAN' };
  if (s.status && !['active'].includes(s.status)) return { active: false, reason: String(s.status).toUpperCase() };
  if (new Date(s.endDate) <= new Date()) return { active: false, reason: 'EXPIRED' };
  if (!s.lastOk || Date.now() - new Date(s.lastOk).getTime() > GRACE_MS) return { active: false, reason: 'UNVERIFIED' };
  const b = boundSerial(s); const cur = currentSerial();
  if (b && cur && b !== cur) return { active: false, reason: 'OTHER_SERIAL' };
  return { active: true, reason: '' };
}

const NOT_SET_UP = 'Subscriptions are not set up on this connector yet (LICENTIC_PRODUCT in the .env file). Contact your Tally WhatsApp Connector provider.';
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

function status() {
  const s = load();
  const e = evaluate(s);
  const daysLeft = s.endDate ? Math.ceil((new Date(s.endDate) - Date.now()) / 86400000) : null;
  const text = {
    NOT_SET_UP,
    NO_ACCOUNT: FREE_PLAN ? 'Sign in with your Licentic account or start the free plan.' : 'Buy a subscription, then sign in with your Licentic account.',
    NO_PLAN: 'No active plan. Buy a plan to start sending on WhatsApp.',
    EXPIRED: `Your plan${s.plan ? ` (${s.plan})` : ''} ended on ${fmt(s.endDate)}. Buy or renew a plan to send on WhatsApp again.`,
    UNVERIFIED: (s.token || s.refreshToken)
      ? 'The subscription could not be checked for 3 days. Connect to the internet and press "Check again".'
      : 'Set your Licentic password from the email we sent, then sign in here to keep your plan verified.',
    OTHER_SERIAL: `This plan is for the Tally with serial number ${maskSn(boundSerial(s))}, but this Tally has serial ${maskSn(currentSerial())}. One plan covers one Tally serial number with all its companies: buy a plan for this Tally, or contact support to move the plan.`,
    SUSPENDED: 'Your subscription is suspended. Contact support.', REVOKED: 'Your subscription was cancelled. Buy a plan to continue.',
  }[e.reason] || (e.active ? '' : 'Your subscription is not active. Buy a plan to continue.');
  return {
    configured: configured(), safeMode: SAFE, active: e.active, reason: e.reason, message: text, notice: s.message || '',
    email: s.email || '', name: s.name || '', signedIn: !!(s.token || s.refreshToken), plan: s.plan || '', status: s.status || '',
    endDate: s.endDate || '', endText: fmt(s.endDate), daysLeft, expiringSoon: e.active && daysLeft !== null && daysLeft <= 7,
    licenseKey: s.licenseKey ? s.licenseKey.replace(/.(?=.{4})/g, '•') : '', autoRenew: !!s.autoRenew, lastCheck: s.lastCheck || '',
    portalUrl: URL_, product: PRODUCT, freePlan: !!FREE_PLAN,
    // one plan per Tally serial, priced per user; WhatsApp numbers: one included, more as an add-on
    tallySerial: currentSerial(), boundSerial: boundSerial(s),
    users: Number.isFinite(paidUsers(s)) ? paidUsers(s) : null, usersUsed: userOrder().length,
    numbers: Number.isFinite(paidNumbers(s)) ? paidNumbers(s) : null, numbersUsed: numberOrder().length,
    includedNumbers: INCLUDED_NUMBERS, extraNumbers: extraNumbers(s),
  };
}

/** Pause / resume WhatsApp when the subscription state changes */
function applyState() {
  bindSerial();
  const st = status();
  const wa = require('./whatsapp');
  if (lastActive === st.active) { if (st.active) wa.syncSeats(); return; } // numbers added
  const was = lastActive; lastActive = st.active;
  if (!st.active) { wa.suspend(st.message); if (was === true) inbox.notify(null, 'Subscription ended – WhatsApp paused', st.message); }
  else { wa.resume(); setTimeout(() => require('./tdl').worker(), 8000); if (was === false) inbox.notify(null, 'Subscription active', `WhatsApp is back on. Plan ${st.plan}, valid till ${st.endText}.`); }
  inbox.emit('license', st);
}

/** Throws (code LICENSE) when sending is not allowed */
function assertActive() {
  const st = status();
  if (!st.active) throw Object.assign(new Error(`WhatsApp is paused: ${st.message}`), { code: 'LICENSE' });
}

/** Plans for the "Buy plan" screen (Licentic's public pricing feed, each with its checkout link) */
async function plans() {
  if (!configured()) return [];
  const r = await call('GET', `/api/public/pricing/${encodeURIComponent(PRODUCT)}`);
  // A fixed-length plan (fixedDays) has one price for its whole term: Licentic's checkout offers only its "monthly" cycle, labelled
  // with the term, so that is the price shown and the checkout link carries no cycle (a cycle=yearly link would charge 12 terms).
  return (r.plans || r.data?.plans || []).filter((p) => p.available !== false).map((p) => {
    const cycles = p.cycles || p.billing || {};
    const fixedDays = Number(p.fixedDays) || 0;
    const link = p.checkoutUrl || (p.licenseId ? `${URL_}/buy/${p.licenseId}` : '');
    return { name: p.name || p.plan, price: p.unitPrice, numbersAddon: isNumbersPlan(p.name || p.plan) || /number/i.test(p.usersUnit || ''), users: p.users, unit: p.usersUnit || '', unitLabel: p.usersLabel || '', free: !!p.free,
      features: p.features || [], fixedDays, term: fixedDays ? cycles.monthly || null : null, cycles: fixedDays ? {} : cycles,
      checkoutUrl: !link || fixedDays || /[?&]cycle=/.test(link) ? link : `${link}${link.includes('?') ? '&' : '?'}cycle=yearly` };
  });
}

/** Support ticket into Licentic's Customer Support inbox (source TALLY); public endpoint, no API key */
async function submitTicket({ fullName, email, phoneNumber, companyName, inquiryType, subject, message }) {
  const r = await call('POST', `/api/customer-support${TENANT ? `?tenant=${encodeURIComponent(TENANT)}` : ''}`,
    { fullName, email, phoneNumber, companyName, inquiryType, subject, message, source: 'TALLY' });
  return r.data || r;
}

/** Call Licentic as the signed-in customer (renews the sign-in once when it has expired) */
async function asCustomer(method, path, body) {
  let s = load();
  if (!s.token && !s.refreshToken) throw Object.assign(new Error('Sign in to Licentic on the Subscription page to see replies.'), { code: 'NO_SIGNIN' });
  try { return await call(method, path, body, s.token); } catch (e) {
    if (e.status !== 401) throw e;
    s = await refresh(s);
    return call(method, path, body, s.token);
  }
}

/** Licentic help desk conversation -> replies (its first customer message is the ticket text itself) */
const toReplies = (messages = []) => messages
  .filter((m, i) => !(i === 0 && m.from === 'customer'))
  .map((m) => ({ from: m.from === 'customer' ? 'CUSTOMER' : m.from === 'system' ? 'SYSTEM' : 'SUPPORT', name: m.name || '', message: m.body || '', createdAt: m.at }));

/**
 * Status and replies of this connector's tickets from Licentic's help desk (/api/support: the signed-in
 * customer's own tickets, matched by account or email). New answers from support raise a notification.
 */
async function syncTickets() {
  const db = require('./db');
  const local = db.prepare("SELECT id, remote_id, subject, status, replies, updated_at FROM tickets WHERE remote_id IS NOT NULL AND remote_id != '' ORDER BY id DESC LIMIT 100").all();
  if (!local.length || !status().signedIn) return { synced: 0 };
  const list = await asCustomer('GET', '/api/support/tickets?limit=100');
  const byId = Object.fromEntries((list.tickets || []).map((t) => [String(t.id), t]));
  let synced = 0;
  for (const t of local) {
    const remote = byId[t.remote_id];
    if (!remote) continue;
    if (remote.status === t.status && String(remote.updatedAt || '') === String(t.updated_at || '')) continue; // nothing new
    const d = await asCustomer('GET', `/api/support/tickets/${encodeURIComponent(t.remote_id)}`);
    const replies = toReplies(d.messages);
    const support = (list_) => list_.filter((x) => x.from === 'SUPPORT');
    const before = support(JSON.parse(t.replies || '[]')).length;
    db.prepare('UPDATE tickets SET status=?, replies=?, updated_at=?, ref=? WHERE id=?')
      .run(remote.status, JSON.stringify(replies), remote.updatedAt || null, remote.reference || null, t.id);
    if (support(replies).length > before) inbox.notify(null, 'Support replied', `"${t.subject}": ${String(support(replies).pop().message).slice(0, 160)}`);
    synced++;
  }
  return { synced };
}

/** Follow-up from the customer on one of their tickets */
async function replyTicket(remoteId, message) {
  const d = await asCustomer('POST', `/api/support/tickets/${encodeURIComponent(remoteId)}/messages`, { message });
  return { status: d.ticket?.status, updatedAt: d.ticket?.updatedAt, replies: toReplies(d.messages) };
}

let warnedDay = '';
function start() {
  applyState();
  if (!configured()) console.warn('  Subscription: LICENTIC_PRODUCT is not set in .env, so WhatsApp sending is paused.');
  setTimeout(() => check().catch(() => {}), 4000);
  setInterval(() => {
    check().catch(() => {});
    const st = status();
    const day = new Date().toDateString();
    if (st.expiringSoon && warnedDay !== day) { warnedDay = day; inbox.notify(null, 'Subscription ending soon', `Your plan ${st.plan} ends on ${st.endText} (${st.daysLeft} day(s)). Renew to keep WhatsApp running.`); }
  }, 6 * 3600 * 1000);
  setInterval(applyState, 60 * 1000); // an end date passing while running
  setInterval(() => syncTickets().catch(() => {}), 30 * 60 * 1000); // support replies
}

module.exports = { numberLimit, userLimit, assertUserSeat, applyState, configured, start, check, status, login, register, logout, plans, submitTicket, syncTickets, replyTicket, assertActive, portal: () => URL_ };
