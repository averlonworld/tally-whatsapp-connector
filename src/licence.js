/**
 * Subscription licensing through Licentic (https://dashboard.licentic.org).
 *
 * This is the only way to pay: the connector's Licentic product code is built in (LICENTIC_PRODUCT in .env overrides it).
 * Without a product nothing can be sent ("subscription not set up"). Safe mode (WA_MOCK=true) only simulates WhatsApp,
 * so it does not check the subscription. The customer signs in with their own Licentic customer account (a free-plan form shows only if
 * LICENTIC_FREE_PLAN is set), so no Licentic organization API key is ever stored on the customer's PC: the connector only
 * reads that customer's own licences (GET /api/renewal/my-licenses, plus /api/license/own-licenses for licences assigned by hand).
 *
 * One plan per TallyPrime serial number, priced per WhatsApp number, one licence per customer (Licentic allows one active
 * licence per customer and product: buying another plan replaces it, buying the same plan again is refused while it runs):
 *  - The plan's quantity (Licentic maxLimits "user-limit", chosen at checkout; 1 when not set) is the number of WhatsApp
 *    numbers. The main number and the numbers added first use the paid places; numbers beyond them are paused.
 *    Licentic's renewal charges the plan price for that quantity, so numbers carry over and are billed every year.
 *  - Dashboard users (admin and team members who sign in): each paid WhatsApp number includes one user
 *    (LICENTIC_USERS_PER_NUMBER), and the plan add-on "dashboard-users" adds the extra users bought (its limit counts
 *    the one included user, so extra = limit - 1). A licence that names a total user count (maxUsers / seats) gets at
 *    least that many. Admins come first, then the oldest members; members beyond it cannot sign in, and no member can
 *    be added or re-enabled beyond it.
 *  - More numbers or users are bought by the admin in the Licentic portal (Add more on the licence, paid online, priced
 *    for the days left): numbers raise "user-limit", users the plan add-on "dashboard-users". The next check picks it up.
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

const URL_ = (process.env.LICENTIC_URL || 'https://dashboard.licentic.org').replace(/\/+$/, ''); // public address: links for people
// Address the server itself calls (API only). On a server that also runs Licentic, its API container directly
// (e.g. http://lms-backend:4000 on the shared Docker network): the server's own public IP times out from a container.
const API_ = (process.env.LICENTIC_API_URL || URL_).replace(/\/+$/, '');
// This connector's product in Licentic (code from its Products page). Built in, so every install checks the right
// product without extra setup; LICENTIC_PRODUCT in .env overrides it (e.g. a test product in a Licentic sandbox).
const DEFAULT_PRODUCT = 'TALLY-WHATSAPP-CONNECTOR_UFPP';
const PRODUCT = (process.env.LICENTIC_PRODUCT || DEFAULT_PRODUCT).trim(); // product code (pricing, sign-up)
const PRODUCT_NAME = (process.env.LICENTIC_PRODUCT_NAME || '').trim(); // product name as on the licence
const FREE_PLAN = (process.env.LICENTIC_FREE_PLAN || '').trim(); // empty = no free plan (paid subscription only)
const INCLUDED_NUMBERS = 1; // the plan has at least one WhatsApp number
const INCLUDED_USERS = 1; // dashboard logins included in the plan (the "dashboard-users" add-on counts this one)
// dashboard logins included with each paid WhatsApp number ("₹2,400 per WhatsApp number per year, including one user")
const USERS_PER_NUMBER = Math.max(0, Math.floor(Number(process.env.LICENTIC_USERS_PER_NUMBER ?? 1)));
// fields of a licence that name the total number of users directly (a licence assigned by hand may use them)
const USER_TOTAL_FIELDS = ['maxUsers', 'max_users', 'userLimit', 'seats', 'maxSeats', 'totalUsers'];
// Licentic licence states in which the plan works
const ACTIVE_STATES = new Set(['active', 'trial', 'trialing']);
const normStatus = (x) => String(x || '').trim().toLowerCase();
const isActiveState = (x) => ACTIVE_STATES.has(normStatus(x));
const NUMBER_SLUGS = ['user-limit', 'whatsapp-numbers', 'whatsapp-number', 'whatsapp_numbers', 'numbers']; // WhatsApp numbers (checkout quantity first)
const USER_SLUGS = ['dashboard-users', 'dashboard-user', 'dashboard_users', 'team-users']; // total dashboard users allowed
// yearly list prices shown when Licentic's price list can't be read (Licentic's own prices win; Licentic charges)
const NUMBER_PRICE = Number(process.env.LICENTIC_NUMBER_PRICE) || 2400;
const USER_PRICE = Number(process.env.LICENTIC_USER_PRICE) || 500;
const TENANT = process.env.LICENTIC_TENANT || '';
const GRACE_MS = 72 * 3600 * 1000; // offline tolerance since the last successful check
const KEY = 'licentic'; // stored outside settings.DEFAULTS so tokens never reach the dashboard's settings feed

const SAFE = String(process.env.WA_MOCK).toLowerCase() === 'true'; // simulated WhatsApp: nothing is really sent
const configured = () => !!PRODUCT;
const load = () => { try { return JSON.parse(settings.raw(KEY) || '{}'); } catch { return {}; } };
const store = (s) => { settings.setRaw(KEY, JSON.stringify(s)); return s; };

/** One request to Licentic: the API address first; if it cannot be reached at all, once more on the public address */
async function call(method, path, body, token) {
  try { return await callAt(API_, method, path, body, token); } catch (e) {
    if (API_ === URL_ || e.status) throw e;
    console.warn(`[licence] ${API_} unreachable (${e.message}); trying ${URL_}`);
    return callAt(URL_, method, path, body, token);
  }
}
async function callAt(base, method, path, body, token) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(base + path, {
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
/* The licence owner: the Licentic account this connector's plan belongs to. Kept when signing out of Licentic, so only
   that account can sign in to the dashboard with its Licentic password (auth.js); set when an admin signs in to
   Licentic on the Subscription page, or when the owner first signs in to a new connector. */
const OWNER_KEY = 'licenceOwner';
const lower = (e) => String(e || '').trim().toLowerCase();
const owner = () => lower(settings.raw(OWNER_KEY) || load().email);
/** Licence owners set by the seller for this connector (LICENCE_OWNER in its .env, several separated by commas) */
const envOwners = () => String(process.env.LICENCE_OWNER || '').split(/[,;\s]+/).map(lower).filter(Boolean);
/** The licence key this connector's plan uses (empty when no plan was read) */
const linkedKey = () => load().licenseKey || '';
const setOwner = (email) => settings.setRaw(OWNER_KEY, lower(email));

/** Check a Licentic customer's email and password, and read their licences of this product, WITHOUT changing the
 *  account this connector is linked to. Returns { mfaRequired, mfaToken } when Licentic asks for a code. */
async function verifyCustomer({ email, password, code, mfaToken }) {
  if (!configured()) throw new Error(NOT_SET_UP);
  const r = mfaToken
    ? await call('POST', '/api/user/login/mfa', { mfaToken, code: String(code || '').trim() })
    : await call('POST', '/api/user/login', { email: lower(email), password, role: 'customer', ...(TENANT ? { tenant: TENANT } : {}) });
  if (r.mfaRequired) return { mfaRequired: true, mfaToken: r.mfaToken };
  if (!r.token) throw Object.assign(new Error('Licentic did not sign you in. Try again.'), { status: 401 });
  const sess = { email: lower(r.user?.email || email), name: r.user?.name || '', token: r.token, refreshToken: r._refreshToken || '', licences: [] };
  try { sess.licences = (await fetchLicences(r.token)).all; } catch (e) { sess.licenceError = e.message; }
  sess.usable = sess.licences.some(usable);
  return sess;
}

/** Link the connector to this verified Licentic session (and make its account the licence owner), then check the plan */
function adopt(sess) {
  const s = load();
  const same = lower(s.email) === sess.email;
  store({ ...(same ? s : {}), email: sess.email, name: sess.name || (same ? s.name : '') || '', token: sess.token, refreshToken: sess.refreshToken || (same ? s.refreshToken : '') || '', signedInAt: new Date().toISOString() });
  setOwner(sess.email);
  return check({ force: true });
}

/** Subscription page: an admin signs the connector in to their Licentic account */
async function login(email, password, mfaCode, mfaToken) {
  const sess = await verifyCustomer({ email, password, code: mfaCode, mfaToken });
  if (sess.mfaRequired) return sess;
  return adopt(sess);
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
  // a licence that names this product's code or id is this product's, whatever its display name
  const ids = [l.productCode, l.productId?.code, l.productId?.productCode, l.productId?._id, typeof l.productId === 'string' ? l.productId : '']
    .filter(Boolean).map((x) => String(x).trim().toLowerCase());
  if (ids.includes(PRODUCT.toLowerCase())) return true;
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

/** This product's licences on a Licentic customer account (token = that customer's sign-in) */
async function fetchLicences(token) {
  const r = await call('GET', '/api/renewal/my-licenses', null, token);
  // my-licenses lists only licences bought at checkout; own-licenses also has the ones the seller assigned by hand
  let ownOk = true;
  const own = await call('GET', '/api/license/own-licenses', null, token).catch(() => { ownOk = false; return {}; });
  const ownList = own.licenses || own.data?.licenses || (Array.isArray(own.data) ? own.data : []) || [];
  const bought = [...(r.licenses?.active || []), ...(r.licenses?.expiringSoon || []), ...(r.licenses?.expired || [])];
  const keys = new Set(bought.map((l) => l.licenseKey).filter(Boolean));
  const assigned = ownList.filter((l) => !l.licenseKey || !keys.has(l.licenseKey)).map((l) => ({
    product: l.productId?.name || l.product || '', productCode: l.productId?.code || l.productCode || '', productId: l.productId,
    licenseType: l.licenseTypeId?.name || l.licenseType || l.plan || '', licenseKey: l.licenseKey || '', status: l.status,
    endDate: l.endDate || l.expiresAt || l.expiryDate, autoRenewEnabled: !!l.autoRenew?.enabled,
    maxLimits: l.maxLimits, limits: l.limits, ...Object.fromEntries(USER_TOTAL_FIELDS.filter((k) => l[k] !== undefined).map((k) => [k, l[k]])) }));
  const all = [...bought, ...assigned].filter((l) => l.endDate && matchesProduct(l))
    .map((l) => ({ ...l, status: normStatus(l.status) || 'active' }));
  all.sort((a, b) => isActiveState(a.status) - isActiveState(b.status) || new Date(a.endDate) - new Date(b.endDate));
  return { all, ownList, ownOk };
}
const usable = (l) => isActiveState(l.status) && new Date(l.endDate) > new Date();

function check({ force = false } = {}) {
  if (!configured()) { applyState(); return Promise.resolve(status()); }
  if (checking && !force) return checking;
  checking = (async () => {
    let s = load();
    if (s.token || s.refreshToken) {
      try {
        let got;
        try { got = await fetchLicences(s.token); } catch (e) {
          if (e.status !== 401) throw e;
          s = await refresh(s);
          got = await fetchLicences(s.token);
        }
        const { all, ownList, ownOk } = got;
        // one plan per Tally serial: prefer the active licence already bound to this Tally's serial, then one not bound yet
        const cur = currentSerial(); const bound = bindings();
        const mine = cur && all.filter(usable).find((l) => l.licenseKey && bound[l.licenseKey] === cur);
        const free = all.filter(usable).find((l) => !l.licenseKey || !bound[l.licenseKey]);
        const best = mine || (cur ? free : null) || all.pop();
        // users and WhatsApp numbers this licence pays for (the full licence from own-licenses carries maxLimits;
        // the checkout list may carry them too: the higher count wins)
        const full = best?.licenseKey ? ownList.find((x) => x.licenseKey === best.licenseKey) : null;
        // own-licenses not answered this time (network): keep the counts last read for this same licence, never drop to 1
        const prev = load();
        const same = !ownOk && prev.licenseKey && prev.licenseKey === best?.licenseKey;
        const waNumbers = same && Number(prev.waNumbers) > 0 ? Number(prev.waNumbers) : Math.max(numbersOf(full), numbersOf(best));
        const users = same && Number(prev.users) > 0 ? Number(prev.users) : Math.max(usersOf(full, waNumbers), usersOf(best, waNumbers));
        s = store({ ...prev, plan: best?.licenseType || '', status: best ? best.status : 'none', endDate: best?.endDate || '', licenseKey: best?.licenseKey || '',
          users, waNumbers, numbers: undefined, addons: undefined,
          autoRenew: !!best?.autoRenewEnabled, lastOk: new Date().toISOString(), lastCheck: new Date().toISOString(), message: best ? '' : 'No subscription for this product on your account yet.' });
        if (best) console.log(`[licence] ${best.licenseType || 'plan'} ${best.status} till ${String(best.endDate).slice(0, 10)}: ${waNumbers} WhatsApp number(s), ${users} user(s)`);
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

/** A licence's limits as { slug: number }. Licentic sends maxLimits as an object; older or hand-made licences may send a
 *  Map, or a list of { slug|key|name|code, value|limit|max } (also under "limits"). Slugs are compared in lower case. */
function limitsOf(l) {
  const out = {};
  const put = (k, v) => { const n = Math.floor(Number(v)); if (k && Number.isFinite(n) && n > 0) out[String(k).trim().toLowerCase()] = Math.max(out[String(k).trim().toLowerCase()] || 0, n); };
  for (const m of [l?.maxLimits, l?.limits]) {
    if (!m) continue;
    if (m instanceof Map) for (const [k, v] of m) put(k, v);
    else if (Array.isArray(m)) for (const x of m) put(x?.slug ?? x?.key ?? x?.name ?? x?.code, x?.value ?? x?.limit ?? x?.max ?? x?.quantity);
    else if (typeof m === 'object') for (const [k, v] of Object.entries(m)) put(k, v && typeof v === 'object' ? v.value ?? v.limit ?? v.max : v);
  }
  return out;
}
const limitOf = (l, slugs) => { const m = limitsOf(l); return Math.max(0, ...slugs.map((k) => m[k] || 0)); };
/** WhatsApp numbers a licence pays for: Licentic's user limit (the quantity chosen at checkout), or a numbers limit when higher; at least 1 */
const numbersOf = (l) => Math.max(INCLUDED_NUMBERS, limitOf(l, NUMBER_SLUGS));
/** Dashboard users a licence pays for: one per paid WhatsApp number, plus the extra users of the "dashboard-users"
 *  add-on (its limit includes the one included user); at least a total named on the licence (maxUsers / seats) */
function usersOf(l, numbers = numbersOf(l)) {
  const extra = Math.max(0, limitOf(l, USER_SLUGS) - INCLUDED_USERS);
  const total = Math.max(0, ...USER_TOTAL_FIELDS.map((k) => Math.floor(Number(l?.[k]) || 0)));
  return Math.max(INCLUDED_USERS, numbers * USERS_PER_NUMBER + extra, total);
}
/** Numbers set up in the connector, in the order they get the paid places: main number first, then oldest */
const numberOrder = () => require('./accounts').list().map((a) => a.id);
/** Paid WhatsApp numbers (Infinity in safe mode, where nothing is checked).
 *  A state saved before per-user pricing (numbers, no users) keeps its old count until the next check. */
const paidNumbers = (s = load()) => (SAFE ? Infinity : s.users === undefined && Number(s.numbers) > 0 ? Number(s.numbers) : Math.max(INCLUDED_NUMBERS, Number(s.waNumbers) || INCLUDED_NUMBERS));
/** Paid dashboard users (Infinity in safe mode, or before any plan was read) */
const paidUsers = (s = load()) => (SAFE || !(Number(s.users) > 0) ? Infinity : Math.max(INCLUDED_USERS, Math.floor(Number(s.users))));
/** Why this WhatsApp number cannot be used although the plan is active (beyond the numbers paid for), else null */
function numberLimit(accountId) {
  const paid = paidNumbers(); if (!Number.isFinite(paid)) return null;
  const pos = numberOrder().indexOf(Number(accountId));
  if (pos < 0 || pos < paid) return null;
  return `Your plan pays for ${paid} WhatsApp number${paid === 1 ? '' : 's'} and this is number ${pos + 1}. Add WhatsApp numbers to your plan (Subscription > Add WhatsApp numbers), or remove a number you no longer use.`;
}
/* ---- Users: the licence owner first, then admins, then the oldest members, take the paid places */
const userOrder = () => require('./db').prepare("SELECT id FROM users WHERE active=1 ORDER BY lower(email)=? DESC, role='admin' DESC, id").all(owner()).map((u) => u.id);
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
  if (!isActiveState(s.status) || !s.endDate || new Date(s.endDate) <= new Date()) return;
  if (boundSerial(s)) return;
  settings.setRaw('licenceSerials', JSON.stringify({ ...bindings(), [s.licenseKey]: cur }));
  console.log(`[licence] plan bound to Tally serial ${cur}`);
}
const maskSn = (x) => (x ? String(x).replace(/.(?=.{3})/g, '•') : '');

function evaluate(s = load()) {
  if (SAFE) return { active: true, reason: 'SAFE_MODE' };
  if (!configured()) return { active: false, reason: 'NOT_SET_UP' };
  if (!s.email) return { active: false, reason: 'NO_ACCOUNT' };
  if (!s.endDate) return { active: false, reason: 'NO_PLAN' };
  if (s.status && !isActiveState(s.status)) return { active: false, reason: String(s.status).toUpperCase() };
  if (new Date(s.endDate) <= new Date()) return { active: false, reason: 'EXPIRED' };
  if (!s.lastOk || Date.now() - new Date(s.lastOk).getTime() > GRACE_MS) return { active: false, reason: 'UNVERIFIED' };
  const b = boundSerial(s); const cur = currentSerial();
  if (b && cur && b !== cur) return { active: false, reason: 'OTHER_SERIAL' };
  return { active: true, reason: '' };
}

const NOT_SET_UP = 'Subscriptions are not set up on this connector yet (LICENTIC_PRODUCT in the .env file). Contact your Tally WhatsApp Connector provider.';
const fmt = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

/** Users included with the paid WhatsApp numbers (one each) */
const included = (s) => { const n = paidNumbers(s); return Number.isFinite(n) ? Math.max(INCLUDED_USERS, n * USERS_PER_NUMBER) : INCLUDED_USERS; };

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
    // Licentic portal, Add more on this licence (the customer signs in there and pays online)
    // LICENTIC_ADD_USERS_URL / LICENTIC_ADD_NUMBERS_URL: the exact Licentic pages, when the portal's own differ
    addUsersUrl: process.env.LICENTIC_ADD_USERS_URL || `${URL_}/?add=dashboard-users`, addNumbersUrl: process.env.LICENTIC_ADD_NUMBERS_URL || `${URL_}/?add=user-limit`,
    // one plan per Tally serial, priced per WhatsApp number; one dashboard user included, more bought in the Licentic portal
    tallySerial: currentSerial(), boundSerial: boundSerial(s),
    users: Number.isFinite(paidUsers(s)) ? paidUsers(s) : null, usersUsed: userOrder().length, owner: owner(),
    includedUsers: included(s), extraUsers: Number.isFinite(paidUsers(s)) ? Math.max(0, paidUsers(s) - included(s)) : 0, userPrice: USER_PRICE, usersPerNumber: USERS_PER_NUMBER,
    numbers: Number.isFinite(paidNumbers(s)) ? paidNumbers(s) : null, numbersUsed: numberOrder().length, numberPrice: NUMBER_PRICE,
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
  // with the term, so that is the price shown and the checkout link names that cycle (cycle=monthly; yearly would charge 12 terms).
  return (r.plans || r.data?.plans || []).filter((p) => p.available !== false).map((p) => {
    const cycles = p.cycles || p.billing || {};
    const fixedDays = Number(p.fixedDays) || 0;
    const link = p.checkoutUrl || (p.licenseId ? `${URL_}/buy/${p.licenseId}` : '');
    const userAddOn = (p.addOns || []).find((a) => USER_SLUGS.includes(a.slug)); // extra dashboard users, priced in Licentic
    return { name: p.name || p.plan, price: p.unitPrice, users: p.users, unit: p.usersUnit || '', unitLabel: p.usersLabel || '', free: !!p.free,
      userPrice: userAddOn ? Number(userAddOn.price) : null,
      features: p.features || [], fixedDays, term: fixedDays ? cycles.monthly || null : null, cycles: fixedDays ? {} : cycles,
      // fixed-length plan: name its only cycle (its whole term), else Licentic's checkout page may fall back to yearly = 12 terms
      checkoutUrl: !link || /[?&]cycle=/.test(link) ? link : `${link}${link.includes('?') ? '&' : '?'}cycle=${fixedDays ? 'monthly' : 'yearly'}` };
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
  if (!settings.raw(OWNER_KEY) && load().email) setOwner(load().email); // installs from before the owner was kept
  if (envOwners().length) console.log(`  Licence owner(s) from LICENCE_OWNER: ${envOwners().join(', ')}`);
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

module.exports = { numberLimit, userLimit, assertUserSeat, paidUsers, applyState, configured, start, check, status, login, register, logout, plans, submitTicket, syncTickets, replyTicket, assertActive,
  verifyCustomer, adopt, owner, envOwners, linkedKey, usable, portal: () => URL_, _test: { usersOf, numbersOf, limitsOf, matchesProduct } };
